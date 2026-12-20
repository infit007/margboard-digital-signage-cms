import { tvDisplayAPI } from '../services/api.js';
import { getToken } from '../services/auth.js';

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

function getStoredBusNumber() {
  try {
    return (
      localStorage.getItem('tv_bus_number') ||
      localStorage.getItem('busNumber') ||
      localStorage.getItem('bus_number') ||
      ''
    ).trim();
  } catch {
    return '';
  }
}

/**
 * Creates a throttled GPS-to-announcement reporter driven by LocationContext.
 * Does NOT open a duplicate navigator.geolocation.watchPosition watcher.
 */
export function createAutoAnnouncer({ minMeters = 50, minIntervalMs = 5000 } = {}) {
  let lastLat = null;
  let lastLng = null;
  let lastAt = 0;
  let firstPost = true;
  let inFlight = false;

  const isAlwaysForce = () => {
    try {
      if (typeof window !== 'undefined' && window.ANNOUNCE_ALWAYS_FORCE) return true;
      const v = localStorage.getItem('announce_always_force');
      return v === '1' || v === 'true';
    } catch {
      return false;
    }
  };

  async function reportPosition(busNumber, lat, lng) {
    if (!getToken()) return null;
    const busId = String(busNumber || getStoredBusNumber() || '').trim();
    const latNum = Number(lat);
    const lngNum = Number(lng);
    if (!busId || !Number.isFinite(latNum) || !Number.isFinite(lngNum) || inFlight) {
      return null;
    }

    const now = Date.now();
    if (!firstPost && lastLat != null && lastLng != null) {
      const moved = haversineMeters(lastLat, lastLng, latNum, lngNum);
      if (moved < minMeters && now - lastAt < minIntervalMs) {
        return null;
      }
    }

    lastLat = latNum;
    lastLng = lngNum;
    lastAt = now;
    const force = firstPost || isAlwaysForce();
    firstPost = false;

    inFlight = true;
    try {
      return await tvDisplayAPI.announceGps({ busId, lat: latNum, lng: lngNum, force });
    } catch (e) {
      console.warn('[autoAnnounce] announce-gps failed:', e?.message || e);
      return { ok: false, error: 'network' };
    } finally {
      inFlight = false;
    }
  }

  function reset() {
    lastLat = null;
    lastLng = null;
    lastAt = 0;
    firstPost = true;
  }

  return { reportPosition, reset };
}
