import './lib/env.js';
import express from 'express';
import http from 'http';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { getAllowedOrigins } from './lib/env.js';
import { supabase } from './lib/supabase.js';
import { authenticate, requireRole, verifyDeviceToken, verifyUserToken } from './middleware/auth.js';
import createBusesRoutes from './routes/buses.js';
import devicesRoutes from './routes/devices.js';
import mediaRoutes from './routes/media.js';
import schedulesRoutes from './routes/schedules.js';
import createNewsRoutes, { emitTargetedNews } from './routes/news.js';
import createAnnounceRoutes, { detectAndAnnounceLandmark } from './routes/announce.js';

const allowedOrigins = getAllowedOrigins();
const corsOriginChecker = (origin, callback) => {
  // Allow non-browser clients (curl/health checks/native WebViews without Origin header)
  if (!origin) return callback(null, true);
  const normalized = String(origin).replace(/\/+$/, '');
  if (allowedOrigins.includes(normalized)) return callback(null, true);
  return callback(new Error(`Origin not allowed by CORS: ${origin}`));
};

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, {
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
app.use(express.json({ limit: '1mb' }));

// Health
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'transport-display-pro-backend', ts: new Date().toISOString() });
});

// Admin-only debug endpoint to check connected clients
app.get('/api/debug/clients', authenticate, requireRole('admin'), (_req, res) => {
  const clients = [];
  io.sockets.sockets.forEach((socket) => {
    clients.push({
      id: socket.id,
      authType: socket.data?.authType || 'anon',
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
app.use('/api/buses', createBusesRoutes(io));
app.use('/api/devices', devicesRoutes);
app.use('/api/media', mediaRoutes(io));
app.use('/api/schedules', schedulesRoutes);
app.use('/api/news', createNewsRoutes(io));
app.use('/api', createAnnounceRoutes(io, supabase));

// Realtime: broadcast active news inserts/updates from Supabase to targeted rooms
try {
  supabase
    .channel('realtime:news_feeds')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'news_feeds' }, (payload) => {
      try {
        if (payload?.eventType === 'DELETE') return;
        const row = payload?.new;
        if (!row || row.is_active === false) return;
        emitTargetedNews(io, {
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

// Socket.IO auth context (allows read-only TV bootstrap; mutations require verified user or device token)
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

    if (bearer) {
      const user = await verifyUserToken(bearer);
      if (user) {
        socket.data.authType = 'user';
        socket.data.user = user;
        return next();
      }
    }

    if (deviceToken) {
      const device = await verifyDeviceToken(String(deviceToken));
      if (device) {
        socket.data.authType = 'device';
        socket.data.device = device;
        return next();
      }
    }

    return next();
  } catch (e) {
    console.warn('[socket] auth middleware warning:', e?.message || e);
    return next();
  }
});

function joinValidRooms(socket, payload = {}) {
  const busNumber = typeof payload.busNumber === 'string' ? payload.busNumber.trim() : '';
  const busId = typeof payload.busId === 'string' ? payload.busId.trim() : '';
  const depot = typeof payload.depot === 'string' ? payload.depot.trim() : '';
  if (busNumber) socket.join(`bus:${busNumber}`);
  if (busId) socket.join(`bus:${busId}`);
  if (depot) socket.join(`depot:${depot}`);
}

// Socket.io channels
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id, `(${socket.data.authType})`);

  // GPS position updates (paired TV device or admin/operator only)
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

      const deviceId = typeof payload.deviceId === 'string' ? payload.deviceId.trim() : '';
      const latNum = Number(payload.lat);
      const lngNum = Number(payload.lng);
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

      const { error } = await supabase
        .from('buses')
        .update(updates)
        .eq('bus_number', deviceId);

      if (error) {
        console.error('Failed to persist GPS update:', error.message);
        return;
      }

      // Emit strictly to the targeted bus room — never globally
      io.to(`bus:${deviceId}`).emit('gps:position', {
        deviceId,
        lat: latNum,
        lng: lngNum,
        ts: nowIso,
      });

      try {
        await detectAndAnnounceLandmark(io, { busId: deviceId, lat: latNum, lng: lngNum }, supabase);
      } catch (e) {
        console.error('detectAndAnnounceLandmark failed', e);
      }
    } catch (err) {
      console.error('gps:update handler failed', err);
    }
  });

  // News broadcasting (authenticated admin or manager only)
  socket.on('news:push', (payload = {}) => {
    const userRoles = socket.data.user?.roles || [];
    const allowed =
      socket.data.authType === 'user' &&
      (userRoles.includes('admin') || userRoles.includes('manager'));
    if (!allowed) {
      console.warn('[socket] rejected unauthorized news:push from', socket.id);
      return;
    }
    emitTargetedNews(io, payload);
  });

  // TV Display registration / room subscription (strictly validated)
  socket.on('tv:register', (payload) => joinValidRooms(socket, payload));
  socket.on('subscribe', (payload) => joinValidRooms(socket, payload));
  socket.on('join', (payload) => joinValidRooms(socket, payload));

  socket.on('disconnect', (reason) => {
    console.log('Client disconnected:', socket.id, reason);
  });
});

// Express CORS/error handler
app.use((err, _req, res, _next) => {
  if (err?.message?.startsWith('Origin not allowed by CORS')) {
    return res.status(403).json({ error: err.message });
  }
  console.error('[server] unhandled error:', err);
  return res.status(500).json({ error: 'Internal server error' });
});

const port = Number(process.env.PORT || 4000);
server.listen(port, () => {
  console.log(`Backend listening on http://localhost:${port}`);
  console.log('Allowed CORS origins:', allowedOrigins.join(', '));
});
