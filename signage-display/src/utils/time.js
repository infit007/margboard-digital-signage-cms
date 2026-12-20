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

export function formatClockIST(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '--:--';
  return date.toLocaleTimeString('en-IN', {
    timeZone: IST_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatClockISTWithSeconds(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  return date.toLocaleTimeString('en-IN', {
    timeZone: IST_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/**
 * Resolves explicit URL override (?theme=day or ?theme=night) for QA previewing.
 */
export function getThemeOverride() {
  if (typeof window === 'undefined') return null;
  try {
    const param = new URLSearchParams(window.location.search).get('theme');
    const normalized = String(param || '').trim().toLowerCase();
    if (normalized === 'day' || normalized === 'night') return normalized;
  } catch {}
  return null;
}

/**
 * Automatic system-time day/night display theme:
 * 06:00–17:59 local time → 'day' (Swiss SBB daylight paper)
 * 18:00–05:59 local time → 'night' (true black cabin-safe mode)
 */
export function getDisplayTheme(date = new Date()) {
  const override = getThemeOverride();
  if (override) return override;
  const hour = date.getHours();
  return hour >= 6 && hour < 18 ? 'day' : 'night';
}

/**
 * Compact tabular distance formatter for next-stop readout.
 */
export function formatDistanceCompact(meters) {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) return '';
  if (meters < 1000) return `${Math.max(0, Math.round(meters))} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}
