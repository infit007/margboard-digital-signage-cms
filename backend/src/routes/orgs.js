import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { PLAN_LIST, PLAN_TIERS, slugifyOrgName } from '../lib/plans.js';
import { logAudit } from '../lib/audit.js';
import { authenticate, requireOrg, requireRole } from '../middleware/auth.js';
import { bootstrapLimiter, readHeartbeatLimiter } from '../middleware/rateLimit.js';

const router = Router();

// Public: return plan tier limits only (zero prices or currency symbols)
router.get('/plans', readHeartbeatLimiter, (_req, res) => {
  return res.json({ plans: PLAN_LIST });
});

// Authenticated: return current organization, live usage counts, and plan limits
router.get('/current', authenticate, readHeartbeatLimiter, async (req, res) => {
  if (!req.orgId) {
    return res.json({ org: null, usage: null, needsWorkspace: true, plans: PLAN_LIST });
  }

  const [{ data: org, error: orgErr }, devicesRes, busesRes, mediaRes, schedRes] = await Promise.all([
    supabase
      .from('organizations')
      .select(
        'id, name, slug, plan, max_screens, max_media_items, max_file_size_mb, storage_limit_mb, storage_used_bytes, max_schedules, subscription_status, created_at'
      )
      .eq('id', req.orgId)
      .maybeSingle(),
    supabase
      .from('devices')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', req.orgId)
      .is('revoked_at', null),
    supabase.from('buses').select('id', { count: 'exact', head: true }).eq('org_id', req.orgId),
    supabase.from('media_library').select('id, url, size_bytes').eq('org_id', req.orgId),
    supabase.from('schedules').select('id', { count: 'exact', head: true }).eq('org_id', req.orgId),
  ]);

  if (orgErr) {
    if (orgErr.code === 'PGRST205' || orgErr.code === '42P01') {
      return res.status(503).json({
        error: 'migration_required',
        message: 'Multi-tenant organizations table is missing. Apply the Phase 6 SaaS migration.',
      });
    }
    return res.status(500).json({ error: orgErr.message });
  }

  if (!org) {
    return res.json({ org: null, usage: null, needsWorkspace: true, plans: PLAN_LIST });
  }

  const mediaRows = Array.isArray(mediaRes.data) ? mediaRes.data : [];
  const uniqueMediaByUrl = new Map();
  for (const r of mediaRows) {
    const cleanUrl = typeof r?.url === 'string' ? r.url.trim() : '';
    if (!cleanUrl) continue;
    const prev = uniqueMediaByUrl.get(cleanUrl) || 0;
    uniqueMediaByUrl.set(cleanUrl, Math.max(prev, Number(r.size_bytes) || 0));
  }
  const uniqueMediaCount = uniqueMediaByUrl.size;
  let computedStorageBytes = 0;
  for (const size of uniqueMediaByUrl.values()) {
    computedStorageBytes += size;
  }
  const storageUsedBytes = Math.max(Number(org.storage_used_bytes) || 0, computedStorageBytes);

  return res.json({
    org,
    usage: {
      screens: devicesRes.error ? 0 : devicesRes.count || 0,
      buses: busesRes.error ? 0 : busesRes.count || 0,
      media_items: mediaRes.error ? 0 : uniqueMediaCount,
      storage_used_bytes: storageUsedBytes,
      storage_used_mb: Number((storageUsedBytes / 1048576).toFixed(2)),
      schedules: schedRes.error ? 0 : schedRes.count || 0,
    },
    needsWorkspace: false,
    plans: PLAN_LIST,
  });
});

// Self-serve workspace bootstrap: creates a new 'starter' organization and assigns user as admin
router.post('/bootstrap', bootstrapLimiter, authenticate, async (req, res) => {
  try {
    // If user already belongs to an org, return it cleanly (idempotent)
    if (req.orgId) {
      const { data: existingOrg } = await supabase
        .from('organizations')
        .select('*')
        .eq('id', req.orgId)
        .maybeSingle();
      if (existingOrg) {
        return res.status(200).json({ org: existingOrg, alreadyExists: true });
      }
    }

    const rawName = String(req.body?.name || '').trim();
    if (rawName.length < 2 || rawName.length > 80) {
      return res.status(400).json({ error: 'Workspace name must be between 2 and 80 characters.' });
    }

    const baseSlug = slugifyOrgName(req.body?.slug || rawName);
    const uniqueSlug = `${baseSlug}-${Math.random().toString(36).slice(2, 7)}`;
    const starter = PLAN_TIERS.starter;

    const { data: org, error: orgErr } = await supabase
      .from('organizations')
      .insert([
        {
          name: rawName,
          slug: uniqueSlug,
          plan: 'starter',
          max_screens: starter.max_screens,
          max_media_items: starter.max_media_items,
          max_file_size_mb: starter.max_file_size_mb,
          storage_limit_mb: starter.storage_limit_mb,
          storage_used_bytes: 0,
          max_schedules: starter.max_schedules,
          subscription_status: 'active',
        },
      ])
      .select('*')
      .single();

    if (orgErr) {
      if (orgErr.code === 'PGRST205' || orgErr.code === '42P01') {
        return res.status(503).json({
          error: 'migration_required',
          message: 'Apply Phase 6 SaaS migration before creating workspaces.',
        });
      }
      return res.status(400).json({ error: orgErr.message });
    }

    // Assign authenticated user as admin of their new workspace
    const { error: roleErr } = await supabase.from('user_roles').insert([
      {
        user_id: req.user.id,
        role: 'admin',
        org_id: org.id,
      },
    ]);

    if (roleErr) {
      // Roll back org creation so no orphan workspace remains
      await supabase.from('organizations').delete().eq('id', org.id);
      return res.status(500).json({ error: roleErr.message });
    }

    await logAudit({
      orgId: org.id,
      actorUserId: req.user.id,
      action: 'org.bootstrap',
      targetType: 'organization',
      targetId: org.id,
      metadata: { name: org.name, plan: 'starter' },
    });

    return res.status(201).json({ org, alreadyExists: false });
  } catch (e) {
    console.error('[orgs] POST /bootstrap failed:', e);
    return res.status(500).json({ error: 'Failed to create workspace' });
  }
});

// Audit logs scoped strictly to caller's org_id
router.get('/audit-logs', authenticate, requireOrg, requireRole('admin', 'manager'), readHeartbeatLimiter, async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const { data, error } = await supabase
    .from('audit_logs')
    .select('id, actor_user_id, action, target_type, target_id, metadata, created_at')
    .eq('org_id', req.orgId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    if (error.code === 'PGRST205' || error.code === '42P01') {
      return res.json([]);
    }
    return res.status(500).json({ error: error.message });
  }

  return res.json(data || []);
});

export default router;
