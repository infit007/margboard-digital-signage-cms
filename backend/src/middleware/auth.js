import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { supabase } from '../lib/supabase.js';
import { getStaticDeviceTokens } from '../lib/env.js';

export function hashDeviceToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export async function verifyUserToken(token) {
  if (!token || typeof token !== 'string') return null;

  // 1) Try Supabase Auth JWT (used by frontend admin/manager portal)
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (!error && data?.user) {
      const { data: roleRows, error: roleErr } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', data.user.id);

      if (roleErr) {
        console.warn('[auth] failed to load user_roles:', roleErr.message);
      }

      const roles = Array.isArray(roleRows) ? roleRows.map((r) => String(r.role)) : [];
      return {
        id: data.user.id,
        email: data.user.email,
        roles,
        role: roles.includes('admin') ? 'admin' : roles[0] || null,
        source: 'supabase',
      };
    }
  } catch (e) {
    console.warn('[auth] Supabase token verification failed:', e?.message || e);
  }

  // 2) Fallback: optional legacy HS256 JWT signed with JWT_SECRET
  if (process.env.JWT_SECRET) {
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      const role = payload?.role ? String(payload.role) : null;
      return {
        id: payload?.sub || payload?.id || null,
        email: payload?.email || null,
        roles: role ? [role] : [],
        role,
        source: 'jwt',
      };
    } catch {
      return null;
    }
  }

  return null;
}

export async function verifyDeviceToken(rawToken) {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token || token.length < 16) return null;

  const candidateHash = hashDeviceToken(token);

  // 1) Check optional static env allowlist (useful for quick fleet bootstrap)
  const staticTokens = getStaticDeviceTokens();
  for (const st of staticTokens) {
    if (safeEqualHex(candidateHash, hashDeviceToken(st))) {
      return { id: 'env-device', device_name: 'env-paired-tv', bus_id: null, source: 'env' };
    }
  }

  // 2) Check DB-hashed pairing tokens stored in public.devices
  try {
    const { data, error } = await supabase
      .from('devices')
      .select('id, device_name, bus_id, status')
      .eq('device_token_hash', candidateHash)
      .maybeSingle();

    if (error) {
      // Gracefully handle migration not yet applied
      if (error.code === '42703') {
        console.warn('[auth] devices.device_token_hash column missing — run Phase 2 migration');
        return null;
      }
      console.warn('[auth] device token lookup failed:', error.message);
      return null;
    }

    if (data) {
      return { ...data, source: 'db' };
    }
  } catch (e) {
    console.warn('[auth] device token verification error:', e?.message || e);
  }

  return null;
}

function extractBearerToken(req) {
  const authHeader = req.headers.authorization || '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
}

function extractDeviceToken(req) {
  const headerToken = req.headers['x-device-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Device ')) return authHeader.slice(7).trim();
  return null;
}

export async function authenticate(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing bearer token' });
  const user = await verifyUserToken(token);
  if (!user) return res.status(401).json({ error: 'Invalid or expired token' });
  req.user = user;
  return next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    if (!roles.length) return next();
    const userRoles = Array.isArray(req.user.roles) ? req.user.roles : [req.user.role].filter(Boolean);
    if (roles.some((r) => userRoles.includes(r))) return next();
    return res.status(403).json({ error: 'Forbidden' });
  };
}

export async function authenticateDevice(req, res, next) {
  const token = extractDeviceToken(req);
  if (!token) return res.status(401).json({ error: 'Missing x-device-token' });
  const device = await verifyDeviceToken(token);
  if (!device) return res.status(401).json({ error: 'Invalid device pairing token' });
  req.device = device;
  return next();
}

export function authenticateDeviceOrRole(...roles) {
  return async (req, res, next) => {
    const devToken = extractDeviceToken(req);
    if (devToken) {
      const device = await verifyDeviceToken(devToken);
      if (device) {
        req.device = device;
        return next();
      }
      return res.status(401).json({ error: 'Invalid device pairing token' });
    }

    const bearer = extractBearerToken(req);
    if (!bearer) {
      return res.status(401).json({ error: 'Authentication required (x-device-token or Bearer JWT)' });
    }
    const user = await verifyUserToken(bearer);
    if (!user) return res.status(401).json({ error: 'Invalid or expired token' });
    const userRoles = Array.isArray(user.roles) ? user.roles : [user.role].filter(Boolean);
    if (roles.length && !roles.some((r) => userRoles.includes(r))) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    req.user = user;
    return next();
  };
}
