// Client side of the login lock-out timer (the server is the real guard; this only remembers the timer so the screen can show it).
const KEY = 'np_device_id';

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
let memoryDeviceId = '';

function makeDeviceId(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A random id this phone/browser keeps for itself. The server uses it to isolate lockouts strictly per device. */
export function getDeviceId(): string {
  try {
    const stored = localStorage.getItem(KEY) || '';
    if (DEVICE_ID_RE.test(stored)) return stored;
    const id = memoryDeviceId && DEVICE_ID_RE.test(memoryDeviceId) ? memoryDeviceId : makeDeviceId();
    localStorage.setItem(KEY, id);
    memoryDeviceId = id;
    return id;
  } catch {
    try {
      const sess = sessionStorage.getItem(KEY) || '';
      if (DEVICE_ID_RE.test(sess)) return sess;
      const id = memoryDeviceId && DEVICE_ID_RE.test(memoryDeviceId) ? memoryDeviceId : makeDeviceId();
      sessionStorage.setItem(KEY, id);
      memoryDeviceId = id;
      return id;
    } catch {
      if (!DEVICE_ID_RE.test(memoryDeviceId)) {
        try { memoryDeviceId = makeDeviceId(); } catch { return ''; }
      }
      return memoryDeviceId;
    }
  }
}

let cachedModelHint = '';
function sanitizeHint(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/[^\x20-\x7E]/g, '').trim().slice(0, 80);
}
if (typeof navigator !== 'undefined') {
  try {
    const uad = (navigator as unknown as {
      userAgentData?: {
        platform?: string;
        getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string; platform?: string; platformVersion?: string }>;
      };
    }).userAgentData;
    if (uad?.platform) cachedModelHint = sanitizeHint(uad.platform);
    uad?.getHighEntropyValues?.(['model', 'platform', 'platformVersion'])
      .then((vals) => {
        const parts = [vals?.model, vals?.platform && vals?.platformVersion ? `${vals.platform} ${vals.platformVersion.split('.')[0]}` : vals?.platform]
          .map((p) => String(p || '').trim())
          .filter(Boolean);
        if (parts.length) cachedModelHint = sanitizeHint(parts.join(' · '));
      })
      .catch(() => { /* ignore */ });
  } catch { /* ignore */ }
}

/** Optional device model & OS hint from browser User-Agent Client Hints (sent as X-Device-Model). */
export function getDeviceModelHint(): string {
  return cachedModelHint;
}

export type LockKind = 'owner' | 'manager' | 'customer';
const lockKey = (k: LockKind) => `np_login_lock_${k}`;

export function setLock(kind: LockKind, seconds: number): void {
  try { localStorage.setItem(lockKey(kind), String(Date.now() + seconds * 1000)); } catch { /* ignore */ }
}
export function clearLock(kind: LockKind): void {
  try { localStorage.removeItem(lockKey(kind)); } catch { /* ignore */ }
}
/** seconds left on this device's timer (0 = free) */
export function lockSecondsLeft(kind: LockKind): number {
  try {
    const end = Number(localStorage.getItem(lockKey(kind)) || 0);
    return end > Date.now() ? Math.ceil((end - Date.now()) / 1000) : 0;
  } catch { return 0; }
}
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0'), ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
