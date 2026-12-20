// API service for TV Display App to connect to backend
import { BACKEND_URL } from '../config/backend-simple.js';
import { getToken } from './auth.js';

class TVDisplayAPI {
  constructor() {
    this.baseURL = BACKEND_URL;
  }

  async request(endpoint, options = {}) {
    const url = `${this.baseURL}${endpoint}`;
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.headers || {}),
    };

    const deviceToken = getToken();
    if (options.includeDeviceToken && deviceToken) {
      headers['x-device-token'] = deviceToken;
    }

    const { includeDeviceToken: _ignored, ...fetchOptions } = options;
    const config = {
      method: 'GET',
      cache: 'no-store', // Prevent stale browser cache without mutating SW cache keys with ?_cb=
      mode: 'cors',
      credentials: 'omit',
      ...fetchOptions,
      headers,
    };

    try {
      const response = await fetch(url, config);
      if (!response.ok) {
        const err = new Error(`HTTP ${response.status}: ${response.statusText}`);
        err.status = response.status;
        console.warn(`API request failed for ${endpoint}:`, err.message);
        throw err;
      }
      if (response.status === 204) return null;
      return await response.json();
    } catch (error) {
      console.warn(`API request failed for ${endpoint}:`, error?.message || error);
      throw error;
    }
  }

  async getBuses() {
    return this.request('/api/buses/public');
  }

  async getBusByNumber(busNumber) {
    return this.request(`/api/buses/public/${encodeURIComponent(busNumber)}`);
  }

  async getMidpoints(busNumber) {
    return this.request(`/api/midpoints/public/${encodeURIComponent(busNumber)}`);
  }

  async getMedia() {
    return this.request('/api/media/public');
  }

  async getMediaForBus(busId) {
    return this.request(`/api/media/public/bus/${encodeURIComponent(busId)}`);
  }

  async getMediaForBusNumber(busNumber) {
    return this.request(`/api/media/public/bus-number/${encodeURIComponent(busNumber)}`);
  }

  async getNews() {
    return this.request('/api/news/public');
  }

  async healthCheck() {
    return this.request('/api/health');
  }

  async flipRoute(busNumber, signal) {
    return this.request('/api/buses/flip', {
      method: 'POST',
      includeDeviceToken: true,
      body: JSON.stringify({ busNumber }),
      signal,
    });
  }

  async announceGps({ busId, lat, lng, force = false }) {
    return this.request('/api/announce-gps', {
      method: 'POST',
      includeDeviceToken: true,
      body: JSON.stringify({ busId, lat, lng, force }),
    });
  }

  async sendHeartbeat(busNumber) {
    return this.request('/api/devices/heartbeat', {
      method: 'POST',
      includeDeviceToken: true,
      body: JSON.stringify({ busNumber }),
    });
  }
}

export const tvDisplayAPI = new TVDisplayAPI();
