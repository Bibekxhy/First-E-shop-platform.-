import crypto from 'node:crypto';
import net from 'node:net';

/** Pure helpers: what makes a device "the same device", and how to describe it in plain words. */
export interface DeviceInfo {
  ip: string;
  userAgent: string;
  deviceId: string;
  modelHint?: string;
  location?: string;
}

export const deviceKeyOf = (i: DeviceInfo): string =>
  /^[A-Za-z0-9_-]{16,64}$/.test(i.deviceId) ? 'd:' + i.deviceId : 'x:' + crypto.createHash('sha1').update(i.ip + '|' + i.userAgent).digest('hex').slice(0, 16);

function formatBrandModel(rawModel: string): string {
  const m = rawModel.replace(/\bBuild\/.*$/i, '').replace(/\bwv\b/i, '').trim();
  if (!m || /^K$/i.test(m) || /^(Mobile|Tablet|Linux|Android|U)$/i.test(m)) return '';
  if (/^SM-[A-Z0-9]+/i.test(m)) return `Samsung Galaxy (${m.toUpperCase()})`;
  if (/^SAMSUNG\s+/i.test(m)) return m.replace(/^SAMSUNG\s+/i, 'Samsung ');
  if (/^Pixel\b/i.test(m)) return `Google ${m}`;
  if (/^(Redmi|POCO)\b/i.test(m)) return `Xiaomi ${m}`;
  if (/^Mi\s+/i.test(m)) return `Xiaomi ${m}`;
  if (/^CPH\d+/i.test(m)) return `Oppo (${m.toUpperCase()})`;
  if (/^RMX\d+/i.test(m)) return `Realme (${m.toUpperCase()})`;
  if (/^(NE2\d+|LE2\d+|IN2\d+|CPH24\d+|OnePlus)/i.test(m)) return /^OnePlus/i.test(m) ? m : `OnePlus (${m.toUpperCase()})`;
  if (/^(V2\d{3}|vivo)/i.test(m)) return /^vivo/i.test(m) ? `Vivo ${m.slice(4).trim()}`.trim() : `Vivo (${m.toUpperCase()})`;
  if (/^moto\b/i.test(m)) return `Motorola ${m}`;
  return m;
}

/** Rich device model, OS version, and browser description from User-Agent + optional Client Hint header. */
export function describeDevice(ua: string, modelHint?: string): string {
  const u = String(ua || '');
  const hint = String(modelHint || '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, 80);

  // Extract Android model from User-Agent if available
  let hwModel = '';
  const androidMatch = u.match(/Android\s+([0-9.]+)(?:;\s*([^;)]+))?/i);
  if (androidMatch?.[2]) {
    hwModel = formatBrandModel(androidMatch[2]);
  }
  if (!hwModel && hint) {
    const hintFirst = hint.split('·')[0].trim();
    if (hintFirst && !/^(Windows|macOS|Linux|Android|iOS)$/i.test(hintFirst)) {
      hwModel = formatBrandModel(hintFirst);
    }
  }

  let os = 'Unknown device';
  if (/Android/i.test(u)) {
    const ver = androidMatch?.[1] ? `Android ${androidMatch[1]}` : 'Android';
    os = hwModel ? `${hwModel} (${ver})` : `Android phone (${ver})`;
  } else if (/iPhone/i.test(u)) {
    const iosVer = u.match(/CPU iPhone OS ([0-9_]+)/i)?.[1]?.replace(/_/g, '.');
    os = iosVer ? `iPhone (iOS ${iosVer})` : 'iPhone';
  } else if (/iPad/i.test(u)) {
    const ipadVer = u.match(/CPU OS ([0-9_]+)/i)?.[1]?.replace(/_/g, '.');
    os = ipadVer ? `iPad (iPadOS ${ipadVer})` : 'iPad';
  } else if (/Windows/i.test(u)) {
    os = /Windows NT 10\.0/i.test(u) ? 'Windows PC (Windows 10/11)' : 'Windows computer';
  } else if (/Mac OS X|Macintosh/i.test(u)) {
    const macVer = u.match(/Mac OS X ([0-9_]+)/i)?.[1]?.replace(/_/g, '.');
    os = macVer ? `Mac (macOS ${macVer})` : 'Mac';
  } else if (/Linux|X11/i.test(u)) {
    os = hwModel ? `${hwModel} (Linux)` : 'Linux computer';
  } else if (hwModel) {
    os = hwModel;
  }

  const br = /EdgA?\//i.test(u) ? 'Edge'
    : /OPR\/|Opera/i.test(u) ? 'Opera'
    : /SamsungBrowser/i.test(u) ? 'Samsung Internet'
    : /UCBrowser/i.test(u) ? 'UC Browser'
    : /FBAN|FBAV/i.test(u) ? 'Facebook In-App Browser'
    : /Instagram/i.test(u) ? 'Instagram In-App Browser'
    : /Firefox|FxiOS/i.test(u) ? 'Firefox'
    : /Chrome|CriOS/i.test(u) ? 'Chrome'
    : /Safari/i.test(u) ? 'Safari'
    : 'unknown browser';

  return `${os}, ${br}`;
}

const geoCache = new Map<string, { label: string; exp: number }>();
const GEO_TTL_MS = 6 * 60 * 60 * 1000;

function normalizeIp(raw: string): string {
  const s = String(raw || '').split(',')[0].trim();
  return s.replace(/^::ffff:/i, '');
}

function isPrivateOrLocalIp(ip: string): boolean {
  if (!ip || ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (/^(10\.|127\.|192\.168\.|169\.254\.)/.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (/^(fc00:|fd00:|fe80:)/i.test(ip)) return true;
  return false;
}

function headerStr(headers: Record<string, unknown> | undefined, key: string): string {
  if (!headers) return '';
  const v = headers[key] ?? headers[key.toLowerCase()];
  if (Array.isArray(v)) return String(v[0] || '').trim();
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * Resolves an IP address (and optional reverse-proxy geo headers) into a human-readable
 * city/region/country + ISP string. Safe, validated with net.isIP, cached, and time-bounded (~1.8s).
 */
export async function resolveIpLocation(ip: string, headers?: Record<string, unknown>): Promise<string> {
  const proxyCity = headerStr(headers, 'x-appengine-city') || headerStr(headers, 'cf-ipcity') || headerStr(headers, 'x-vercel-ip-city');
  const proxyRegion = headerStr(headers, 'x-appengine-region') || headerStr(headers, 'x-vercel-ip-country-region');
  const proxyCountry = headerStr(headers, 'x-appengine-country') || headerStr(headers, 'cf-ipcountry') || headerStr(headers, 'x-vercel-ip-country');
  const proxyFallback = [proxyCity, proxyRegion, proxyCountry].filter((x) => x && x !== 'ZZ' && x !== '?').join(', ');

  const cleanIp = normalizeIp(ip);
  if (!cleanIp || net.isIP(cleanIp) === 0) {
    return proxyFallback || 'Unknown location';
  }
  if (isPrivateOrLocalIp(cleanIp)) {
    return proxyFallback ? `${proxyFallback} (Local network)` : 'Local network';
  }

  const now = Date.now();
  const hit = geoCache.get(cleanIp);
  if (hit && hit.exp > now) return hit.label;

  const remember = (label: string): string => {
    if (geoCache.size > 500) {
      const firstKey = geoCache.keys().next().value;
      if (firstKey) geoCache.delete(firstKey);
    }
    geoCache.set(cleanIp, { label, exp: now + GEO_TTL_MS });
    return label;
  };

  // 1. Primary HTTPS GeoIP lookup (ipwho.is)
  try {
    const r = await fetch(`https://ipwho.is/${encodeURIComponent(cleanIp)}`, {
      signal: AbortSignal.timeout(1800),
      headers: { Accept: 'application/json' }
    });
    if (r.ok) {
      const j = (await r.json()) as {
        success?: boolean;
        city?: string;
        region?: string;
        country?: string;
        connection?: { isp?: string; org?: string };
      };
      if (j && j.success !== false) {
        const place = [j.city, j.region, j.country].map((s) => String(s || '').trim()).filter(Boolean);
        const uniquePlace = place.filter((v, idx) => place.indexOf(v) === idx).join(', ');
        const isp = String(j.connection?.isp || j.connection?.org || '').trim();
        if (uniquePlace) {
          return remember(isp ? `${uniquePlace} (${isp})` : uniquePlace);
        }
      }
    }
  } catch { /* try fallback */ }

  // 2. Fallback lookup (ip-api.com)
  try {
    const r = await fetch(`http://ip-api.com/json/${encodeURIComponent(cleanIp)}?fields=status,country,regionName,city,isp`, {
      signal: AbortSignal.timeout(1500),
      headers: { Accept: 'application/json' }
    });
    if (r.ok) {
      const j = (await r.json()) as {
        status?: string;
        city?: string;
        regionName?: string;
        country?: string;
        isp?: string;
      };
      if (j && j.status === 'success') {
        const place = [j.city, j.regionName, j.country].map((s) => String(s || '').trim()).filter(Boolean);
        const uniquePlace = place.filter((v, idx) => place.indexOf(v) === idx).join(', ');
        const isp = String(j.isp || '').trim();
        if (uniquePlace) {
          return remember(isp ? `${uniquePlace} (${isp})` : uniquePlace);
        }
      }
    }
  } catch { /* ignore */ }

  return proxyFallback || 'Location unavailable';
}

