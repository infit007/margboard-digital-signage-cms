export const IST_TIMEZONE = 'Asia/Kolkata';

export function formatIST(value, options = {}) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    timeZone: IST_TIMEZONE,
    hour12: false,
    ...options,
  });
}

/**
 * Validates schedule start_time / end_time ISO timestamps.
 * Rejects unparseable dates and enforces start < end (or allows midnight-crossing
 * windows within 24h when isOvernight=true).
 */
export function validateScheduleWindow(startTime, endTime, isOvernight = false) {
  const start = new Date(startTime);
  const end = new Date(endTime);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { ok: false, error: 'start_time and end_time must be valid ISO timestamps' };
  }
  const diffMs = end.getTime() - start.getTime();
  if (diffMs <= 0) {
    if (!isOvernight) {
      return { ok: false, error: 'end_time must be after start_time (or set is_overnight=true)' };
    }
    return { ok: false, error: 'For overnight schedules, provide the next-day UTC end_time timestamp so end_time > start_time' };
  }
  // Guard against absurd multi-year ranges from typos
  const maxMs = 365 * 24 * 60 * 60 * 1000;
  if (diffMs > maxMs) {
    return { ok: false, error: 'Schedule window cannot exceed 365 days' };
  }
  return {
    ok: true,
    start_time: start.toISOString(),
    end_time: end.toISOString(),
    is_overnight: Boolean(isOvernight),
  };
}

export function pickAllowed(obj, allowedKeys) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined) {
      out[key] = obj[key];
    }
  }
  return out;
}
