import 'dotenv/config';

export function validateEnv() {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  try {
    if (!SUPABASE_URL) throw new Error('SUPABASE_URL is missing');
    new URL(SUPABASE_URL);
    if (!/^https?:\/\//i.test(SUPABASE_URL)) {
      throw new Error('SUPABASE_URL must start with http(s)://');
    }
    if (!SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error('SUPABASE_SERVICE_ROLE_KEY is missing');
    }
  } catch (e) {
    console.error(
      '\nEnvironment configuration error:\n',
      e.message,
      '\n\nExpected in backend/.env:\nSUPABASE_URL=https://<your-project-ref>.supabase.co\nSUPABASE_SERVICE_ROLE_KEY=****************\n'
    );
    process.exit(1);
  }
}

export function getAllowedOrigins() {
  const raw = process.env.ALLOWED_ORIGINS || '';
  const fromEnv = raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (fromEnv.length > 0) return fromEnv;

  // Safe development defaults when ALLOWED_ORIGINS is not explicitly configured
  return ['http://localhost:8081', 'http://localhost:8082', 'http://localhost:5173', 'http://127.0.0.1:8081', 'http://127.0.0.1:8082'];
}

export function getProxyAllowedHosts() {
  const hosts = new Set();
  if (process.env.SUPABASE_URL) {
    try {
      hosts.add(new URL(process.env.SUPABASE_URL).hostname.toLowerCase());
    } catch {
      // ignore invalid URL; handled by validateEnv
    }
  }
  const extra = (process.env.MEDIA_PROXY_ALLOWED_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const h of extra) hosts.add(h);
  return hosts;
}

export function getStaticDeviceTokens() {
  return (process.env.DEVICE_PAIRING_TOKENS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

validateEnv();
