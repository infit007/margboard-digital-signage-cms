-- Phase 2 Migration: Atomic flip_route_for_bus RPC, atomic media replacement,
-- device token storage, overnight schedule flag, and supporting indexes.

-- 1. Ensure device pairing token hash column exists on public.devices
ALTER TABLE public.devices
  ADD COLUMN IF NOT EXISTS device_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_devices_token_hash
  ON public.devices (device_token_hash)
  WHERE device_token_hash IS NOT NULL;

-- 2. Support explicit overnight schedules crossing midnight
ALTER TABLE public.schedules
  ADD COLUMN IF NOT EXISTS is_overnight BOOLEAN NOT NULL DEFAULT false;

-- 3. Helpful indexes for hot lookup paths
CREATE INDEX IF NOT EXISTS idx_buses_bus_number
  ON public.buses (bus_number);

DO $$
BEGIN
  IF to_regclass('public.route_midpoints') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_route_midpoints_bus_active_order
      ON public.route_midpoints (bus_number, active, order_index);
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.media_library') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_media_library_bus_created
      ON public.media_library (bus_id, created_at);
  END IF;
END $$;

-- 4. Atomic route flip RPC ("coming back" / return trip)
--    Swaps start/end names & coordinates on public.buses and reverses
--    order_index on public.route_midpoints inside a single transaction.
CREATE OR REPLACE FUNCTION public.flip_route_for_bus(p_bus_number TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bus public.buses%ROWTYPE;
  v_reversed_count INTEGER := 0;
BEGIN
  IF p_bus_number IS NULL OR btrim(p_bus_number) = '' THEN
    RAISE EXCEPTION 'p_bus_number is required';
  END IF;

  -- Lock the bus row so concurrent flips serialize cleanly
  SELECT *
    INTO v_bus
    FROM public.buses
   WHERE bus_number = btrim(p_bus_number)
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'bus_not_found: %', p_bus_number
      USING ERRCODE = 'P0002';
  END IF;

  -- Atomic swap of start and end terminal fields
  UPDATE public.buses
     SET start_point     = v_bus.end_point,
         end_point       = v_bus.start_point,
         start_latitude  = v_bus.end_latitude,
         start_longitude = v_bus.end_longitude,
         end_latitude    = v_bus.start_latitude,
         end_longitude   = v_bus.start_longitude,
         updated_at      = NOW()
   WHERE id = v_bus.id
  RETURNING * INTO v_bus;

  -- Reverse midpoint order_index atomically if route_midpoints exists
  IF to_regclass('public.route_midpoints') IS NOT NULL THEN
    WITH ranked AS (
      SELECT id,
             (ROW_NUMBER() OVER (ORDER BY order_index DESC, id DESC) - 1)::INTEGER AS new_idx
        FROM public.route_midpoints
       WHERE bus_number = v_bus.bus_number
    )
    UPDATE public.route_midpoints m
       SET order_index = r.new_idx
      FROM ranked r
     WHERE m.id = r.id;

    GET DIAGNOSTICS v_reversed_count = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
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

REVOKE ALL ON FUNCTION public.flip_route_for_bus(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flip_route_for_bus(TEXT) TO service_role;

-- 5. Atomic media playlist replacement per bus list
CREATE OR REPLACE FUNCTION public.replace_bus_media(p_bus_ids UUID[], p_items JSONB)
RETURNS SETOF public.media_library
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_bus_ids IS NULL OR array_length(p_bus_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'p_bus_ids is required';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'p_items must be a non-empty JSON array';
  END IF;

  DELETE FROM public.media_library
   WHERE bus_id = ANY(p_bus_ids);

  RETURN QUERY
  INSERT INTO public.media_library (name, type, url, bus_id)
  SELECT DISTINCT ON (bid, btrim(item->>'url'))
    COALESCE(NULLIF(btrim(item->>'name'), ''), 'Media'),
    CASE WHEN btrim(item->>'type') = 'link' THEN 'link' ELSE 'file' END,
    btrim(item->>'url'),
    bid
  FROM unnest(p_bus_ids) AS bid
  CROSS JOIN jsonb_array_elements(p_items) AS item
  WHERE NULLIF(btrim(item->>'url'), '') IS NOT NULL
  ORDER BY bid, btrim(item->>'url')
  RETURNING *;
END;
$$;

REVOKE ALL ON FUNCTION public.replace_bus_media(UUID[], JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_bus_media(UUID[], JSONB) TO service_role;

-- 6. Tighten RLS: explicitly note media_library as canonical store
-- (Ensure admin/manager write policies remain intact; drop anonymous write policies if any exist)
DO $$
BEGIN
  IF to_regclass('public.media_library') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Allow public insert media_library" ON public.media_library;
    DROP POLICY IF EXISTS "Allow public update media_library" ON public.media_library;
    DROP POLICY IF EXISTS "Allow public delete media_library" ON public.media_library;
  END IF;
END $$;
