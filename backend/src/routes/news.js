import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { logAudit } from '../lib/audit.js';
import { authenticate, requireOrg, requireRole } from '../middleware/auth.js';
import { newsWriteLimiter, readHeartbeatLimiter } from '../middleware/rateLimit.js';

export function emitTargetedNews(io, payload) {
  if (!io) return;
  const targets = payload?.targets || {};
  const deviceIds = Array.isArray(targets.deviceIds) ? targets.deviceIds.filter(Boolean) : [];
  const depots = Array.isArray(targets.depots) ? targets.depots.filter(Boolean) : [];
  const orgId = payload?.orgId || null;

  const msg = {
    orgId,
    title: String(payload?.title || ''),
    content: String(payload?.content || ''),
    targets: { depots, deviceIds },
  };

  if (deviceIds.length === 0 && depots.length === 0) {
    if (orgId) {
      io.to(`org:${orgId}`).emit('news:broadcast', msg);
    } else {
      io.emit('news:broadcast', msg);
    }
    return;
  }

  for (const id of deviceIds) {
    if (orgId) io.to(`org:${orgId}:bus:${id}`).emit('news:broadcast', msg);
    io.to(`bus:${id}`).emit('news:broadcast', msg);
  }
  for (const depot of depots) {
    if (orgId) io.to(`org:${orgId}:depot:${depot}`).emit('news:broadcast', msg);
    io.to(`depot:${depot}`).emit('news:broadcast', msg);
  }
}

export default function createNewsRoutes(io) {
  const router = Router();

  router.get('/', authenticate, requireOrg, requireRole('admin', 'manager', 'operator'), readHeartbeatLimiter, async (req, res) => {
    const { data, error } = await supabase
      .from('news_feeds')
      .select('*')
      .eq('org_id', req.orgId)
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data || []);
  });

  // Read-only active news list for display bootstrap (optionally scoped by orgId)
  router.get('/public', readHeartbeatLimiter, async (req, res) => {
    let query = supabase
      .from('news_feeds')
      .select('id, org_id, title, content, priority, is_active, created_at')
      .eq('is_active', true)
      .order('created_at', { ascending: false });
    if (typeof req.query.orgId === 'string' && req.query.orgId.trim()) {
      query = query.eq('org_id', req.query.orgId.trim());
    }
    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data || []);
  });

  router.post('/', authenticate, requireOrg, requireRole('admin', 'manager'), newsWriteLimiter, async (req, res) => {
    const { title, content, priority, is_active, expires_at, targets } = req.body || {};
    const targetDepots = Array.isArray(targets?.depots) ? targets.depots : [];
    const targetDeviceIds = Array.isArray(targets?.deviceIds) ? targets.deviceIds : [];
    const { error, data } = await supabase
      .from('news_feeds')
      .insert([
        {
          org_id: req.orgId,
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
      orgId: req.orgId,
      title: data.title,
      content: data.content,
      targets: { depots: targetDepots, deviceIds: targetDeviceIds },
    });

    await logAudit({
      orgId: req.orgId,
      actorUserId: req.user.id,
      action: 'news.create',
      targetType: 'news_feeds',
      targetId: data.id,
      metadata: { title: data.title, depots: targetDepots, deviceIds: targetDeviceIds },
    });

    return res.status(201).json(data);
  });

  // Direct push endpoint (authenticated admin/manager only, org-scoped)
  router.post('/push', authenticate, requireOrg, requireRole('admin', 'manager'), newsWriteLimiter, async (req, res) => {
    const { title, content, targets } = req.body || {};
    if (!String(title || content || '').trim()) {
      return res.status(400).json({ error: 'title or content is required' });
    }
    emitTargetedNews(io, { orgId: req.orgId, title, content, targets: targets || {} });

    await logAudit({
      orgId: req.orgId,
      actorUserId: req.user.id,
      action: 'news.push',
      targetType: 'news_feeds',
      targetId: null,
      metadata: { title: String(title || '').trim() },
    });

    return res.json({ ok: true });
  });

  return router;
}
