import './lib/env.js';
import express from 'express';
import http from 'http';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { getAllowedOrigins } from './lib/env.js';
import { supabase } from './lib/supabase.js';
import { authenticate, requireRole, verifyDeviceToken, verifyUserToken } from './middleware/auth.js';
import { readHeartbeatLimiter } from './middleware/rateLimit.js';
import createBusesRoutes from './routes/buses.js';
import createDevicesRoutes from './routes/devices.js';
import createMediaRoutes from './routes/media.js';
import createOrgsRoutes from './routes/orgs.js';
import schedulesRoutes from './routes/schedules.js';
import createNewsRoutes, { emitTargetedNews } from './routes/news.js';
import createAnnounceRoutes, { detectAndAnnounceLandmark } from './routes/announce.js';

const allowedOrigins = getAllowedOrigins();
const corsOriginChecker = (origin, callback) => {
  if (!origin) return callback(null, true);
  const normalized = String(origin).replace(/\/+$/, '');
  if (allowedOrigins.includes(normalized)) return callback(null, true);
  return callback(new Error(`Origin not allowed by CORS: ${origin}`));
};

const app = express();
app.set('trust proxy', 1);

const server = http.createServer(app);
const io = new SocketIOServer(server, {
  maxHttpBufferSize: 1e5, // 100 KB cap per socket packet
  cors: {
    origin: corsOriginChecker,
    credentials: true,
  },
});

app.use(
  cors({
    origin: corsOriginChecker,
    credentials: true,
  })
);
app.use(express.json({ limit: '100kb' }));

// Health
app.get('/api/health', readHeartbeatLimiter, (_req, res) => {
  res.json({ ok: true, service: 'margboard-backend', ts: new Date().toISOString() });
});

// Admin-only debug endpoint
app.get('/api/debug/clients', authenticate, requireRole('admin'), (_req, res) => {
  const clients = [];
  io.sockets.sockets.forEach((socket) => {
    clients.push({
      id: socket.id,
      authType: socket.data?.authType || 'anon',
      orgId: socket.data?.orgId || null,
      rooms: Array.from(socket.rooms),
      connected: socket.connected,
    });
  });
  res.json({
    totalClients: clients.length,
    clients,
    rooms: Array.from(io.sockets.adapter.rooms.keys()),
  });
});

// API routes
app.use('/api/orgs', createOrgsRoutes);
app.use('/api/buses', createBusesRoutes(io));
app.use('/api/devices', createDevicesRoutes(io));
app.use('/api/media', createMediaRoutes(io));
app.use('/api/schedules', schedulesRoutes);
app.use('/api/news', createNewsRoutes(io));
app.use('/api', createAnnounceRoutes(io, supabase));

// Realtime: broadcast active news inserts/updates from Supabase to tenant-scoped rooms
try {
  supabase
    .channel('realtime:news_feeds')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'news_feeds' }, (payload) => {
      try {
        if (payload?.eventType === 'DELETE') return;
        const row = payload?.new;
        if (!row || row.is_active === false) return;
        emitTargetedNews(io, {
          orgId: row.org_id || null,
          title: row.title || '',
          content: row.content || '',
          targets: {
            depots: row.target_depots || [],
            deviceIds: row.target_device_ids || [],
          },
        });
      } catch (e) {
        console.error('Failed to emit realtime news', e);
      }
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        console.log('Subscribed to realtime news_feeds');
      }
    });
} catch (e) {
  console.error('Realtime subscription setup failed for news_feeds', e);
}

// Socket.IO auth context
io.use(async (socket, next) => {
  try {
    const auth = socket.handshake?.auth || {};
    const bearer =
      auth.token ||
      (socket.handshake?.headers?.authorization?.startsWith('Bearer ')
        ? socket.handshake.headers.authorization.slice(7).trim()
        : null);
    const deviceToken = auth.deviceToken || socket.handshake?.headers?.['x-device-token'] || null;

    socket.data.authType = 'anon';
    socket.data.user = null;
    socket.data.device = null;
    socket.data.orgId = null;

    if (bearer) {
      const user = await verifyUserToken(bearer);
      if (user) {
        socket.data.authType = 'user';
        socket.data.user = user;
        socket.data.orgId = user.orgId || null;
        return next();
      }
    }

    if (deviceToken) {
      const device = await verifyDeviceToken(String(deviceToken));
      if (device) {
        socket.data.authType = 'device';
        socket.data.device = device;
        socket.data.orgId = device.orgId || null;
        return next();
      }
      // Explicitly notify revoked/invalid device tokens on handshake
      const err = new Error('device_token_revoked');
      err.data = { code: 'DEVICE_REVOKED' };
      return next(err);
    }

    return next();
  } catch (e) {
    console.warn('[socket] auth middleware warning:', e?.message || e);
    return next();
  }
});

// Tenant-isolated UUID room subscription
function joinValidRooms(socket, payload = {}) {
  const busNumber = typeof payload.busNumber === 'string' ? payload.busNumber.trim() : '';
  const busId = typeof payload.busId === 'string' ? payload.busId.trim() : '';
  const depot = typeof payload.depot === 'string' ? payload.depot.trim() : '';
  // Never trust an untrusted orgId from an authenticated client; fall back to payload only for anon bootstrap
  const orgId = socket.data?.orgId || (typeof payload.orgId === 'string' ? payload.orgId.trim() : '');

  if (orgId) {
    socket.join(`org:${orgId}`);
    if (busId) socket.join(`org:${orgId}:bus:${busId}`);
    if (depot) socket.join(`org:${orgId}:depot:${depot}`);
  }
  if (busId) socket.join(`bus:${busId}`);
  if (busNumber && !orgId) socket.join(`bus:${busNumber}`);
  if (depot && !orgId) socket.join(`depot:${depot}`);
}

// Per-socket throttle tracking with cleanup on disconnect
const socketGpsLastAt = new Map();
const socketNewsTimestamps = new Map();

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id, `(${socket.data.authType})`);

  // Auto-join org room on authenticated connect
  if (socket.data?.orgId) {
    socket.join(`org:${socket.data.orgId}`);
  }
  if (socket.data?.authType === 'device' && socket.data?.device?.bus_id && socket.data?.orgId) {
    socket.join(`org:${socket.data.orgId}:bus:${socket.data.device.bus_id}`);
  }

  // GPS position updates (1/sec per-socket throttle)
  socket.on('gps:update', async (payload = {}) => {
    try {
      const userRoles = socket.data.user?.roles || [];
      const allowed =
        socket.data.authType === 'device' ||
        userRoles.includes('admin') ||
        userRoles.includes('operator');
      if (!allowed) {
        console.warn('[socket] rejected unauthorized gps:update from', socket.id);
        return;
      }

      const nowMs = Date.now();
      const prevMs = socketGpsLastAt.get(socket.id) || 0;
      if (nowMs - prevMs < 1000) {
        return; // 1 req/sec throttle
      }
      socketGpsLastAt.set(socket.id, nowMs);

      const deviceId = typeof payload.deviceId === 'string' ? payload.deviceId.trim() : '';
      const busUuid = typeof payload.busId === 'string' ? payload.busId.trim() : null;
      const latNum = Number(payload.lat);
      const lngNum = Number(payload.lng);
      const orgId = socket.data?.orgId || null;

      if (!deviceId || !Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
        return;
      }

      const nowIso = new Date().toISOString();
      const updates = {
        gps_latitude: latNum,
        gps_longitude: lngNum,
        last_location_update: nowIso,
        updated_at: nowIso,
      };

      let updateQuery = supabase.from('buses').update(updates).eq('bus_number', deviceId);
      if (orgId) updateQuery = updateQuery.eq('org_id', orgId);
      const { data: updatedBus, error } = await updateQuery.select('id, org_id, bus_number').maybeSingle();

      if (error) {
        console.error('Failed to persist GPS update:', error.message);
        return;
      }

      const targetOrg = orgId || updatedBus?.org_id || null;
      const targetBusUuid = busUuid || updatedBus?.id || null;
      const posPayload = {
        orgId: targetOrg,
        busId: targetBusUuid,
        deviceId,
        lat: latNum,
        lng: lngNum,
        ts: nowIso,
      };

      if (targetOrg && targetBusUuid) {
        io.to(`org:${targetOrg}:bus:${targetBusUuid}`).emit('gps:position', posPayload);
      } else {
        io.to(`bus:${deviceId}`).emit('gps:position', posPayload);
      }

      try {
        await detectAndAnnounceLandmark(
          io,
          { busId: deviceId, busUuid: targetBusUuid, orgId: targetOrg, lat: latNum, lng: lngNum },
          supabase
        );
      } catch (e) {
        console.error('detectAndAnnounceLandmark failed', e);
      }
    } catch (err) {
      console.error('gps:update handler failed', err);
    }
  });

  // News broadcasting (10/min per-socket throttle, org-scoped)
  socket.on('news:push', (payload = {}) => {
    const userRoles = socket.data.user?.roles || [];
    const allowed =
      socket.data.authType === 'user' &&
      (userRoles.includes('admin') || userRoles.includes('manager'));
    if (!allowed) {
      console.warn('[socket] rejected unauthorized news:push from', socket.id);
      return;
    }

    const nowMs = Date.now();
    const history = (socketNewsTimestamps.get(socket.id) || []).filter((t) => nowMs - t < 60_000);
    if (history.length >= 10) {
      socket.emit('error:rate_limit', { event: 'news:push', message: 'Max 10 news pushes per minute.' });
      return;
    }
    history.push(nowMs);
    socketNewsTimestamps.set(socket.id, history);

    emitTargetedNews(io, { ...payload, orgId: socket.data?.orgId || null });
  });

  socket.on('tv:register', (payload) => joinValidRooms(socket, payload));
  socket.on('subscribe', (payload) => joinValidRooms(socket, payload));
  socket.on('join', (payload) => joinValidRooms(socket, payload));

  socket.on('disconnect', (reason) => {
    socketGpsLastAt.delete(socket.id);
    socketNewsTimestamps.delete(socket.id);
    console.log('Client disconnected:', socket.id, reason);
  });
});

// Express CORS/error handler
app.use((err, _req, res, _next) => {
  if (err?.message?.startsWith('Origin not allowed by CORS')) {
    return res.status(403).json({ error: err.message });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'payload_too_large', message: 'Request body exceeds 100 KB limit.' });
  }
  console.error('[server] unhandled error:', err);
  return res.status(500).json({ error: 'Internal server error' });
});

const port = Number(process.env.PORT || 4000);
server.listen(port, () => {
  console.log(`MargBoard backend listening on http://localhost:${port}`);
  console.log('Allowed CORS origins:', allowedOrigins.join(', '));
});
