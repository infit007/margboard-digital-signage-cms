import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { pickAllowed } from '../lib/time.js';
import { logAudit } from '../lib/audit.js';
import { authenticate, authenticateDeviceOrRole, requireOrg, requireRole } from '../middleware/auth.js';
import { pairFlipLimiter, readHeartbeatLimiter } from '../middleware/rateLimit.js';

const BUS_MUTABLE_FIELDS = [
  'bus_number',
  'route_name',
  'status',
  'depo',
  'start_point',
  'end_point',
  'start_latitude',
  'start_longitude',
  'end_latitude',
  'end_longitude',
  'gps_latitude',
  'gps_longitude',
  'driver_name',
  'conductor_name',
  'driver_phone',
  'conductor_phone',
  'category',
  'sitting_capacity',
  'running_hours',
  'bus_type',
  'preset_id',
];

const FLIP_COOLDOWN_MS = 5000;
const lastFlipAtByBus = new Map();

export default function createBusesRoutes(io) {
  const router = Router();

  router.get('/', authenticate, requireOrg, requireRole('admin', 'manager', 'operator'), readHeartbeatLimiter, async (req, res) => {
    const { data, error } = await supabase
      .from('buses')
      .select('*')
      .eq('org_id', req.orgId)
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data || []);
  });

  // Read-only public endpoint for display bootstrap (includes org_id for UUID room subscription)
  router.get('/public', readHeartbeatLimiter, async (req, res) => {
    let query = supabase
      .from('buses')
      .select('id, org_id, bus_number, route_name, start_point, end_point, depo, gps_latitude, gps_longitude, status, start_latitude, start_longitude, end_latitude, end_longitude')
      .order('created_at', { ascending: false });
    if (typeof req.query.orgId === 'string' && req.query.orgId.trim()) {
      query = query.eq('org_id', req.query.orgId.trim());
    }
    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data || []);
  });

  // Read-only: last known positions for all buses
  router.get('/public/positions', readHeartbeatLimiter, async (req, res) => {
    let query = supabase
      .from('buses')
      .select('id, org_id, bus_number, gps_latitude, gps_longitude, last_location_update, status, depo');
    if (typeof req.query.orgId === 'string' && req.query.orgId.trim()) {
      query = query.eq('org_id', req.query.orgId.trim());
    }
    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.json(
      (data || []).map((b) => ({
        id: b.id,
        org_id: b.org_id,
        bus_number: b.bus_number,
        lat: b.gps_latitude,
        lng: b.gps_longitude,
        last_location_update: b.last_location_update,
        status: b.status,
        depot: b.depo,
      }))
    );
  });

  // Read-only: specific bus by number with ordered active midpoints
  router.get('/public/:busNumber', readHeartbeatLimiter, async (req, res) => {
    try {
      const busNumber = String(req.params.busNumber || '').trim();
      if (!busNumber) return res.status(400).json({ error: 'busNumber_required' });

      let busQuery = supabase
        .from('buses')
        .select('id, org_id, bus_number, route_name, start_point, end_point, depo, gps_latitude, gps_longitude, status, start_latitude, start_longitude, end_latitude, end_longitude')
        .eq('bus_number', busNumber);
      if (typeof req.query.orgId === 'string' && req.query.orgId.trim()) {
        busQuery = busQuery.eq('org_id', req.query.orgId.trim());
      }
      const { data: bus, error } = await busQuery.limit(1).maybeSingle();

      if (error) {
        if (error.code === 'PGRST116') return res.status(404).json({ error: 'not_found' });
        return res.status(500).json({ error: error.message });
      }
      if (!bus) return res.status(404).json({ error: 'not_found' });

      let midpoints = [];
      let mpQuery = supabase
        .from('route_midpoints')
        .select('id,name,lat,lng,radius_m,order_index,active')
        .eq('bus_number', busNumber)
        .eq('active', true)
        .order('order_index', { ascending: true });
      if (bus.org_id) {
        mpQuery = mpQuery.eq('org_id', bus.org_id);
      }
      const { data: mps, error: mpErr } = await mpQuery;
      if (mpErr) {
        console.warn('[buses] failed to fetch midpoints for', busNumber, mpErr.message);
      } else if (Array.isArray(mps)) {
        midpoints = mps;
      }

      return res.json({ ...bus, midpoints });
    } catch (e) {
      console.error('[buses] GET /public/:busNumber failed:', e);
      return res.status(500).json({ error: 'unexpected' });
    }
  });

  // Read-only: last known position for a specific bus
  router.get('/public/:busNumber/position', readHeartbeatLimiter, async (req, res) => {
    try {
      const busNumber = String(req.params.busNumber || '').trim();
      if (!busNumber) return res.status(400).json({ error: 'busNumber_required' });

      let query = supabase
        .from('buses')
        .select('id, org_id, bus_number, gps_latitude, gps_longitude, last_location_update, status, depo')
        .eq('bus_number', busNumber);
      if (typeof req.query.orgId === 'string' && req.query.orgId.trim()) {
        query = query.eq('org_id', req.query.orgId.trim());
      }
      const { data, error } = await query.limit(1).maybeSingle();

      if (error) {
        if (error.code === 'PGRST116') return res.status(404).json({ error: 'not_found' });
        return res.status(500).json({ error: error.message });
      }
      if (!data) return res.status(404).json({ error: 'not_found' });

      return res.json({
        id: data.id,
        org_id: data.org_id,
        bus_number: data.bus_number,
        lat: data.gps_latitude,
        lng: data.gps_longitude,
        last_location_update: data.last_location_update,
        status: data.status,
        depot: data.depo,
      });
    } catch (e) {
      console.error('[buses] GET /public/:busNumber/position failed:', e);
      return res.status(500).json({ error: 'unexpected' });
    }
  });

  // Atomic route flip ("coming back" / return trip), strictly UUID-scoped to org_id & bus_id
  router.post('/flip', authenticateDeviceOrRole('admin', 'operator'), pairFlipLimiter, async (req, res) => {
    try {
      const busNumber = String(req.body?.busNumber || '').trim();
      const requestedBusId = String(req.body?.busId || '').trim();
      if (!busNumber && !requestedBusId) {
        return res.status(400).json({ error: 'busId or busNumber is required' });
      }

      if (!req.orgId) {
        return res.status(403).json({ error: 'org_required', message: 'Workspace context is required' });
      }

      let busQuery = supabase.from('buses').select('id, org_id, bus_number').eq('org_id', req.orgId);
      if (requestedBusId) {
        busQuery = busQuery.eq('id', requestedBusId);
      } else {
        busQuery = busQuery.eq('bus_number', busNumber);
      }
      const { data: busRow, error: busErr } = await busQuery.maybeSingle();
      if (busErr) return res.status(500).json({ error: busErr.message });
      if (!busRow) return res.status(404).json({ error: 'Bus not found in this workspace' });

      // If paired device is bound to a specific bus, verify it matches
      if (req.device?.bus_id && req.device.bus_id !== busRow.id) {
        return res.status(403).json({ error: 'Device token is not authorized for this bus' });
      }

      // Server-side cooldown guard
      const now = Date.now();
      const cooldownKey = `${req.orgId}:${busRow.id}`;
      const lastFlip = lastFlipAtByBus.get(cooldownKey) || 0;
      if (now - lastFlip < FLIP_COOLDOWN_MS) {
        return res.status(429).json({
          ok: false,
          error: 'flip_cooldown_active',
          retryAfterMs: FLIP_COOLDOWN_MS - (now - lastFlip),
        });
      }
      lastFlipAtByBus.set(cooldownKey, now);

      const { data, error } = await supabase.rpc('flip_route_for_bus', {
        p_org_id: req.orgId,
        p_bus_id: busRow.id,
      });

      if (error) {
        lastFlipAtByBus.delete(cooldownKey);
        console.error('[flip] RPC error', error?.message || error);
        const status = error.code === 'P0002' ? 404 : 500;
        return res.status(status).json({ error: error.message });
      }

      const eventPayload = {
        orgId: req.orgId,
        busId: busRow.id,
        busNumber: busRow.bus_number,
        result: data,
        at: new Date().toISOString(),
      };

      if (io) {
        io.to(`org:${req.orgId}:bus:${busRow.id}`).emit('bus:flipped', eventPayload);
        io.to(`bus:${busRow.bus_number}`).emit('bus:flipped', eventPayload);
      }

      if (req.user?.id) {
        await logAudit({
          orgId: req.orgId,
          actorUserId: req.user.id,
          action: 'bus.flip',
          targetType: 'bus',
          targetId: busRow.id,
          metadata: { bus_number: busRow.bus_number },
        });
      }

      return res.json({ ok: true, result: data });
    } catch (e) {
      console.error('[flip] unexpected error', e);
      return res.status(500).json({ error: 'unexpected' });
    }
  });

  router.post('/', authenticate, requireOrg, requireRole('admin'), async (req, res) => {
    const payload = pickAllowed(req.body, BUS_MUTABLE_FIELDS);
    if (!payload.bus_number || !payload.route_name) {
      return res.status(400).json({ error: 'bus_number and route_name are required' });
    }
    payload.org_id = req.orgId;
    const { error, data } = await supabase.from('buses').insert([payload]).select('*').single();
    if (error) return res.status(400).json({ error: error.message });

    await logAudit({
      orgId: req.orgId,
      actorUserId: req.user.id,
      action: 'bus.create',
      targetType: 'bus',
      targetId: data.id,
      metadata: { bus_number: data.bus_number, route_name: data.route_name },
    });
    return res.status(201).json(data);
  });

  router.patch('/:id', authenticate, requireOrg, requireRole('admin'), async (req, res) => {
    const { id } = req.params;
    const updates = pickAllowed(req.body, BUS_MUTABLE_FIELDS);
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }
    updates.updated_at = new Date().toISOString();
    const { error, data } = await supabase
      .from('buses')
      .update(updates)
      .eq('id', id)
      .eq('org_id', req.orgId)
      .select('*')
      .maybeSingle();
    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'not_found' });

    await logAudit({
      orgId: req.orgId,
      actorUserId: req.user.id,
      action: 'bus.update',
      targetType: 'bus',
      targetId: data.id,
      metadata: { bus_number: data.bus_number, fields: Object.keys(updates) },
    });
    return res.json(data);
  });

  router.delete('/:id', authenticate, requireOrg, requireRole('admin'), async (req, res) => {
    const { id } = req.params;
    const { data, error } = await supabase
      .from('buses')
      .delete()
      .eq('id', id)
      .eq('org_id', req.orgId)
      .select('id, bus_number')
      .maybeSingle();
    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'not_found' });

    await logAudit({
      orgId: req.orgId,
      actorUserId: req.user.id,
      action: 'bus.delete',
      targetType: 'bus',
      targetId: data.id,
      metadata: { bus_number: data.bus_number },
    });
    return res.status(204).send();
  });

  return router;
}
