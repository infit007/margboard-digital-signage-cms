import { supabase } from './supabase.js';

export async function logAudit({ orgId, actorUserId = null, action, targetType = null, targetId = null, metadata = {} }) {
  if (!orgId || !action) return;
  try {
    const { error } = await supabase.from('audit_logs').insert([
      {
        org_id: orgId,
        actor_user_id: actorUserId,
        action: String(action),
        target_type: targetType ? String(targetType) : null,
        target_id: targetId ? String(targetId) : null,
        metadata: metadata && typeof metadata === 'object' ? metadata : {},
      },
    ]);
    if (error && error.code !== 'PGRST205' && error.code !== '42P01') {
      console.warn('[audit] insert warning:', error.message);
    }
  } catch (e) {
    console.warn('[audit] unexpected warning:', e?.message || e);
  }
}
