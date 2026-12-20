import { rateLimit, ipKeyGenerator } from 'express-rate-limit';

function buildHandler(message) {
  return (_req, res, _next, options) => {
    const retryAfter = Math.max(1, Math.ceil((options.windowMs || 60000) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({
      error: 'rate_limit_exceeded',
      message,
      retryAfter,
    });
  };
}

function keyByUserOrIp(req) {
  if (req.user?.id) return `user:${req.user.id}`;
  if (req.device?.id) return `device:${req.device.id}`;
  return `ip:${ipKeyGenerator(req.ip || '0.0.0.0')}`;
}

function keyByIp(req) {
  return `ip:${ipKeyGenerator(req.ip || '0.0.0.0')}`;
}

// Push ads to display: 20 req / 5 min per user
export const mediaAssignLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  handler: buildHandler('Too many playlist pushes. Please wait a moment and try again.'),
});

// Create / push news: 20 req / 5 min per user
export const newsWriteLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  handler: buildHandler('Too many news broadcasts. Please wait before sending more.'),
});

// Add / upload media: 15 req / 10 min per user
export const mediaWriteLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  handler: buildHandler('Too many media uploads in a short period. Please try again shortly.'),
});

// Pair / flip actions: 15 req / 5 min per user/device
export const pairFlipLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  handler: buildHandler('Too many pair or route-flip requests. Please wait a moment.'),
});

// Workspace bootstrap: 5 req / hour per IP
export const bootstrapLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByIp,
  handler: buildHandler('Too many workspace creation attempts from this IP. Try again in an hour.'),
});

// Reads & device heartbeats: 180 req / min keyed by user/device (fallback IP)
export const readHeartbeatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  handler: buildHandler('Rate limit reached for reads/heartbeats. Please slow down requests.'),
});
