// Owner's go-live panel for online payments (shown in the Operations Center). Never shows a key.
// Removable: see PAYMENTS.md.
import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, RefreshCw } from 'lucide-react';

const headers = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try { const t = sessionStorage.getItem('np_session_token'); if (t) h.Authorization = `Bearer ${t}`; } catch { /* storage blocked */ }
  return h;
};

export const PaymentsStatusCard: React.FC = () => {
  const [st, setSt] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    try { const r = await fetch('/api/pay/status', { headers: headers(), credentials: 'include', cache: 'no-store' }); const j = await r.json().catch(() => null); setSt(r.ok && j?.ok ? j : null); } catch { setSt(null); }
    setBusy(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!st) return null;
  if (st.mode === 'off' && !st.pending && !st.needsCheck) return null; // payments are off: the shop shows nothing about them
  const tag = st.mode === 'live' ? (st.sandbox ? ['SANDBOX', 'bg-amber-500'] : ['LIVE', 'bg-emerald-600']) : st.mode === 'mock' ? ['TEST PAGE', 'bg-sky-600'] : ['OFF', 'bg-slate-400'];
  const dot = (ok: boolean) => <span className={ok ? 'text-emerald-600' : 'text-slate-400'}>{ok ? '✓ ready' : '✗ not set'}</span>;
  return (
    <div data-testid="pay-status" className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2 text-xs">
      <div className="flex items-center gap-2">
        <CreditCard size={15} className="text-slate-500" />
        <span className="font-extrabold text-slate-900 dark:text-white flex-1">Online payments</span>
        <span className={`px-2 py-0.5 rounded-full text-[11px] font-black text-white ${tag[1]}`}>{tag[0]}</span>
        <button type="button" onClick={load} disabled={busy} aria-label="Refresh payments status" className="p-1 cursor-pointer"><RefreshCw size={13} className={busy ? 'animate-spin' : ''} /></button>
      </div>
      <div className="grid grid-cols-2 gap-2 text-slate-600 dark:text-slate-300">
        <div>eSewa: {dot(st.esewa?.configured)}</div>
        <div>Khalti: {dot(st.khalti?.configured)}</div>
      </div>
      {(st.pending > 0 || st.needsCheck > 0) && (
        <p className="text-slate-600 dark:text-slate-300">{st.pending > 0 && <>{st.pending} payment{st.pending === 1 ? '' : 's'} waiting for confirmation. </>}{st.needsCheck > 0 && <b className="text-rose-600">{st.needsCheck} need{st.needsCheck === 1 ? 's' : ''} a check by hand.</b>}</p>
      )}
      {(st.warnings || []).map((w: string, i: number) => (
        <p key={i} className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 px-2 py-1.5 font-semibold">{w}</p>
      ))}
    </div>
  );
};
