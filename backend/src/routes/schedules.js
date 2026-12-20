import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { pickAllowed, validateScheduleWindow } from '../lib/time.js';
import { authenticate, requireRole } from '../middleware/auth.js';

const router = Router();
const SCHEDULE_MUTABLE_FIELDS = ['bus_id', 'media_id', 'start_time', 'end_time', 'priority', 'is_active', 'is_overnight'];

router.get('/', authenticate, requireRole('admin', 'manager', 'operator'), async (_req, res) => {
  const { data, error } = await supabase
    .from('schedules')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  return res.json(data);
});

router.post('/', authenticate, requireRole('admin'), async (req, res) => {
  const payload = pickAllowed(req.body, SCHEDULE_MUTABLE_FIELDS);
  const windowCheck = validateScheduleWindow(payload.start_time, payload.end_time, payload.is_overnight);
  if (!windowCheck.ok) {
    return res.status(400).json({ error: windowCheck.error });
  }
  payload.start_time = windowCheck.start_time;
  payload.end_time = windowCheck.end_time;
  payload.is_overnight = windowCheck.is_overnight;

  const { error, data } = await supabase.from('schedules').insert([payload]).select('*').single();
  if (error) return res.status(400).json({ error: error.message });
  return res.status(201).json(data);
});

router.patch('/:id', authenticate, requireRole('admin'), async (req, res) => {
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

  const { error, data } = await supabase.from('schedules').update(updates).eq('id', id).select('*').maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'not_found' });
  return res.json(data);
});

router.delete('/:id', authenticate, requireRole('admin'), async (req, res) => {
  const { id } = req.params;
  const { error } = await supabase.from('schedules').delete().eq('id', id);
  if (error) return res.status(400).json({ error: error.message });
  return res.status(204).send();
});

export default router;
