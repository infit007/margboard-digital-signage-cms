import { Readable } from 'node:stream';
import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { validateProxyUrl } from '../lib/ssrf.js';
import { logAudit } from '../lib/audit.js';
import { authenticate, requireOrg, requireRole } from '../middleware/auth.js';
import { mediaAssignLimiter, mediaWriteLimiter, readHeartbeatLimiter } from '../middleware/rateLimit.js';

function emitMediaUpdatesForBuses(io, busData, rows, busIds, orgId) {
  if (!io || !Array.isArray(rows) || rows.length === 0) return;

  for (const bus of busData || []) {
    const busMediaItems = rows.filter((item) => item.bus_id === bus.id);
    const effectiveOrg = orgId || bus.org_id;
    const payload = {
      message: 'New media assigned to your display',
      orgId: effectiveOrg,
      busId: bus.id,
      busNumber: bus.bus_number,
      mediaCount: busMediaItems.length,
      mediaItems: busMediaItems,
    };

    const targetRooms = new Set([`bus:${bus.id}`, `bus:${bus.bus_number}`]);
    if (effectiveOrg) {
      targetRooms.add(`org:${effectiveOrg}:bus:${bus.id}`);
    }

    for (const room of targetRooms) {
      io.to(room).emit('media:update', payload);
      io.to(room).emit('playlist:update', {
        message: 'Playlist updated',
        orgId: effectiveOrg,
        busId: bus.id,
        busNumber: bus.bus_number,
        mediaItems: busMediaItems,
      });
      io.to(room).emit('media:refresh', {
        message: 'Media library updated',
        orgId: effectiveOrg,
        busIds,
        busId: bus.id,
        busNumber: bus.bus_number,
        mediaCount: rows.length,
      });
    }
  }
}

function extractStoragePath(url) {
  if (!url || typeof url !== 'string') return null;
  const marker = '/storage/v1/object/public/media-files/';
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  return decodeURIComponent(url.slice(idx + marker.length).split('?')[0]);
}

async function checkQuotaFallback(orgId, newBytes) {
  const { data: org, error: orgErr } = await supabase
    .from('organizations')
    .select('id, max_media_items, max_file_size_mb, storage_limit_mb, storage_used_bytes')
    .eq('id', orgId)
    .maybeSingle();

  if (orgErr || !org) {
    return { ok: false, status: 404, error: 'org_not_found', message: 'Organization not found.' };
  }

  const maxFileBytes = Number(org.max_file_size_mb || 20) * 1048576;
  if (newBytes > maxFileBytes) {
    return {
      ok: false,
      status: 413,
      error: 'file_too_large',
      message: `File exceeds your plan limit of ${org.max_file_size_mb} MB per file.`,
    };
  }

  const { data: mediaRows } = await supabase
    .from('media_library')
    .select('url')
    .eq('org_id', orgId);

  const uniqueUrls = new Set(
    (mediaRows || [])
      .map((r) => (typeof r?.url === 'string' ? r.url.trim() : ''))
      .filter(Boolean)
  );

  if (org.max_media_items !== null && uniqueUrls.size >= org.max_media_items) {
    return {
      ok: false,
      status: 403,
      error: 'quota_exceeded_media',
      message: `Media limit reached (${org.max_media_items} assets on your plan). Delete an asset or upgrade your plan.`,
    };
  }

  const storageLimitBytes = Number(org.storage_limit_mb || 100) * 1048576;
  if ((Number(org.storage_used_bytes) || 0) + newBytes > storageLimitBytes) {
    return {
      ok: false,
      status: 403,
      error: 'quota_exceeded_storage',
      message: `Storage limit reached (${org.storage_limit_mb} MB on your plan).`,
    };
  }

  return { ok: true, org };
}

export default function createMediaRoutes(io) {
  const router = Router();

  // Canonical media store: public.media_library (strictly scoped to req.orgId)
  router.get('/', authenticate, requireOrg, requireRole('admin', 'manager', 'operator'), readHeartbeatLimiter, async (req, res) => {
    const { data, error } = await supabase
      .from('media_library')
      .select('*')
      .eq('org_id', req.orgId)
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data || []);
  });

  // Register a media item while strictly enforcing org quotas (20 MB / 5 assets on Starter)
  router.post('/', authenticate, requireOrg, requireRole('admin', 'manager'), mediaWriteLimiter, async (req, res) => {
    try {
      const name = String(req.body?.name || 'Media').trim();
      const type = String(req.body?.type || 'file').trim() === 'link' ? 'link' : 'file';
      const url = String(req.body?.url || '').trim();
      const busId = req.body?.bus_id ? String(req.body.bus_id).trim() : null;
      const sizeBytes = Math.max(0, Number(req.body?.size_bytes) || 0);

      if (!url) return res.status(400).json({ error: 'url is required' });

      if (busId) {
        const { data: bus } = await supabase
          .from('buses')
          .select('id')
          .eq('id', busId)
          .eq('org_id', req.orgId)
          .maybeSingle();
        if (!bus) return res.status(404).json({ error: 'Bus not found in this workspace' });
      }

      // Enforce quota atomically via RPC (with safe fallback)
      const { error: quotaErr } = await supabase.rpc('check_and_reserve_media_quota', {
        p_org_id: req.orgId,
        p_new_bytes: sizeBytes,
      });

      if (quotaErr) {
        if (quotaErr.code === '42883' || quotaErr.code === 'PGRST202') {
          const check = await checkQuotaFallback(req.orgId, sizeBytes);
          if (!check.ok) {
            return res.status(check.status).json({ error: check.error, message: check.message });
          }
        } else if (quotaErr.message?.includes('file_too_large')) {
          return res.status(413).json({ error: 'file_too_large', message: quotaErr.message });
        } else if (
          quotaErr.code === 'P0001' ||
          quotaErr.message?.includes('quota_exceeded_media') ||
          quotaErr.message?.includes('quota_exceeded_storage')
        ) {
          return res.status(403).json({ error: 'quota_exceeded', message: quotaErr.message });
        } else {
          return res.status(400).json({ error: quotaErr.message });
        }
      }

      const { data, error } = await supabase
        .from('media_library')
        .insert([
          {
            org_id: req.orgId,
            name,
            type,
            url,
            bus_id: busId,
            size_bytes: sizeBytes,
          },
        ])
        .select('*')
        .single();

      if (error) return res.status(400).json({ error: error.message });

      await logAudit({
        orgId: req.orgId,
        actorUserId: req.user.id,
        action: 'media.create',
        targetType: 'media_library',
        targetId: data.id,
        metadata: { name, type, size_bytes: sizeBytes },
      });

      return res.status(201).json(data);
    } catch (e) {
      console.error('[media] POST / failed:', e);
      return res.status(500).json({ error: e.message });
    }
  });

  // Delete media item, clean up Supabase Storage object, and decrement org storage_used_bytes
  router.delete('/:id', authenticate, requireOrg, requireRole('admin', 'manager'), async (req, res) => {
    try {
      const { id } = req.params;
      const { data: row, error: fetchErr } = await supabase
        .from('media_library')
        .select('id, org_id, name, url, size_bytes')
        .eq('id', id)
        .eq('org_id', req.orgId)
        .maybeSingle();

      if (fetchErr) return res.status(500).json({ error: fetchErr.message });
      if (!row) return res.status(404).json({ error: 'Media item not found in this workspace' });

      // Delete all assignment rows for this unique URL within the caller's org
      const cleanUrl = String(row.url || '').trim();
      let delQuery = supabase.from('media_library').delete().eq('org_id', req.orgId);
      if (cleanUrl) {
        delQuery = delQuery.eq('url', cleanUrl);
      } else {
        delQuery = delQuery.eq('id', id);
      }
      const { error: delErr } = await delQuery;
      if (delErr) return res.status(400).json({ error: delErr.message });

      // Remove storage file only if no other media_library row (in any org) references the same URL
      const storagePath = extractStoragePath(cleanUrl);
      if (storagePath) {
        const { count: refCount } = await supabase
          .from('media_library')
          .select('id', { count: 'exact', head: true })
          .eq('url', cleanUrl);
        if ((refCount || 0) === 0) {
          const { error: rmErr } = await supabase.storage.from('media-files').remove([storagePath]);
          if (rmErr) console.warn('[media] storage remove warning:', rmErr.message);
        }
      }

      const freedBytes = Number(row.size_bytes) || 0;
      if (freedBytes > 0) {
        const { data: org } = await supabase
          .from('organizations')
          .select('storage_used_bytes')
          .eq('id', req.orgId)
          .maybeSingle();
        if (org) {
          const nextUsed = Math.max(0, (Number(org.storage_used_bytes) || 0) - freedBytes);
          await supabase
            .from('organizations')
            .update({ storage_used_bytes: nextUsed })
            .eq('id', req.orgId);
        }
      }

      await logAudit({
        orgId: req.orgId,
        actorUserId: req.user.id,
        action: 'media.delete',
        targetType: 'media_library',
        targetId: id,
        metadata: { name: row.name, freed_bytes: freedBytes },
      });

      return res.json({ ok: true, id, freed_bytes: freedBytes });
    } catch (e) {
      console.error('[media] DELETE /:id failed:', e);
      return res.status(500).json({ error: e.message });
    }
  });

  // Read-only public endpoint for display bootstrap (deduplicated by URL)
  router.get('/public', readHeartbeatLimiter, async (_req, res) => {
    const { data, error } = await supabase
      .from('media_library')
      .select('url, type, name')
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    const seen = new Set();
    const unique = [];
    for (const row of data || []) {
      if (row?.url && !seen.has(row.url)) {
        seen.add(row.url);
        unique.push({ url: row.url, type: row.type, name: row.name });
      }
    }
    return res.json(unique);
  });

  // Read-only public endpoint to get media for specific bus UUID
  router.get('/public/bus/:busId', readHeartbeatLimiter, async (req, res) => {
    const { busId } = req.params;
    const { data, error } = await supabase
      .from('media_library')
      .select('url, type, name, bus_id, created_at')
      .eq('bus_id', busId)
      .order('created_at', { ascending: true });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data || []);
  });

  // Read-only public endpoint to get media by bus number directly (optionally filtered by orgId)
  router.get('/public/bus-number/:busNumber', readHeartbeatLimiter, async (req, res) => {
    try {
      const busNumber = String(req.params.busNumber || '').trim();
      if (!busNumber) return res.status(400).json({ error: 'busNumber required' });
      let query = supabase.from('buses').select('id, bus_number, org_id').eq('bus_number', busNumber);
      if (typeof req.query.orgId === 'string' && req.query.orgId.trim()) {
        query = query.eq('org_id', req.query.orgId.trim());
      }
      const { data: bus, error: busErr } = await query.limit(1).maybeSingle();
      if (busErr) return res.status(500).json({ error: busErr.message });
      if (!bus) return res.json([]);
      const { data, error } = await supabase
        .from('media_library')
        .select('url, type, name, bus_id, created_at')
        .eq('bus_id', bus.id)
        .order('created_at', { ascending: true });
      if (error) return res.status(500).json({ error: error.message });
      return res.json(data || []);
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  });

  // Authenticated atomic media assignment (admin or manager, scoped to req.orgId)
  router.post('/assign', authenticate, requireOrg, requireRole('admin', 'manager'), mediaAssignLimiter, async (req, res) => {
    try {
      const { busIds, items } = req.body || {};
      if (!Array.isArray(busIds) || busIds.length === 0) {
        return res.status(400).json({ error: 'busIds required' });
      }
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'items required' });
      }

      const seenUrls = new Set();
      const validItems = [];
      for (const it of items) {
        if (!it || typeof it.url !== 'string' || !it.url.trim() || typeof it.type !== 'string' || !it.type.trim()) {
          continue;
        }
        const url = String(it.url).trim();
        if (seenUrls.has(url)) continue;
        seenUrls.add(url);
        validItems.push({
          name: String(it.name || 'Media').trim(),
          type: String(it.type).trim(),
          url,
          size_bytes: Math.max(0, Number(it.size_bytes) || 0),
        });
      }

      if (validItems.length === 0) {
        return res.status(400).json({ error: 'No valid media items' });
      }

      const uniqueBusIds = Array.from(new Set(busIds.map((id) => String(id || '').trim()).filter(Boolean)));
      if (uniqueBusIds.length === 0) {
        return res.status(400).json({ error: 'No valid busIds provided' });
      }

      // Verify all requested buses belong to caller's org (prevents cross-tenant IDOR)
      const { data: busData, error: busError } = await supabase
        .from('buses')
        .select('id, bus_number, org_id')
        .eq('org_id', req.orgId)
        .in('id', uniqueBusIds);

      if (busError) return res.status(500).json({ error: busError.message });
      if (!busData || busData.length === 0) {
        return res.status(404).json({ error: 'No matching buses found in this workspace' });
      }
      const allowedBusIds = busData.map((b) => b.id);

      let insertedRows = null;

      // Primary path: tenant-scoped atomic Postgres RPC transaction
      const { data: rpcData, error: rpcError } = await supabase.rpc('replace_bus_media', {
        p_org_id: req.orgId,
        p_bus_ids: allowedBusIds,
        p_items: validItems,
      });

      if (!rpcError && Array.isArray(rpcData)) {
        insertedRows = rpcData;
      } else if (rpcError && (rpcError.code === '42883' || rpcError.code === 'PGRST202')) {
        console.warn('[media] tenant replace_bus_media RPC missing; using org-scoped upsert fallback');
        const desiredKeys = new Set();
        const candidateRows = [];
        for (const busId of allowedBusIds) {
          for (const item of validItems) {
            const key = `${busId}::${item.url}`;
            if (desiredKeys.has(key)) continue;
            desiredKeys.add(key);
            candidateRows.push({
              org_id: req.orgId,
              name: item.name,
              type: item.type === 'link' ? 'link' : 'file',
              url: item.url,
              bus_id: busId,
              size_bytes: item.size_bytes,
            });
          }
        }

        const { data: existingRows, error: exErr } = await supabase
          .from('media_library')
          .select('id, bus_id, url')
          .eq('org_id', req.orgId)
          .in('bus_id', allowedBusIds);
        if (exErr) return res.status(500).json({ error: exErr.message });

        const { error: upsertErr } = await supabase
          .from('media_library')
          .upsert(candidateRows, { onConflict: 'bus_id,url' });

        if (upsertErr && upsertErr.code !== '42P10') {
          return res.status(400).json({ error: upsertErr.message });
        }

        const obsoleteIds = (existingRows || [])
          .filter((r) => !desiredKeys.has(`${r.bus_id}::${r.url}`))
          .map((r) => r.id);

        if (obsoleteIds.length > 0) {
          await supabase.from('media_library').delete().eq('org_id', req.orgId).in('id', obsoleteIds);
        }

        const { data: finalRows } = await supabase
          .from('media_library')
          .select('id, org_id, name, type, url, bus_id, size_bytes')
          .eq('org_id', req.orgId)
          .in('bus_id', allowedBusIds);
        insertedRows = finalRows || [];
      } else {
        return res.status(400).json({ error: rpcError?.message || 'Failed to assign media' });
      }

      emitMediaUpdatesForBuses(io, busData, insertedRows, allowedBusIds, req.orgId);

      await logAudit({
        orgId: req.orgId,
        actorUserId: req.user.id,
        action: 'media.assign',
        targetType: 'buses',
        targetId: allowedBusIds.join(','),
        metadata: { busCount: allowedBusIds.length, itemCount: validItems.length },
      });

      return res.status(200).json({
        inserted: insertedRows?.length || 0,
        items: insertedRows,
        replaced: true,
        message: `Updated playlist for ${allowedBusIds.length} display(s) with ${validItems.length} item(s)`,
      });
    } catch (e) {
      console.error('[media] POST /assign failed:', e);
      return res.status(500).json({ error: e.message });
    }
  });

  // Retired Cloudinary upload endpoint
  router.post('/upload', authenticate, requireRole('admin'), (_req, res) => {
    return res.status(410).json({
      error: 'Legacy Cloudinary upload endpoint is retired. Upload assets to Supabase Storage bucket "media-files" and register via POST /api/media.',
    });
  });

  // Authenticated purge trigger strictly scoped to caller's org buses
  router.post('/notify-purge', authenticate, requireOrg, requireRole('admin', 'manager'), mediaAssignLimiter, async (req, res) => {
    try {
      const { busIds } = req.body || {};
      if (!io) return res.status(200).json({ ok: true });
      let query = supabase.from('buses').select('id, bus_number, org_id').eq('org_id', req.orgId);
      if (Array.isArray(busIds) && busIds.length) {
        query = query.in('id', busIds);
      }
      const { data: busData, error } = await query;
      if (error) return res.status(500).json({ error: error.message });
      for (const bus of busData || []) {
        io.to(`org:${req.orgId}:bus:${bus.id}`).emit('playlist:update', {
          message: 'purge',
          orgId: req.orgId,
          busId: bus.id,
          busNumber: bus.bus_number,
        });
        io.to(`bus:${bus.id}`).emit('playlist:update', { message: 'purge', busId: bus.id, busNumber: bus.bus_number });
      }
      return res.json({ ok: true });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  });

  // Hardened media proxy with strict host/IP SSRF allowlist & Node 18+ Web ReadableStream piping
  router.get('/public/proxy', readHeartbeatLimiter, async (req, res) => {
    try {
      const validation = await validateProxyUrl(req.query.url);
      if (!validation.ok) {
        return res.status(validation.status).json({ error: validation.error });
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      let upstream;
      try {
        upstream = await fetch(validation.url.toString(), {
          redirect: 'manual',
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      if (upstream.status >= 300 && upstream.status < 400) {
        return res.status(403).json({ error: 'Upstream redirects are not permitted by media proxy' });
      }

      if (!upstream.ok) {
        return res.status(502).json({ error: `Upstream ${upstream.status}` });
      }

      const contentType = upstream.headers.get('content-type');
      if (contentType) res.setHeader('Content-Type', contentType);
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);

      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Accept-Ranges', 'bytes');

      if (!upstream.body) {
        return res.status(502).json({ error: 'Empty upstream body' });
      }

      Readable.fromWeb(upstream.body).pipe(res);
      return undefined;
    } catch (e) {
      if (e?.name === 'AbortError') {
        return res.status(504).json({ error: 'Upstream media request timed out' });
      }
      return res.status(500).json({ error: e.message });
    }
  });

  return router;
}
