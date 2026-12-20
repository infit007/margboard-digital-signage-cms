import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { pickAllowed, validateScheduleWindow } from '../lib/time.js';
import { logAudit } from '../lib/audit.js';
import { authenticate, requireOrg, requireRole } from '../middleware/auth.js';
import { readHeartbeatLimiter } from '../middleware/rateLimit.js';

const router = Router();
const SCHEDULE_MUTABLE_FIELDS = ['bus_id', 'media_id', 'start_time', 'end_time', 'priority', 'is_active', 'is_overnight'];

router.get('/', authenticate, requireOrg, requireRole('admin', 'manager', 'operator'), readHeartbeatLimiter, async (req, res) => {
  const { data, error } = await supabase
    .from('schedules')
    .select('*')
    .eq('org_id', req.orgId)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  return res.json(data || []);
});

router.post('/', authenticate, requireOrg, requireRole('admin'), async (req, res) => {
  const payload = pickAllowed(req.body, SCHEDULE_MUTABLE_FIELDS);
  const windowCheck = validateScheduleWindow(payload.start_time, payload.end_time, payload.is_overnight);
  if (!windowCheck.ok) {
    return res.status(400).json({ error: windowCheck.error });
  }

  // Enforce max_schedules quota for caller's org
  const { data: org } = await supabase
    .from('organizations')
    .select('max_schedules')
    .eq('id', req.orgId)
    .maybeSingle();
  if (org && org.max_schedules !== null) {
    const { count } = await supabase
      .from('schedules')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', req.orgId);
    if ((count || 0) >= org.max_schedules) {
      return res.status(403).json({
        error: 'quota_exceeded_schedules',
        message: `Schedule limit reached (${org.max_schedules} on your current plan).`,
      });
    }
  }

  payload.org_id = req.orgId;
  payload.start_time = windowCheck.start_time;
  payload.end_time = windowCheck.end_time;
  payload.is_overnight = windowCheck.is_overnight;

  const { error, data } = await supabase.from('schedules').insert([payload]).select('*').single();
  if (error) return res.status(400).json({ error: error.message });

  await logAudit({
    orgId: req.orgId,
    actorUserId: req.user.id,
    action: 'schedule.create',
    targetType: 'schedule',
    targetId: data.id,
    metadata: { bus_id: data.bus_id, is_overnight: data.is_overnight },
  });
  return res.status(201).json(data);
});

router.patch('/:id', authenticate, requireOrg, requireRole('admin'), async (req, res) => {
  const { id } = req.params;
  const updates = pickAllowed(req.body, SCHEDULE_MUTABLE_FIELDS);
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'No valid fields to update' });
  }

  if (updates.start_time !== undefined || updates.end_time !== undefined) {
    const { data: existing, error: fetchErr } = await supabase
      .from('schedules')
      .select('start_time, end_time, is_overnight')
      .eq('id', id)
      .eq('org_id', req.orgId)
      .maybeSingle();
    if (fetchErr) return res.status(500).json({ error: fetchErr.message });
    if (!existing) return res.status(404).json({ error: 'not_found' });

    const windowCheck = validateScheduleWindow(
      updates.start_time ?? existing.start_time,
      updates.end_time ?? existing.end_time,
      updates.is_overnight ?? existing.is_overnight
    );
    if (!windowCheck.ok) return res.status(400).json({ error: windowCheck.error });
    updates.start_time = windowCheck.start_time;
    updates.end_time = windowCheck.end_time;
    updates.is_overnight = windowCheck.is_overnight;
  }

  const { error, data } = await supabase
    .from('schedules')
    .update(updates)
    .eq('id', id)
    .eq('org_id', req.orgId)
    .select('*')
    .maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'not_found' });
  return res.json(data);
});

router.delete('/:id', authenticate, requireOrg, requireRole('admin'), async (req, res) => {
  const { id } = req.params;
  const { data, error } = await supabase
    .from('schedules')
    .delete()
    .eq('id', id)
    .eq('org_id', req.orgId)
    .select('id')
    .maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'not_found' });

  await logAudit({
    orgId: req.orgId,
    actorUserId: req.user.id,
    action: 'schedule.delete',
    targetType: 'schedule',
    targetId: id,
  });
  return res.status(204).send();
});

export default router;
