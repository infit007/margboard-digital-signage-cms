const TOKEN_KEY = 'tv_device_token';
const LEGACY_TOKEN_KEY = 'tv_token';
const DEVICE_ID_KEY = 'tv_device_id';
const REGISTERED_KEY = 'tv_registered';

export const saveDeviceToken = (token) => {
  const clean = typeof token === 'string' ? token.trim() : '';
  if (clean) {
    localStorage.setItem(TOKEN_KEY, clean);
    localStorage.setItem(LEGACY_TOKEN_KEY, clean);
  } else {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(LEGACY_TOKEN_KEY);
  }
};

export const saveRegistration = (token, deviceId) => {
  saveDeviceToken(token);
  if (deviceId) localStorage.setItem(DEVICE_ID_KEY, deviceId);
  localStorage.setItem(REGISTERED_KEY, '1');
};

export const isRegistered = () => localStorage.getItem(REGISTERED_KEY) === '1';

export const getToken = () =>
  localStorage.getItem(TOKEN_KEY) || localStorage.getItem(LEGACY_TOKEN_KEY) || '';

export const getDeviceId = () => localStorage.getItem(DEVICE_ID_KEY);

export const logout = () => {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(LEGACY_TOKEN_KEY);
  localStorage.removeItem(REGISTERED_KEY);
};
