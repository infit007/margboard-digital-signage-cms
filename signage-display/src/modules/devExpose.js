// Dev-only debug helpers. Disabled in production builds.
import { BACKEND_URL } from '../config/backend-simple.js';
import { getSharedSocket } from '../services/socket.js';
import { tvDisplayAPI } from '../services/api.js';

const isDev =
  typeof process === 'undefined' ||
  !process.env ||
  process.env.NODE_ENV !== 'production';

if (isDev && typeof window !== 'undefined') {
  window.BACKEND_URL = BACKEND_URL;
  window.testGPS = (payload = {}) => {
    const socket = getSharedSocket();
    socket.emit('gps:update', payload);
    return true;
  };
  window.testAnnounce = ({ busId, lat, lng }) =>
    tvDisplayAPI.announceGps({ busId, lat, lng });
  window.flipRoute = (busNumber) => tvDisplayAPI.flipRoute(busNumber);
}
