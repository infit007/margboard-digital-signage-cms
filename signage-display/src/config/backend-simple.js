// Backend URL configuration for TV Display App.
// Reads build-time process.env.CMS_BASE_URL injected by Webpack DefinePlugin.

const resolveBackendUrl = () => {
  const envUrl =
    typeof process !== 'undefined' && process.env && process.env.CMS_BASE_URL
      ? String(process.env.CMS_BASE_URL).trim().replace(/\/+$/, '')
      : '';

  if (envUrl) return envUrl;

  if (
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ) {
    return 'http://localhost:4000';
  }

  console.warn('[config] CMS_BASE_URL is not set; falling back to same origin');
  return typeof window !== 'undefined' ? window.location.origin : '';
};

export const BACKEND_URL = resolveBackendUrl();

export default {
  BACKEND_URL,
};
