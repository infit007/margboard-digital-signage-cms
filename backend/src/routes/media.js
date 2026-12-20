import { Readable } from 'node:stream';
import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { validateProxyUrl } from '../lib/ssrf.js';
import { authenticate, requireRole } from '../middleware/auth.js';

function emitMediaUpdatesForBuses(io, busData, rows, busIds) {
  if (!io || !Array.isArray(rows) || rows.length === 0) return;

  for (const bus of busData || []) {
    const busMediaItems = rows.filter((item) => item.bus_id === bus.id);
    const payload = {
      message: 'New media assigned to your bus',
      busId: bus.id,
      busNumber: bus.bus_number,
      mediaCount: busMediaItems.length,
      mediaItems: busMediaItems,
    };

    io.to(`bus:${bus.id}`).emit('media:update', payload);
    io.to(`bus:${bus.bus_number}`).emit('media:update', payload);
    io.to(`bus:${bus.id}`).emit('playlist:update', {
      message: 'Playlist updated',
      busId: bus.id,
      busNumber: bus.bus_number,
      mediaItems: busMediaItems,
    });
    io.to(`bus:${bus.bus_number}`).emit('playlist:update', {
      message: 'Playlist updated',
      busId: bus.id,
      busNumber: bus.bus_number,
      mediaItems: busMediaItems,
    });
  }

  // Only send targeted refresh notifications to affected bus rooms
  for (const bus of busData || []) {
    io.to(`bus:${bus.id}`).emit('media:refresh', {
      message: 'Media library updated',
      busIds,
      busNumber: bus.bus_number,
      mediaCount: rows.length,
    });
    io.to(`bus:${bus.bus_number}`).emit('media:refresh', {
      message: 'Media library updated',
      busIds,
      busNumber: bus.bus_number,
      mediaCount: rows.length,
    });
  }
}

export default function createMediaRoutes(io) {
  const router = Router();

  // Canonical media store: public.media_library (Supabase Storage)
  router.get('/', authenticate, requireRole('admin', 'manager', 'operator'), async (_req, res) => {
    const { data, error } = await supabase
      .from('media_library')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data);
  });

  // Read-only public endpoint for TV Display App (deduplicated by URL)
  router.get('/public', async (_req, res) => {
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

  // Read-only public endpoint to get media for specific bus ID
  router.get('/public/bus/:busId', async (req, res) => {
    const { busId } = req.params;
    const { data, error } = await supabase
      .from('media_library')
      .select('url, type, name, bus_id, created_at')
      .eq('bus_id', busId)
      .order('created_at', { ascending: true });
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data);
  });

  // Read-only public endpoint to get media by bus number directly
  router.get('/public/bus-number/:busNumber', async (req, res) => {
    try {
      const busNumber = String(req.params.busNumber || '').trim();
      if (!busNumber) return res.status(400).json({ error: 'busNumber required' });
      const { data: bus, error: busErr } = await supabase
        .from('buses')
        .select('id, bus_number')
        .eq('bus_number', busNumber)
        .maybeSingle();
      if (busErr) return res.status(500).json({ error: busErr.message });
      if (!bus) return res.json([]);
      const { data, error } = await supabase
        .from('media_library')
        .select('url, type, name, bus_id, created_at')
        .eq('bus_id', bus.id)
        .order('created_at', { ascending: true });
      if (error) return res.status(500).json({ error: error.message });
      return res.json(data);
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  });

  // Authenticated atomic media assignment (admin or manager)
  // Body: { busIds: string[], items: { url: string, type: 'file'|'link'|'video'|'image', name?: string }[] }
  router.post('/assign', authenticate, requireRole('admin', 'manager'), async (req, res) => {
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
        });
      }

      if (validItems.length === 0) {
        return res.status(400).json({ error: 'No valid media items' });
      }

      const uniqueBusIds = Array.from(new Set(busIds.map((id) => String(id || '').trim()).filter(Boolean)));
      if (uniqueBusIds.length === 0) {
        return res.status(400).json({ error: 'No valid busIds provided' });
      }

      let insertedRows = null;

      // Primary path: atomic Postgres RPC transaction (delete + insert together)
      const { data: rpcData, error: rpcError } = await supabase.rpc('replace_bus_media', {
        p_bus_ids: uniqueBusIds,
        p_items: validItems,
      });

      if (!rpcError && Array.isArray(rpcData)) {
        insertedRows = rpcData;
      } else if (rpcError && (rpcError.code === '42883' || rpcError.code === 'PGRST202')) {
        // Fallback when replace_bus_media RPC isn't migrated yet:
        // Safe upsert-first (respects UNIQUE (bus_id, url) media_library_bus_url_key),
        // then prune obsolete rows not in the new playlist — never wipes playlists on failure.
        console.warn('[media] replace_bus_media RPC missing; using upsert-then-prune fallback');
        const desiredKeys = new Set();
        const candidateRows = [];
        for (const busId of uniqueBusIds) {
          for (const item of validItems) {
            const key = `${busId}::${item.url}`;
            if (desiredKeys.has(key)) continue;
            desiredKeys.add(key);
            candidateRows.push({
              name: item.name,
              type: item.type === 'link' ? 'link' : 'file',
              url: item.url,
              bus_id: busId,
            });
          }
        }

        const { data: existingRows, error: exErr } = await supabase
          .from('media_library')
          .select('id, bus_id, url')
          .in('bus_id', uniqueBusIds);
        if (exErr) return res.status(500).json({ error: exErr.message });

        // Upsert avoids 23505 collisions on media_library_bus_url_key
        let upserted = null;
        const { data: upsertData, error: upsertErr } = await supabase
          .from('media_library')
          .upsert(candidateRows, { onConflict: 'bus_id,url' })
          .select('id, name, type, url, bus_id');

        if (!upsertErr && Array.isArray(upsertData)) {
          upserted = upsertData;
        } else if (upsertErr && upsertErr.code === '42P10') {
          // If the table lacks a UNIQUE(bus_id,url) constraint, insert only missing pairs
          const existingKeys = new Set((existingRows || []).map((r) => `${r.bus_id}::${r.url}`));
          const missingRows = candidateRows.filter((r) => !existingKeys.has(`${r.bus_id}::${r.url}`));
          if (missingRows.length > 0) {
            const { data: insData, error: insErr } = await supabase
              .from('media_library')
              .insert(missingRows)
              .select('id, name, type, url, bus_id');
            if (insErr) return res.status(400).json({ error: insErr.message });
            upserted = insData || [];
          } else {
            upserted = [];
          }
        } else if (upsertErr) {
          return res.status(400).json({ error: upsertErr.message });
        }

        // Prune rows that are no longer part of each bus's desired playlist
        const obsoleteIds = (existingRows || [])
          .filter((r) => !desiredKeys.has(`${r.bus_id}::${r.url}`))
          .map((r) => r.id);

        if (obsoleteIds.length > 0) {
          const { error: delErr } = await supabase.from('media_library').delete().in('id', obsoleteIds);
          if (delErr) {
            console.error('[media] failed to prune obsolete media rows:', delErr.message);
          }
        }

        // Return the full active set for the selected buses
        const { data: finalRows } = await supabase
          .from('media_library')
          .select('id, name, type, url, bus_id')
          .in('bus_id', uniqueBusIds);
        insertedRows = finalRows || upserted || [];
      } else {
        return res.status(400).json({ error: rpcError?.message || 'Failed to assign media' });
      }

      const { data: busData, error: busError } = await supabase
        .from('buses')
        .select('id, bus_number')
        .in('id', uniqueBusIds);

      if (busError) {
        console.warn('[media] failed to load buses for socket notify:', busError.message);
      } else {
        emitMediaUpdatesForBuses(io, busData, insertedRows, uniqueBusIds);
      }

      return res.status(200).json({
        inserted: insertedRows?.length || 0,
        items: insertedRows,
        replaced: true,
        message: `Updated playlist for ${uniqueBusIds.length} bus(es) with ${validItems.length} item(s)`,
      });
    } catch (e) {
      console.error('[media] POST /assign failed:', e);
      return res.status(500).json({ error: e.message });
    }
  });

  // Retired Cloudinary upload endpoint (canonical store is Supabase Storage -> media_library)
  router.post('/upload', authenticate, requireRole('admin'), (_req, res) => {
    return res.status(410).json({
      error: 'Legacy Cloudinary upload endpoint is retired. Upload assets to Supabase Storage bucket "media-files" and insert into public.media_library.',
    });
  });

  // Authenticated purge trigger for selected buses
  router.post('/notify-purge', authenticate, requireRole('admin', 'manager'), async (req, res) => {
    try {
      const { busIds } = req.body || {};
      if (!io) return res.status(200).json({ ok: true });
      if (Array.isArray(busIds) && busIds.length) {
        const { data: busData, error } = await supabase
          .from('buses')
          .select('id, bus_number')
          .in('id', busIds);
        if (error) return res.status(500).json({ error: error.message });
        for (const bus of busData || []) {
          io.to(`bus:${bus.id}`).emit('playlist:update', { message: 'purge', busId: bus.id, busNumber: bus.bus_number });
          io.to(`bus:${bus.bus_number}`).emit('playlist:update', { message: 'purge', busId: bus.id, busNumber: bus.bus_number });
        }
      } else {
        io.emit('playlist:update', { message: 'purge' });
      }
      return res.json({ ok: true });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  });

  // Hardened media proxy with strict host/IP SSRF allowlist & Node 18+ Web ReadableStream piping
  router.get('/public/proxy', async (req, res) => {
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
