import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { authenticate, requireRole } from '../middleware/auth.js';

export function emitTargetedNews(io, payload) {
  if (!io) return;
  const targets = payload?.targets || {};
  const deviceIds = Array.isArray(targets.deviceIds) ? targets.deviceIds.filter(Boolean) : [];
  const depots = Array.isArray(targets.depots) ? targets.depots.filter(Boolean) : [];

  const msg = {
    title: String(payload?.title || ''),
    content: String(payload?.content || ''),
    targets: { depots, deviceIds },
  };

  if (deviceIds.length === 0 && depots.length === 0) {
    io.emit('news:broadcast', msg);
    return;
  }

  for (const id of deviceIds) {
    io.to(`bus:${id}`).emit('news:broadcast', msg);
  }
  for (const depot of depots) {
    io.to(`depot:${depot}`).emit('news:broadcast', msg);
  }
}

export default function createNewsRoutes(io) {
  const router = Router();

  router.get('/', authenticate, requireRole('admin', 'manager', 'operator'), async (_req, res) => {
    const { data, error } = await supabase
      .from('news_feeds')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data);
  });

  // Read-only active news list for TV display bootstrap
  router.get('/public', async (_req, res) => {
    const { data, error } = await supabase
      .from('news_feeds')
      .select('id, title, content, priority, is_active, created_at')
      .eq('is_active', true)
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data);
  });

  router.post('/', authenticate, requireRole('admin', 'manager'), async (req, res) => {
    const { title, content, priority, is_active, expires_at, targets } = req.body || {};
    const targetDepots = Array.isArray(targets?.depots) ? targets.depots : [];
    const targetDeviceIds = Array.isArray(targets?.deviceIds) ? targets.deviceIds : [];
    const { error, data } = await supabase
      .from('news_feeds')
      .insert([
        {
          title: String(title || '').trim(),
          content: String(content || '').trim(),
          priority: Number.isFinite(Number(priority)) ? Number(priority) : 1,
          is_active: is_active !== false,
          expires_at: expires_at || null,
          target_depots: targetDepots,
          target_device_ids: targetDeviceIds,
        },
      ])
      .select('*')
      .single();
    if (error) return res.status(400).json({ error: error.message });
    emitTargetedNews(io, {
      title: data.title,
      content: data.content,
      targets: { depots: targetDepots, deviceIds: targetDeviceIds },
    });
    return res.status(201).json(data);
  });

  // Direct push endpoint (authenticated admin/manager only)
  router.post('/push', authenticate, requireRole('admin', 'manager'), async (req, res) => {
    const { title, content, targets } = req.body || {};
    if (!String(title || content || '').trim()) {
      return res.status(400).json({ error: 'title or content is required' });
    }
    emitTargetedNews(io, { title, content, targets: targets || {} });
    return res.json({ ok: true });
  });

  return router;
}
