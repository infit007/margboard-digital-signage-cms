import crypto from 'node:crypto';
import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { pickAllowed } from '../lib/time.js';
import { logAudit } from '../lib/audit.js';
import { authenticate, authenticateDevice, hashDeviceToken, requireOrg, requireRole } from '../middleware/auth.js';
import { pairFlipLimiter, readHeartbeatLimiter } from '../middleware/rateLimit.js';

const DEVICE_MUTABLE_FIELDS = ['device_name', 'bus_id', 'status'];

export default function createDevicesRoutes(io) {
  const router = Router();

  router.get('/', authenticate, requireOrg, requireRole('admin', 'manager'), readHeartbeatLimiter, async (req, res) => {
    const { data, error } = await supabase
      .from('devices')
      .select('id, org_id, device_name, bus_id, status, last_seen, revoked_at, registered_at')
      .eq('org_id', req.orgId)
      .order('registered_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data || []);
  });

  router.post('/', authenticate, requireOrg, requireRole('admin'), async (req, res) => {
    const { device_name, bus_id } = pickAllowed(req.body, DEVICE_MUTABLE_FIELDS);
    if (!device_name) return res.status(400).json({ error: 'device_name is required' });

    if (bus_id) {
      const { data: bus } = await supabase
        .from('buses')
        .select('id')
        .eq('id', bus_id)
        .eq('org_id', req.orgId)
        .maybeSingle();
      if (!bus) return res.status(404).json({ error: 'Bus not found in this workspace' });
    }

    const { error, data } = await supabase
      .from('devices')
      .insert([{ org_id: req.orgId, device_name: String(device_name).trim(), bus_id: bus_id || null }])
      .select('id, org_id, device_name, bus_id, status, last_seen, revoked_at, registered_at')
      .single();
    if (error) return res.status(400).json({ error: error.message });

    await logAudit({
      orgId: req.orgId,
      actorUserId: req.user.id,
      action: 'device.create',
      targetType: 'device',
      targetId: data.id,
      metadata: { device_name: data.device_name, bus_id: data.bus_id },
    });
    return res.status(201).json(data);
  });

  // Admin issues a one-time pairing token for a display (stored as SHA-256 hash, enforces max_screens)
  router.post('/pair', authenticate, requireOrg, requireRole('admin'), pairFlipLimiter, async (req, res) => {
    const { device_name, bus_id } = req.body || {};
    const cleanName = String(device_name || '').trim();
    if (!cleanName) return res.status(400).json({ error: 'device_name is required' });
    if (!bus_id) return res.status(400).json({ error: 'bus_id is required' });

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashDeviceToken(rawToken);

    const { data: rpcDevice, error: rpcErr } = await supabase.rpc('pair_device_for_bus', {
      p_org_id: req.orgId,
      p_bus_id: bus_id,
      p_device_name: cleanName,
      p_token_hash: tokenHash,
    });

    if (rpcErr) {
      if (rpcErr.code === 'P0001' || rpcErr.message?.includes('quota_exceeded_screens')) {
        return res.status(403).json({
          error: 'quota_exceeded_screens',
          message: 'Display limit reached for your current plan. Revoke an unused display or upgrade your plan.',
        });
      }
      if (rpcErr.code === 'P0002') {
        return res.status(404).json({ error: 'Bus or organization not found' });
      }
      if (rpcErr.code === '23505') {
        return res.status(409).json({ error: 'A display with this name already exists in another workspace.' });
      }
      return res.status(400).json({ error: rpcErr.message });
    }

    await logAudit({
      orgId: req.orgId,
      actorUserId: req.user.id,
      action: 'device.pair',
      targetType: 'device',
      targetId: rpcDevice?.id || null,
      metadata: { device_name: cleanName, bus_id },
    });

    return res.status(201).json({
      device: rpcDevice,
      deviceToken: rawToken,
      orgId: req.orgId,
      busId: bus_id,
    });
  });

  // Admin revokes a display immediately and disconnects any active Socket.IO connection
  router.post('/:id/revoke', authenticate, requireOrg, requireRole('admin'), async (req, res) => {
    const { id } = req.params;
    const now = new Date().toISOString();

    const { data, error } = await supabase
      .from('devices')
      .update({
        revoked_at: now,
        status: 'offline',
        device_token_hash: null,
      })
      .eq('id', id)
      .eq('org_id', req.orgId)
      .select('id, org_id, device_name, bus_id, status, last_seen, revoked_at')
      .maybeSingle();

    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'Device not found in this workspace' });

    // Disconnect active Socket.IO sockets belonging to this revoked device
    if (io?.sockets?.sockets) {
      io.sockets.sockets.forEach((sock) => {
        if (sock.data?.authType === 'device' && sock.data?.device?.id === id) {
          sock.emit('device:revoked', {
            deviceId: id,
            reason: 'Display access was revoked by an administrator.',
            revokedAt: now,
          });
          setTimeout(() => {
            try {
              sock.disconnect(true);
            } catch {
              // ignore already disconnected
            }
          }, 100);
        }
      });
    }

    await logAudit({
      orgId: req.orgId,
      actorUserId: req.user.id,
      action: 'device.revoke',
      targetType: 'device',
      targetId: data.id,
      metadata: { device_name: data.device_name, bus_id: data.bus_id },
    });

    return res.json({ ok: true, device: data });
  });

  // Autonomous display heartbeat authenticated with x-device-token
  router.post('/heartbeat', authenticateDevice, readHeartbeatLimiter, async (req, res) => {
    const now = new Date().toISOString();
    if (req.device?.source === 'db' && req.device.id) {
      const { error } = await supabase
        .from('devices')
        .update({ status: 'online', last_seen: now })
        .eq('id', req.device.id)
        .is('revoked_at', null);
      if (error) return res.status(500).json({ error: error.message });
    }
    return res.json({
      ok: true,
      at: now,
      deviceId: req.device?.id || null,
      orgId: req.device?.orgId || null,
      busId: req.device?.bus_id || null,
    });
  });

  router.patch('/:id', authenticate, requireOrg, requireRole('admin'), async (req, res) => {
    const { id } = req.params;
    const updates = pickAllowed(req.body, DEVICE_MUTABLE_FIELDS);
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }
    const { error, data } = await supabase
      .from('devices')
      .update(updates)
      .eq('id', id)
      .eq('org_id', req.orgId)
      .select('id, org_id, device_name, bus_id, status, last_seen, revoked_at, registered_at')
      .maybeSingle();
    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'not_found' });
    return res.json(data);
  });

  router.delete('/:id', authenticate, requireOrg, requireRole('admin'), async (req, res) => {
    const { id } = req.params;
    const { data, error } = await supabase
      .from('devices')
      .delete()
      .eq('id', id)
      .eq('org_id', req.orgId)
      .select('id, device_name')
      .maybeSingle();
    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'not_found' });

    await logAudit({
      orgId: req.orgId,
      actorUserId: req.user.id,
      action: 'device.delete',
      targetType: 'device',
      targetId: data.id,
      metadata: { device_name: data.device_name },
    });
    return res.status(204).send();
  });

  return router;
}
