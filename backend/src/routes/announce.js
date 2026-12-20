import { Router } from 'express';
import { authenticateDeviceOrRole } from '../middleware/auth.js';
import { readHeartbeatLimiter } from '../middleware/rateLimit.js';

// In-memory last announced landmark per bus with TTL eviction to prevent unbounded growth
const lastAnnouncedMap = new Map();
const ANNOUNCEMENT_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1000;

function evictStaleAnnouncements(nowTs = Date.now()) {
  for (const [key, entry] of lastAnnouncedMap.entries()) {
    if (!entry || nowTs - (entry.ts || 0) > ANNOUNCEMENT_TTL_MS) {
      lastAnnouncedMap.delete(key);
    }
  }
  while (lastAnnouncedMap.size > MAX_CACHE_ENTRIES) {
    const oldestKey = lastAnnouncedMap.keys().next().value;
    if (oldestKey === undefined) break;
    lastAnnouncedMap.delete(oldestKey);
  }
}

const cleanupTimer = setInterval(() => evictStaleAnnouncements(), 10 * 60 * 1000);
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export async function detectAndAnnounceLandmark(
  io,
  { busId, busUuid = null, orgId = null, lat, lng, force = false },
  supabase = null
) {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  const busKey = (busId ?? '').toString().trim();
  if (!busKey || !Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
    return { ok: false, error: 'Invalid payload' };
  }

  if (!supabase) {
    return { ok: false, error: 'supabase_unavailable' };
  }

  try {
    let mpQuery = supabase
      .from('route_midpoints')
      .select('id,name,lat,lng,radius_m,order_index,active')
      .eq('bus_number', busKey)
      .eq('active', true)
      .order('order_index', { ascending: true });
    let busQuery = supabase
      .from('buses')
      .select('id,org_id,start_point,end_point,start_latitude,start_longitude,end_latitude,end_longitude')
      .eq('bus_number', busKey);

    if (orgId) {
      mpQuery = mpQuery.eq('org_id', orgId);
      busQuery = busQuery.eq('org_id', orgId);
    }

    const [{ data: mps, error: mpErr }, { data: busRow, error: busErr }] = await Promise.all([
      mpQuery,
      busQuery.limit(1).maybeSingle(),
    ]);

    if (mpErr) console.warn('[announce] midpoints fetch warning:', mpErr.message);
    if (busErr) console.warn('[announce] bus fetch warning:', busErr.message);

    const effectiveOrgId = orgId || busRow?.org_id || null;
    const effectiveBusUuid = busUuid || busRow?.id || null;

    const candidates = Array.isArray(mps) ? [...mps] : [];
    if (busRow) {
      if (Number.isFinite(Number(busRow.start_latitude)) && Number.isFinite(Number(busRow.start_longitude))) {
        candidates.unshift({
          id: 'start',
          name: busRow.start_point || 'Start',
          lat: Number(busRow.start_latitude),
          lng: Number(busRow.start_longitude),
          radius_m: 150,
          order_index: -2,
          active: true,
        });
      }
      if (Number.isFinite(Number(busRow.end_latitude)) && Number.isFinite(Number(busRow.end_longitude))) {
        candidates.push({
          id: 'end',
          name: busRow.end_point || 'End',
          lat: Number(busRow.end_latitude),
          lng: Number(busRow.end_longitude),
          radius_m: 150,
          order_index: 999999,
          active: true,
        });
      }
    }

    if (candidates.length === 0) {
      return { ok: true, announced: false, reason: 'no_midpoints_configured' };
    }

    let best = null;
    for (const mp of candidates) {
      const mpLat = Number(mp.lat);
      const mpLng = Number(mp.lng);
      if (!Number.isFinite(mpLat) || !Number.isFinite(mpLng)) continue;
      const d = haversineMeters(latNum, lngNum, mpLat, mpLng);
      const r = Number(mp.radius_m) || 150;
      if (d > 500) continue;
      if (!best || d < best.distance) {
        const label =
          mp.name && String(mp.name).trim()
            ? String(mp.name).trim()
            : `Midpoint ${Number(mp.order_index ?? 0) + 1}`;
        best = { name: label, distance: d, radius: r };
      }
    }

    if (!best) {
      return { ok: true, announced: false, reason: 'no_midpoint_within_radius' };
    }

    const stage = best.distance <= (best.radius || 150) ? 'REACHED' : 'APPROACHING';
    const cacheKey = `${effectiveOrgId || 'global'}:${busKey}`;
    const nowTs = Date.now();
    const last = lastAnnouncedMap.get(cacheKey);
    if (!force && last && last.name === best.name && last.stage === stage) {
      if (stage === 'REACHED') {
        if (nowTs - (last.ts || 0) < 2500) {
          return { ok: true, announced: false, name: best.name, stage };
        }
      } else {
        return { ok: true, announced: false, name: best.name, stage };
      }
    }

    if (lastAnnouncedMap.size >= MAX_CACHE_ENTRIES) {
      evictStaleAnnouncements(nowTs);
    }
    lastAnnouncedMap.set(cacheKey, { name: best.name, stage, ts: nowTs });

    const payload = {
      type: 'LANDMARK',
      name: best.name,
      busId: busKey,
      busUuid: effectiveBusUuid,
      orgId: effectiveOrgId,
      stage,
    };

    if (io) {
      if (effectiveOrgId && effectiveBusUuid) {
        io.to(`org:${effectiveOrgId}:bus:${effectiveBusUuid}`).emit('announce:landmark', payload);
      } else {
        io.to(`bus:${busKey}`).emit('announce:landmark', payload);
      }
    }
    return { ok: true, announced: true, name: best.name, stage };
  } catch (e) {
    console.error('[announce] detectAndAnnounceLandmark failed:', e?.message || e);
    return { ok: false, error: 'detection_error' };
  }
}

export default function createAnnounceRoutes(io, supabase = null) {
  const router = Router();

  router.post('/announce-gps', authenticateDeviceOrRole('admin', 'operator'), readHeartbeatLimiter, async (req, res) => {
    try {
      const { busId, busUuid, lat, lng, force = false } = req.body || {};
      const result = await detectAndAnnounceLandmark(
        io,
        { busId, busUuid, orgId: req.orgId || null, lat, lng, force },
        supabase
      );
      return res.json(result);
    } catch (e) {
      console.error('[announce] POST /announce-gps error:', e?.message || e);
      return res.status(500).json({ error: 'Internal error' });
    }
  });

  router.get('/midpoints/public/:busNumber', readHeartbeatLimiter, async (req, res) => {
    try {
      if (!supabase) return res.status(500).json({ ok: false, error: 'supabase_unavailable' });
      const busNumber = String(req.params.busNumber || '').trim();
      if (!busNumber) return res.status(400).json({ ok: false, error: 'missing_bus_number' });
      let query = supabase
        .from('route_midpoints')
        .select('id,name,lat,lng,radius_m,order_index,active')
        .eq('bus_number', busNumber)
        .eq('active', true)
        .order('order_index', { ascending: true });
      if (typeof req.query.orgId === 'string' && req.query.orgId.trim()) {
        query = query.eq('org_id', req.query.orgId.trim());
      }
      const { data, error } = await query;
      if (error) return res.status(500).json({ ok: false, error: error.message });
      return res.json({ ok: true, items: data || [] });
    } catch (e) {
      console.error('[announce] GET /midpoints/public failed:', e?.message || e);
      return res.status(500).json({ ok: false, error: 'unexpected' });
    }
  });

  return router;
}
