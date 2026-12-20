import io from 'socket.io-client';
import { BACKEND_URL } from '../config/backend-simple.js';
import { getToken } from './auth.js';

let sharedSocket = null;
let sharedToken = null;

/**
 * Returns the single shared Socket.IO client for this TV tab.
 * Reconnects with updated handshake auth only if the pairing token changed.
 */
export function getSharedSocket() {
  const token = getToken();
  if (sharedSocket && sharedToken !== token) {
    try {
      sharedSocket.auth = token ? { deviceToken: token } : {};
      if (sharedSocket.connected) {
        sharedSocket.disconnect().connect();
      }
      sharedToken = token;
    } catch (e) {
      console.warn('[socket] failed to refresh auth token:', e?.message || e);
    }
    return sharedSocket;
  }

  if (sharedSocket) return sharedSocket;

  sharedToken = token;
  sharedSocket = io(BACKEND_URL, {
    transports: ['websocket', 'polling'],
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 10000,
    auth: token ? { deviceToken: token } : {},
  });

  return sharedSocket;
}

export function disconnectSharedSocket() {
  if (!sharedSocket) return;
  try {
    sharedSocket.disconnect();
  } catch (e) {
    console.warn('[socket] disconnect error:', e?.message || e);
  }
  sharedSocket = null;
  sharedToken = null;
}
