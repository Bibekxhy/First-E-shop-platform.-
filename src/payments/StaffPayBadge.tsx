// Manager / owner side of online payments: a small "PAID" tag on an order, plus a "Check" button for unfinished payments.
// Shows nothing for orders that have no online payment. Removable: see PAYMENTS.md.
import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { CustomerOrder } from '../types/store';

import { summarizeBatchPayment } from '../utils/orderBatch';

const LABEL: Record<string, string> = { esewa: 'eSewa', khalti: 'Khalti' };
const headers = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try { const t = sessionStorage.getItem('np_session_token'); if (t) h.Authorization = `Bearer ${t}`; } catch { /* storage blocked */ }
  return h;
};

export const StaffPayBadge: React.FC<{ order: CustomerOrder; orders?: CustomerOrder[]; compact?: boolean; detail?: boolean }> = ({ order, orders, compact, detail }) => {
  const [live, setLive] = useState<CustomerOrder['payment']>(undefined);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const groupOrders = orders && orders.length > 0 ? orders : [order];
  const patchedOrders = live
    ? groupOrders.map((o) =>
        o.id === order.id || (live.ref && o.payment?.ref === live.ref) ? { ...o, payment: live } : o
      )
    : groupOrders;

  const summary = summarizeBatchPayment(patchedOrders);
  const pendingOrder = summary.pendingOrders[0];

  if (!summary.anyPaid && !pendingOrder) return null;

  const check = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const targetOrder = pendingOrder || order;
    setBusy(true); setNote('');
    try {
      const r = await fetch('/api/pay/verify', { method: 'POST', headers: headers(), credentials: 'include', body: JSON.stringify({ orderId: targetOrder.id }) });
      const j = await r.json().catch(() => ({}));
      if (j?.payment) setLive(j.payment);
      if (j?.payment?.status !== 'paid') setNote('Not confirmed yet.');
    } catch { setNote('Could not reach the server.'); }
    setBusy(false);
  };

  if (summary.allPaid || (summary.anyPaid && !pendingOrder)) {
    const methodLabel = LABEL[summary.paidMethod || ''] || summary.paidMethod || '';
    const partialText = summary.allPaid ? '' : ` (${patchedOrders.filter((o) => o.payment?.status === 'paid').length}/${patchedOrders.length} orders)`;
    return (
      <span data-testid="staff-paid" className={detail ? 'block rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300' : 'inline-flex items-center rounded-md bg-emerald-600 text-white px-1.5 py-0.5 text-[11px] font-black uppercase tracking-wide whitespace-nowrap'}>
        {detail
          ? <>Paid online Rs. {summary.paidAmount}{partialText} via {methodLabel}{summary.paidMock ? ' (TEST, not real money)' : ''}.{summary.allPaid ? ' Do not collect cash.' : ' Collect remaining cash.'}{summary.providerRef ? <span className="block font-mono font-normal text-[11px] mt-0.5">Transaction: {summary.providerRef}</span> : null}</>
          : <>{compact ? 'PAID' : summary.allPaid ? 'PAID · no cash' : 'PART PAID'}{summary.paidMock ? ' (test)' : ''}</>}
      </span>
    );
  }
  const p = pendingOrder!.payment!;
  const warn = Boolean(p.review || summary.reviewNote);
  return (
    <span data-testid="staff-pay-pending" className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-black ${warn ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'}`}>
      {warn ? 'CHECK PAYMENT' : 'PAYMENT PENDING'}
      <button type="button" onClick={check} disabled={busy} aria-label="Check payment" data-testid="staff-pay-check" className="ml-0.5 px-1 rounded bg-white/70 dark:bg-slate-900/50 cursor-pointer flex items-center gap-0.5">
        <RefreshCw size={9} className={busy ? 'animate-spin' : ''} />{compact ? '' : 'Check'}
      </button>
      {(note || (detail && (p.review || summary.reviewNote))) && <span className="font-semibold">{note || p.review || summary.reviewNote}</span>}
    </span>
  );
};
