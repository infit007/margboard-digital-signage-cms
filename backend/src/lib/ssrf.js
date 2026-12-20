import dns from 'node:dns/promises';
import net from 'node:net';
import { getProxyAllowedHosts } from './env.js';

function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return true;
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIPv6(ip) {
  const normalized = ip.toLowerCase().split('%')[0];
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
  if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) return true; // link-local fe80::/10
  if (normalized.startsWith('ff')) return true; // multicast
  // IPv4-mapped IPv6 ::ffff:a.b.c.d
  const v4Match = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Match) return isPrivateIPv4(v4Match[1]);
  return false;
}

export function isPrivateIp(address) {
  const version = net.isIP(address);
  if (version === 4) return isPrivateIPv4(address);
  if (version === 6) return isPrivateIPv6(address);
  return true;
}

function hostMatchesAllowlist(hostname, allowedHosts) {
  const host = hostname.toLowerCase();
  for (const allowed of allowedHosts) {
    if (host === allowed) return true;
    if (allowed.startsWith('*.') && host.endsWith(allowed.slice(1)) && host !== allowed.slice(2)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that a remote proxy URL is safe to fetch:
 * - Only http/https
 * - Hostname must be in allowlist (Supabase host + MEDIA_PROXY_ALLOWED_HOSTS)
 * - DNS records must resolve strictly to public (non-private/loopback/metadata) IPs
 */
export async function validateProxyUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { ok: false, status: 400, error: 'url is required' };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, status: 400, error: 'Invalid URL' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, status: 400, error: 'Only http and https URLs are allowed' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, status: 400, error: 'URL credentials are not allowed' };
  }

  const allowedHosts = getProxyAllowedHosts();
  if (!hostMatchesAllowlist(parsed.hostname, allowedHosts)) {
    return { ok: false, status: 403, error: 'Host is not in the media proxy allowlist' };
  }

  if (net.isIP(parsed.hostname)) {
    if (isPrivateIp(parsed.hostname)) {
      return { ok: false, status: 403, error: 'Private or loopback IP addresses are blocked' };
    }
    return { ok: true, url: parsed };
  }

  let records;
  try {
    records = await dns.lookup(parsed.hostname, { all: true });
  } catch {
    return { ok: false, status: 502, error: 'Failed to resolve media host' };
  }

  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, status: 502, error: 'No DNS records found for media host' };
  }

  for (const record of records) {
    if (isPrivateIp(record.address)) {
      return { ok: false, status: 403, error: 'Resolved IP address is blocked' };
    }
  }

  return { ok: true, url: parsed };
}
