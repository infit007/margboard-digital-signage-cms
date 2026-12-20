import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { pickAllowed } from '../lib/time.js';
import { authenticate, authenticateDeviceOrRole, requireRole } from '../middleware/auth.js';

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

  router.get('/', authenticate, requireRole('admin', 'manager', 'operator'), async (_req, res) => {
    const { data, error } = await supabase
      .from('buses')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data);
  });

  // Read-only public endpoint for TV Display App bootstrap
  router.get('/public', async (_req, res) => {
    const { data, error } = await supabase
      .from('buses')
      .select('id, bus_number, route_name, start_point, end_point, depo, gps_latitude, gps_longitude, status, start_latitude, start_longitude, end_latitude, end_longitude')
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data);
  });

  // Read-only: last known positions for all buses (for fleet dashboard)
  router.get('/public/positions', async (_req, res) => {
    const { data, error } = await supabase
      .from('buses')
      .select('bus_number, gps_latitude, gps_longitude, last_location_update, status, depo');
    if (error) return res.status(500).json({ error: error.message });
    return res.json(
      (data || []).map((b) => ({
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
  router.get('/public/:busNumber', async (req, res) => {
    try {
      const busNumber = String(req.params.busNumber || '').trim();
      if (!busNumber) return res.status(400).json({ error: 'busNumber_required' });

      const { data: bus, error } = await supabase
        .from('buses')
        .select('id, bus_number, route_name, start_point, end_point, depo, gps_latitude, gps_longitude, status, start_latitude, start_longitude, end_latitude, end_longitude')
        .eq('bus_number', busNumber)
        .maybeSingle();

      if (error) {
        if (error.code === 'PGRST116') return res.status(404).json({ error: 'not_found' });
        return res.status(500).json({ error: error.message });
      }
      if (!bus) return res.status(404).json({ error: 'not_found' });

      let midpoints = [];
      const { data: mps, error: mpErr } = await supabase
        .from('route_midpoints')
        .select('id,name,lat,lng,radius_m,order_index,active')
        .eq('bus_number', busNumber)
        .eq('active', true)
        .order('order_index', { ascending: true });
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
  router.get('/public/:busNumber/position', async (req, res) => {
    try {
      const busNumber = String(req.params.busNumber || '').trim();
      if (!busNumber) return res.status(400).json({ error: 'busNumber_required' });

      const { data, error } = await supabase
        .from('buses')
        .select('bus_number, gps_latitude, gps_longitude, last_location_update, status, depo')
        .eq('bus_number', busNumber)
        .maybeSingle();

      if (error) {
        if (error.code === 'PGRST116') return res.status(404).json({ error: 'not_found' });
        return res.status(500).json({ error: error.message });
      }
      if (!data) return res.status(404).json({ error: 'not_found' });

      return res.json({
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

  // Atomic route flip ("coming back" / return trip).
  // Protected by device pairing token (x-device-token) OR admin JWT.
  router.post('/flip', authenticateDeviceOrRole('admin', 'operator'), async (req, res) => {
    try {
      const busNumber = String(req.body?.busNumber || '').trim();
      if (!busNumber) return res.status(400).json({ error: 'busNumber_required' });

      // If paired device is bound to a specific bus, verify it matches
      if (req.device?.bus_id) {
        const { data: boundBus, error: boundErr } = await supabase
          .from('buses')
          .select('bus_number')
          .eq('id', req.device.bus_id)
          .maybeSingle();
        if (boundErr) return res.status(500).json({ error: boundErr.message });
        if (!boundBus || boundBus.bus_number !== busNumber) {
          return res.status(403).json({ error: 'Device token is not authorized for this bus' });
        }
      }

      // Server-side cooldown guard to prevent duplicate concurrent flips
      const now = Date.now();
      const lastFlip = lastFlipAtByBus.get(busNumber) || 0;
      if (now - lastFlip < FLIP_COOLDOWN_MS) {
        return res.status(429).json({
          ok: false,
          error: 'flip_cooldown_active',
          retryAfterMs: FLIP_COOLDOWN_MS - (now - lastFlip),
        });
      }
      lastFlipAtByBus.set(busNumber, now);

      console.log('[flip] request', { busNumber, by: req.device ? `device:${req.device.id}` : `user:${req.user?.id}`, at: new Date().toISOString() });
      const { data, error } = await supabase.rpc('flip_route_for_bus', { p_bus_number: busNumber });
      if (error) {
        lastFlipAtByBus.delete(busNumber);
        console.error('[flip] RPC error', error?.message || error);
        const status = error.code === 'P0002' ? 404 : 500;
        return res.status(status).json({ error: error.message });
      }

      // Notify only the targeted bus room so TVs reload bus data & midpoints immediately
      if (io) {
        io.to(`bus:${busNumber}`).emit('bus:flipped', {
          busNumber,
          result: data,
          at: new Date().toISOString(),
        });
      }

      return res.json({ ok: true, result: data });
    } catch (e) {
      console.error('[flip] unexpected error', e);
      return res.status(500).json({ error: 'unexpected' });
    }
  });

  router.post('/', authenticate, requireRole('admin'), async (req, res) => {
    const payload = pickAllowed(req.body, BUS_MUTABLE_FIELDS);
    if (!payload.bus_number || !payload.route_name) {
      return res.status(400).json({ error: 'bus_number and route_name are required' });
    }
    const { error, data } = await supabase.from('buses').insert([payload]).select('*').single();
    if (error) return res.status(400).json({ error: error.message });
    return res.status(201).json(data);
  });

  router.patch('/:id', authenticate, requireRole('admin'), async (req, res) => {
    const { id } = req.params;
    const updates = pickAllowed(req.body, BUS_MUTABLE_FIELDS);
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }
    updates.updated_at = new Date().toISOString();
    const { error, data } = await supabase.from('buses').update(updates).eq('id', id).select('*').maybeSingle();
    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'not_found' });
    return res.json(data);
  });

  router.delete('/:id', authenticate, requireRole('admin'), async (req, res) => {
    const { id } = req.params;
    const { error } = await supabase.from('buses').delete().eq('id', id);
    if (error) return res.status(400).json({ error: error.message });
    return res.status(204).send();
  });

  return router;
}
