-- Phase 6 SaaS Migration: Multi-Tenant Organizations, Quotas (Limits Only),
-- UUID-Scoped Isolation, Device Revocation, Audit Logs, and Atomic RPCs.
--
-- Plan tiers (limits only — NO prices):
--   starter:    3 displays, 5 media items, 20 MB max file, 100 MB storage, 10 schedules
--   growth:     25 displays, 50 media items, 50 MB max file, 2048 MB storage, 50 schedules
--   enterprise: NULL (unlimited) displays/media/schedules, custom file size & storage

-- 1. Create public.organizations
CREATE TABLE IF NOT EXISTS public.organizations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                TEXT NOT NULL,
  slug                TEXT NOT NULL UNIQUE,
  plan                TEXT NOT NULL DEFAULT 'starter'
                        CHECK (plan IN ('starter', 'growth', 'enterprise')),
  max_screens         INTEGER NOT NULL DEFAULT 3,
  max_media_items     INTEGER DEFAULT 5,
  max_file_size_mb    INTEGER NOT NULL DEFAULT 20,
  storage_limit_mb    INTEGER NOT NULL DEFAULT 100,
  storage_used_bytes  BIGINT NOT NULL DEFAULT 0,
  max_schedules       INTEGER DEFAULT 10,
  subscription_status TEXT NOT NULL DEFAULT 'active'
                        CHECK (subscription_status IN ('active', 'suspended', 'trialing')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Allow NULL max_screens for unlimited enterprise plan if migrating from NOT NULL
ALTER TABLE public.organizations
  ALTER COLUMN max_screens DROP NOT NULL;

-- 2. Seed Default Fleet organization with 'growth' limits so existing demo data is preserved
INSERT INTO public.organizations (
  name, slug, plan, max_screens, max_media_items, max_file_size_mb,
  storage_limit_mb, max_schedules, subscription_status
)
VALUES (
  'Default Fleet', 'default-fleet', 'growth', 25, 50, 50,
  2048, 50, 'active'
)
ON CONFLICT (slug) DO NOTHING;

-- 3. Ensure devices, schedules, and audit_logs tables exist
CREATE TABLE IF NOT EXISTS public.devices (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_name       TEXT NOT NULL UNIQUE,
  bus_id            UUID REFERENCES public.buses(id) ON DELETE SET NULL,
  device_token_hash TEXT,
  status            TEXT NOT NULL DEFAULT 'offline',
  last_seen         TIMESTAMPTZ,
  revoked_at        TIMESTAMPTZ,
  registered_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.devices
  ADD COLUMN IF NOT EXISTS device_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.schedules (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bus_id       UUID REFERENCES public.buses(id) ON DELETE CASCADE,
  media_id     UUID REFERENCES public.media_library(id) ON DELETE CASCADE,
  start_time   TIMESTAMPTZ NOT NULL,
  end_time     TIMESTAMPTZ NOT NULL,
  priority     INTEGER NOT NULL DEFAULT 1,
  is_active    BOOLEAN NOT NULL DEFAULT true,
  is_overnight BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.schedules
  ADD COLUMN IF NOT EXISTS is_overnight BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.media_library
  ADD COLUMN IF NOT EXISTS size_bytes BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_user_id UUID,
  action        TEXT NOT NULL,
  target_type   TEXT,
  target_id     TEXT,
  metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
  ON public.audit_logs (org_id, created_at DESC);

-- 4. Add org_id to tenant tables, backfill into Default Fleet, enforce NOT NULL
DO $$
DECLARE
  v_default_org UUID;
  v_tbl TEXT;
BEGIN
  SELECT id INTO v_default_org
    FROM public.organizations
   WHERE slug = 'default-fleet'
   LIMIT 1;

  FOREACH v_tbl IN ARRAY ARRAY[
    'user_roles',
    'buses',
    'route_midpoints',
    'media_library',
    'news_feeds',
    'devices',
    'schedules'
  ]
  LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE',
        v_tbl
      );
      EXECUTE format(
        'UPDATE public.%I SET org_id = $1 WHERE org_id IS NULL',
        v_tbl
      ) USING v_default_org;
      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN org_id SET NOT NULL',
        v_tbl
      );
      EXECUTE format(
        'CREATE INDEX IF NOT EXISTS %I ON public.%I (org_id)',
        'idx_' || v_tbl || '_org_id',
        v_tbl
      );
    END IF;
  END LOOP;
END $$;

-- 5. Change buses uniqueness from global bus_number to UNIQUE (org_id, bus_number)
DO $$
BEGIN
  IF to_regclass('public.buses') IS NOT NULL THEN
    ALTER TABLE public.buses DROP CONSTRAINT IF EXISTS buses_bus_number_key;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = 'buses_org_id_bus_number_key'
         AND conrelid = 'public.buses'::regclass
    ) THEN
      ALTER TABLE public.buses
        ADD CONSTRAINT buses_org_id_bus_number_key UNIQUE (org_id, bus_number);
    END IF;
  END IF;
END $$;

-- 6. Supporting indexes for tenant lookups & revocation
CREATE INDEX IF NOT EXISTS idx_devices_org_active
  ON public.devices (org_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_devices_token_hash_active
  ON public.devices (device_token_hash)
  WHERE device_token_hash IS NOT NULL AND revoked_at IS NULL;

-- 7. Enforce 20 MB file_size_limit on Supabase Storage bucket 'media-files' (if permitted)
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    UPDATE storage.buckets
       SET file_size_limit = 20971520 -- 20 MB
     WHERE id = 'media-files';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not update storage.buckets.file_size_limit: %', SQLERRM;
END $$;

-- 8. Helper: resolve authenticated user's org_id
CREATE OR REPLACE FUNCTION public.user_org_id(p_user_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT org_id
    FROM public.user_roles
   WHERE user_id = p_user_id
   ORDER BY created_at ASC NULLS LAST
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.user_org_id(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_org_id(UUID) TO authenticated, service_role;

-- 9. Strict Tenant-Isolated RLS Policies
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org_select_own" ON public.organizations;
CREATE POLICY "org_select_own"
  ON public.organizations FOR SELECT TO authenticated
  USING (id = public.user_org_id(auth.uid()));

DROP POLICY IF EXISTS "audit_logs_select_own" ON public.audit_logs;
CREATE POLICY "audit_logs_select_own"
  ON public.audit_logs FOR SELECT TO authenticated
  USING (org_id = public.user_org_id(auth.uid()));

DO $$
DECLARE
  v_tbl TEXT;
  v_pol RECORD;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'user_roles',
    'buses',
    'route_midpoints',
    'media_library',
    'news_feeds',
    'devices',
    'schedules'
  ]
  LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);

      -- Drop previous permissive/legacy policies to eliminate cross-tenant IDOR leaks
      FOR v_pol IN
        SELECT policyname FROM pg_policies
         WHERE schemaname = 'public' AND tablename = v_tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol.policyname, v_tbl);
      END LOOP;

      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (org_id = public.user_org_id(auth.uid()))',
        v_tbl || '_tenant_select',
        v_tbl
      );
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (org_id = public.user_org_id(auth.uid()))',
        v_tbl || '_tenant_insert',
        v_tbl
      );
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (org_id = public.user_org_id(auth.uid())) WITH CHECK (org_id = public.user_org_id(auth.uid()))',
        v_tbl || '_tenant_update',
        v_tbl
      );
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (org_id = public.user_org_id(auth.uid()))',
        v_tbl || '_tenant_delete',
        v_tbl
      );
    END IF;
  END LOOP;
END $$;

-- 10. Atomic RPC: pair_device_for_bus (locks org row and enforces max_screens)
CREATE OR REPLACE FUNCTION public.pair_device_for_bus(
  p_org_id      UUID,
  p_bus_id      UUID,
  p_device_name TEXT,
  p_token_hash  TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org public.organizations%ROWTYPE;
  v_bus public.buses%ROWTYPE;
  v_existing public.devices%ROWTYPE;
  v_active_count INTEGER;
  v_device public.devices%ROWTYPE;
BEGIN
  IF p_org_id IS NULL OR p_bus_id IS NULL OR NULLIF(btrim(p_device_name), '') IS NULL OR NULLIF(btrim(p_token_hash), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_org
    FROM public.organizations
   WHERE id = p_org_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'org_not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_bus
    FROM public.buses
   WHERE id = p_bus_id AND org_id = p_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'bus_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Check if device with same name already exists in this org (re-pairing doesn't consume a new slot)
  SELECT * INTO v_existing
    FROM public.devices
   WHERE org_id = p_org_id AND device_name = btrim(p_device_name)
   LIMIT 1;

  IF (v_existing.id IS NULL OR v_existing.revoked_at IS NOT NULL) AND v_org.max_screens IS NOT NULL THEN
    SELECT COUNT(*)::INTEGER INTO v_active_count
      FROM public.devices
     WHERE org_id = p_org_id AND revoked_at IS NULL;

    IF v_active_count >= v_org.max_screens THEN
      RAISE EXCEPTION 'quota_exceeded_screens: limit is %', v_org.max_screens
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  INSERT INTO public.devices (org_id, device_name, bus_id, device_token_hash, status, revoked_at)
  VALUES (p_org_id, btrim(p_device_name), p_bus_id, btrim(p_token_hash), 'offline', NULL)
  ON CONFLICT (device_name) DO UPDATE
    SET bus_id            = EXCLUDED.bus_id,
        device_token_hash = EXCLUDED.device_token_hash,
        status            = 'offline',
        revoked_at        = NULL
    WHERE public.devices.org_id = p_org_id
  RETURNING * INTO v_device;

  IF v_device.id IS NULL THEN
    RAISE EXCEPTION 'device_name_taken' USING ERRCODE = '23505';
  END IF;

  RETURN jsonb_build_object(
    'id', v_device.id,
    'org_id', v_device.org_id,
    'device_name', v_device.device_name,
    'bus_id', v_device.bus_id,
    'status', v_device.status,
    'registered_at', v_device.registered_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pair_device_for_bus(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pair_device_for_bus(UUID, UUID, TEXT, TEXT) TO service_role;

-- 11. Atomic RPC: check_and_reserve_media_quota
--     Enforces max_file_size_mb (20 MB Starter), max_media_items (5 Starter), and storage_limit_mb (100 MB Starter)
CREATE OR REPLACE FUNCTION public.check_and_reserve_media_quota(
  p_org_id    UUID,
  p_new_bytes BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org public.organizations%ROWTYPE;
  v_media_count INTEGER;
  v_max_file_bytes BIGINT;
  v_storage_limit_bytes BIGINT;
BEGIN
  IF p_org_id IS NULL OR p_new_bytes IS NULL OR p_new_bytes < 0 THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_org
    FROM public.organizations
   WHERE id = p_org_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'org_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_max_file_bytes := v_org.max_file_size_mb::BIGINT * 1048576;
  IF p_new_bytes > v_max_file_bytes THEN
    RAISE EXCEPTION 'file_too_large: max % MB per file', v_org.max_file_size_mb
      USING ERRCODE = 'P0001';
  END IF;

  IF v_org.max_media_items IS NOT NULL THEN
    SELECT COUNT(DISTINCT btrim(url))::INTEGER INTO v_media_count
      FROM public.media_library
     WHERE org_id = p_org_id
       AND NULLIF(btrim(url), '') IS NOT NULL;

    IF v_media_count >= v_org.max_media_items THEN
      RAISE EXCEPTION 'quota_exceeded_media: limit is % media assets', v_org.max_media_items
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_storage_limit_bytes := v_org.storage_limit_mb::BIGINT * 1048576;
  IF (v_org.storage_used_bytes + p_new_bytes) > v_storage_limit_bytes THEN
    RAISE EXCEPTION 'quota_exceeded_storage: limit is % MB', v_org.storage_limit_mb
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.organizations
     SET storage_used_bytes = storage_used_bytes + p_new_bytes
   WHERE id = p_org_id;

  RETURN jsonb_build_object(
    'ok', true,
    'storage_used_bytes', v_org.storage_used_bytes + p_new_bytes,
    'max_file_size_mb', v_org.max_file_size_mb,
    'max_media_items', v_org.max_media_items,
    'storage_limit_mb', v_org.storage_limit_mb
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_reserve_media_quota(UUID, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_reserve_media_quota(UUID, BIGINT) TO service_role;

-- 12. Atomic RPC: flip_route_for_bus (UUID-scoped by p_org_id & p_bus_id)
CREATE OR REPLACE FUNCTION public.flip_route_for_bus(
  p_org_id UUID,
  p_bus_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bus public.buses%ROWTYPE;
  v_reversed_count INTEGER := 0;
BEGIN
  IF p_org_id IS NULL OR p_bus_id IS NULL THEN
    RAISE EXCEPTION 'p_org_id and p_bus_id are required' USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_bus
    FROM public.buses
   WHERE id = p_bus_id AND org_id = p_org_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'bus_not_found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.buses
     SET start_point     = v_bus.end_point,
         end_point       = v_bus.start_point,
         start_latitude  = v_bus.end_latitude,
         start_longitude = v_bus.end_longitude,
         end_latitude    = v_bus.start_latitude,
         end_longitude   = v_bus.start_longitude,
         updated_at      = NOW()
   WHERE id = v_bus.id AND org_id = p_org_id
  RETURNING * INTO v_bus;

  IF to_regclass('public.route_midpoints') IS NOT NULL THEN
    WITH ranked AS (
      SELECT id,
             (ROW_NUMBER() OVER (ORDER BY order_index DESC, id DESC) - 1)::INTEGER AS new_idx
        FROM public.route_midpoints
       WHERE org_id = p_org_id AND bus_number = v_bus.bus_number
    )
    UPDATE public.route_midpoints m
       SET order_index = r.new_idx
      FROM ranked r
     WHERE m.id = r.id AND m.org_id = p_org_id;

    GET DIAGNOSTICS v_reversed_count = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'org_id', v_bus.org_id,
    'bus_id', v_bus.id,
    'bus_number', v_bus.bus_number,
    'start_point', v_bus.start_point,
    'end_point', v_bus.end_point,
    'start_latitude', v_bus.start_latitude,
    'start_longitude', v_bus.start_longitude,
    'end_latitude', v_bus.end_latitude,
    'end_longitude', v_bus.end_longitude,
    'midpoints_reversed', v_reversed_count,
    'flipped_at', NOW()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.flip_route_for_bus(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flip_route_for_bus(UUID, UUID) TO service_role;

-- 13. Atomic RPC: replace_bus_media (UUID-scoped by p_org_id & p_bus_ids)
CREATE OR REPLACE FUNCTION public.replace_bus_media(
  p_org_id  UUID,
  p_bus_ids UUID[],
  p_items   JSONB
)
RETURNS SETOF public.media_library
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_valid_bus_ids UUID[];
BEGIN
  IF p_org_id IS NULL THEN
    RAISE EXCEPTION 'p_org_id is required' USING ERRCODE = '22023';
  END IF;

  IF p_bus_ids IS NULL OR array_length(p_bus_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'p_bus_ids is required' USING ERRCODE = '22023';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'p_items must be a non-empty JSON array' USING ERRCODE = '22023';
  END IF;

  SELECT ARRAY_AGG(id) INTO v_valid_bus_ids
    FROM public.buses
   WHERE org_id = p_org_id AND id = ANY(p_bus_ids);

  IF v_valid_bus_ids IS NULL OR array_length(v_valid_bus_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'no_matching_buses_in_org' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.media_library
   WHERE org_id = p_org_id AND bus_id = ANY(v_valid_bus_ids);

  RETURN QUERY
  INSERT INTO public.media_library (org_id, name, type, url, bus_id, size_bytes)
  SELECT DISTINCT ON (bid, btrim(item->>'url'))
    p_org_id,
    COALESCE(NULLIF(btrim(item->>'name'), ''), 'Media'),
    CASE WHEN btrim(item->>'type') = 'link' THEN 'link' ELSE 'file' END,
    btrim(item->>'url'),
    bid,
    COALESCE(NULLIF(btrim(item->>'size_bytes'), '')::BIGINT, 0)
  FROM unnest(v_valid_bus_ids) AS bid
  CROSS JOIN jsonb_array_elements(p_items) AS item
  WHERE NULLIF(btrim(item->>'url'), '') IS NOT NULL
  ORDER BY bid, btrim(item->>'url')
  RETURNING *;
END;
$$;

REVOKE ALL ON FUNCTION public.replace_bus_media(UUID, UUID[], JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_bus_media(UUID, UUID[], JSONB) TO service_role;
