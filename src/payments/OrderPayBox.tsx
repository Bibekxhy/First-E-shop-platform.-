// Customer side of online payments. Shows nothing at all while PAYMENTS_MODE is off.
// Removable: see PAYMENTS.md.
import React, { useEffect, useState } from 'react';
import { CheckCircle2, CreditCard, RefreshCw } from 'lucide-react';
import type { CustomerOrder } from '../types/store';
import { summarizeBatchPayment } from '../utils/orderBatch';

type Cfg = { mode: string; methods: string[] };
let cfgPromise: Promise<Cfg> | null = null;
const authHeaders = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try { const t = sessionStorage.getItem('np_session_token'); if (t) h.Authorization = `Bearer ${t}`; } catch { /* storage blocked */ }
  return h;
};
const loadCfg = (): Promise<Cfg> => (cfgPromise ||= fetch('/api/pay/config', { headers: authHeaders(), credentials: 'include' })
  .then((r) => r.json()).then((j) => ({ mode: j?.mode || 'off', methods: Array.isArray(j?.methods) ? j.methods : [] }))
  .catch(() => { cfgPromise = null; return { mode: 'off', methods: [] }; }));

const LABEL: Record<string, string> = { esewa: 'eSewa', khalti: 'Khalti' };
const COLOR: Record<string, string> = { esewa: 'bg-[#60bb46] hover:bg-[#4fa338]', khalti: 'bg-[#5c2d91] hover:bg-[#4a2375]' };

export const OrderPayBox: React.FC<{ order: CustomerOrder; orders?: CustomerOrder[] }> = ({ order, orders }) => {
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [live, setLive] = useState<CustomerOrder['payment']>(undefined);
  useEffect(() => { let on = true; loadCfg().then((c) => on && setCfg(c)); return () => { on = false; }; }, []);

  const groupOrders = orders && orders.length > 0 ? orders : [order];
  const patchedOrders = live
    ? groupOrders.map((o) =>
        o.id === order.id || (live.ref && o.payment?.ref === live.ref) ? { ...o, payment: live } : o
      )
    : groupOrders;
  const summary = summarizeBatchPayment(patchedOrders);

  if (summary.allPaid) {
    return (
      <div data-testid="pay-paid" className="px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
        <CheckCircle2 size={14} /> Paid Rs. {summary.paidAmount} · {LABEL[summary.paidMethod || ''] || summary.paidMethod}{summary.paidMock ? ' (test)' : ''}
      </div>
    );
  }
  const unpaidOrders = summary.unpaidPayableOrders;
  if (!cfg || !cfg.methods.length || unpaidOrders.length === 0) return null;

  const primaryUnpaid = unpaidOrders[0];
  const unpaidIds = unpaidOrders.map((o) => o.id);
  const hasPendingCheck = unpaidOrders.some((o) => o.payment?.status === 'pending');

  const start = async (method: string) => {
    setBusy(method); setMsg('');
    try {
      const r = await fetch('/api/pay/start', {
        method: 'POST',
        headers: authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ orderId: primaryUnpaid.id, orderIds: unpaidIds, method })
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) { setMsg(j.error || 'Could not start the payment.'); setBusy(null); return; }
      if (j.url) { window.location.assign(j.url); return; }
      if (j.form) {
        const f = document.createElement('form');
        f.method = 'POST'; f.action = j.form.action;
        for (const [k, v] of Object.entries<string>(j.form.fields)) { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; f.appendChild(i); }
        document.body.appendChild(f); f.submit(); return;
      }
      setMsg('Could not start the payment.');
    } catch { setMsg('Could not reach the server.'); }
    setBusy(null);
  };
  const check = async () => {
    setBusy('check'); setMsg('');
    try {
      const pendingOrder = unpaidOrders.find((o) => o.payment?.status === 'pending') || primaryUnpaid;
      const r = await fetch('/api/pay/verify', { method: 'POST', headers: authHeaders(), credentials: 'include', body: JSON.stringify({ orderId: pendingOrder.id }) });
      const j = await r.json().catch(() => ({}));
      if (j?.payment) setLive(j.payment);
      if (j?.payment?.status !== 'paid') setMsg('Not confirmed yet. If you already paid, wait a minute and check again.');
    } catch { setMsg('Could not reach the server.'); }
    setBusy(null);
  };

  return (
    <div className="space-y-2">
      {summary.anyPaid && (
        <div data-testid="pay-paid" className="px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
          <CheckCircle2 size={14} /> Already paid Rs. {summary.paidAmount} · {LABEL[summary.paidMethod || ''] || summary.paidMethod}{summary.paidMock ? ' (test)' : ''}
        </div>
      )}
      <div data-testid="pay-box" className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
          <CreditCard size={14} /> Pay Rs. {summary.unpaidAmount} now, or pay cash on delivery
        </div>
        <div className="grid grid-cols-2 gap-2">
          {cfg.methods.map((m) => (
            <button key={m} type="button" disabled={!!busy} onClick={() => start(m)} data-testid={`pay-${m}`}
              className={`h-10 rounded-lg text-white text-sm font-extrabold disabled:opacity-60 cursor-pointer active:scale-95 transition-all ${COLOR[m] || 'bg-slate-700'}`}>
              {busy === m ? 'Opening…' : `Pay with ${LABEL[m] || m}`}
            </button>
          ))}
        </div>
        {hasPendingCheck && (
          <button type="button" disabled={!!busy} onClick={check} data-testid="pay-check" className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 flex items-center gap-1 cursor-pointer">
            <RefreshCw size={11} className={busy === 'check' ? 'animate-spin' : ''} /> I already paid: check payment
          </button>
        )}
        {msg && <p className="text-[11px] text-slate-500 dark:text-slate-400">{msg}</p>}
      </div>
    </div>
  );
};
