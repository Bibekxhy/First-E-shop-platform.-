// Browser side: tells the server when the website breaks for a visitor. Quiet, limited, and sends no personal data.
let sent = 0;
const seen = new Set<string>();

const BENIGN_CLIENT_ERROR = /ResizeObserver loop|WebSocket closed without opened|failed to connect to websocket|vite.*websocket/i;

export const reportClientError = (message: string, stack?: string) => {
  try {
    const msg = String(message || '');
    if (!msg || BENIGN_CLIENT_ERROR.test(msg)) return;
    if (sent >= 5) return;                       // at most 5 reports per page visit
    const key = msg.slice(0, 120);
    if (seen.has(key)) return;
    seen.add(key); sent++;
    const body = JSON.stringify({ message: msg.slice(0, 300), stack: String(stack || '').slice(0, 1500), page: location.pathname });
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/ops/client-error', new Blob([body], { type: 'application/json' }));
    } else {
      void fetch('/api/ops/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
    }
  } catch { /* reporting must never break the page */ }
};

export const installClientErrorReporting = () => {
  window.addEventListener('error', (e) => {
    if (BENIGN_CLIENT_ERROR.test(e.message || '')) return; // harmless browser/dev notice
    reportClientError(e.message || 'Script error', e.error?.stack);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r: any = e.reason;
    const msg = r?.message || String(r || 'Unhandled promise rejection');
    if (BENIGN_CLIENT_ERROR.test(msg)) return;
    reportClientError(msg, r?.stack);
  });
};
