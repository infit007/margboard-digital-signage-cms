import crypto from 'node:crypto';
import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { pickAllowed } from '../lib/time.js';
import { authenticate, authenticateDevice, hashDeviceToken, requireRole } from '../middleware/auth.js';

const router = Router();
const DEVICE_MUTABLE_FIELDS = ['device_name', 'bus_id', 'status'];

router.get('/', authenticate, requireRole('admin'), async (_req, res) => {
  const { data, error } = await supabase
    .from('devices')
    .select('id, device_name, bus_id, status, last_seen, registered_at')
    .order('registered_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  return res.json(data);
});

router.post('/', authenticate, requireRole('admin'), async (req, res) => {
  const { device_name, bus_id } = pickAllowed(req.body, DEVICE_MUTABLE_FIELDS);
  if (!device_name) return res.status(400).json({ error: 'device_name is required' });
  const { error, data } = await supabase
    .from('devices')
    .insert([{ device_name, bus_id: bus_id || null }])
    .select('id, device_name, bus_id, status, last_seen, registered_at')
    .single();
  if (error) return res.status(400).json({ error: error.message });
  return res.status(201).json(data);
});

// Admin issues a one-time pairing token for a TV device (stored as SHA-256 hash)
router.post('/pair', authenticate, requireRole('admin'), async (req, res) => {
  const { device_name, bus_id } = req.body || {};
  const cleanName = String(device_name || '').trim();
  if (!cleanName) return res.status(400).json({ error: 'device_name is required' });

  const rawToken = crypto.randomBytes(24).toString('base64url');
  const tokenHash = hashDeviceToken(rawToken);

  const { data, error } = await supabase
    .from('devices')
    .upsert(
      {
        device_name: cleanName,
        bus_id: bus_id || null,
        device_token_hash: tokenHash,
        status: 'offline',
      },
      { onConflict: 'device_name' }
    )
    .select('id, device_name, bus_id, status, registered_at')
    .single();

  if (error) return res.status(400).json({ error: error.message });

  // Return plaintext token once so operator can enter it on the TV setup screen
  return res.status(201).json({
    device: data,
    deviceToken: rawToken,
  });
});

// Autonomous TV heartbeat authenticated with x-device-token
router.post('/heartbeat', authenticateDevice, async (req, res) => {
  const now = new Date().toISOString();
  if (req.device?.source === 'db' && req.device.id) {
    const { error } = await supabase
      .from('devices')
      .update({ status: 'online', last_seen: now })
      .eq('id', req.device.id);
    if (error) return res.status(500).json({ error: error.message });
  }
  return res.json({ ok: true, at: now, deviceId: req.device?.id || null });
});

router.patch('/:id', authenticate, requireRole('admin'), async (req, res) => {
  const { id } = req.params;
  const updates = pickAllowed(req.body, DEVICE_MUTABLE_FIELDS);
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'No valid fields to update' });
  }
  const { error, data } = await supabase
    .from('devices')
    .update(updates)
    .eq('id', id)
    .select('id, device_name, bus_id, status, last_seen, registered_at')
    .maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'not_found' });
  return res.json(data);
});

router.delete('/:id', authenticate, requireRole('admin'), async (req, res) => {
  const { id } = req.params;
  const { error } = await supabase.from('devices').delete().eq('id', id);
  if (error) return res.status(400).json({ error: error.message });
  return res.status(204).send();
});

export default router;
