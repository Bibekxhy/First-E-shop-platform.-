import { createPortal } from 'react-dom';
import React, { useState } from 'react';
import { MoreVertical, PackageX, PackageCheck, X, Loader2 } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { CustomerOrder } from '../types/store';
import { ordersAlsoDeclined } from '../utils/stockCascade';

const OPEN = ['pending', 'accepted', 'out_for_delivery'];

/** Orders the manager declined because of stock and that are still waiting for the product. */
export const isStockPending = (o: CustomerOrder): boolean =>
  o.status === 'rejected' && o.rejectReason === 'out_of_stock' && !!o.stockHold && !o.stockHold.restockedAt;

/**
 * The 3-dot button of an order. It opens a small sheet (not a dropdown, because the cards clip their content) where the manager
 * marks a product of the order "Out of stock" (asks to confirm first) or, when it is already out, "Restock".
 */
export const OrderMoreMenu: React.FC<{ order: CustomerOrder; orders?: CustomerOrder[]; onDone?: (note?: string, result?: { partial?: boolean }) => void; variant?: 'icon' | 'button'; className?: string }> = ({ order, orders, onDone, variant = 'icon', className = '' }) => {
  const { groups, orders: allStoreOrders, markOutOfStock, restockProduct } = useStore();
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<{ kind: 'oos' | 'restock'; id: string; name: string; targetOrderIds: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const batchOrders = orders && orders.length > 0 ? orders : [order];
  const flagged = new Set<string>();
  for (const g of groups || []) for (const it of g.items || []) if (it.isOutOfStock) flagged.add(it.id);
  for (const bo of batchOrders) {
    if (isStockPending(bo)) for (const p of bo.stockHold?.products || []) if (p?.id) flagged.add(p.id);
    for (const it of bo.items || []) if (it.outOfStock && !it.restockedAt) flagged.add(it.productId);
  }
  const seen = new Set<string>();
  const lines: Array<{ productId: string; name: string; outOfStock?: boolean }> = [];
  const productOrderIds = new Map<string, string[]>();
  for (const bo of batchOrders) {
    for (const l of bo.items || []) {
      const list = productOrderIds.get(l.productId) || [];
      if (!list.includes(bo.id)) list.push(bo.id);
      productOrderIds.set(l.productId, list);
      if (!seen.has(l.productId)) {
        seen.add(l.productId);
        lines.push(l);
      }
    }
  }
  const canOos = batchOrders.some((bo) => OPEN.includes(bo.status) && (bo.items || []).some((l) => !l.outOfStock));
  const anyFlagged = lines.some((l) => Boolean(l.outOfStock) || flagged.has(l.productId));
  const show = canOos || anyFlagged;
  if (!show) return null;

  const batchOrderIdSet = new Set(batchOrders.map((bo) => bo.id));
  // The other pending orders outside this batch that the server will also update: shown before the manager confirms
  const others = ask?.kind === 'oos'
    ? ordersAlsoDeclined(allStoreOrders, ask.targetOrderIds[0] || order.id, ask.id).filter((o) => !batchOrderIdSet.has(o.id))
    : [];
  const remainingActiveAfterAsk = ask?.kind === 'oos'
    ? batchOrders.reduce(
        (sum, bo) => sum + (bo.items || []).filter((it) => !it.outOfStock && it.productId !== ask.id).length,
        0
      )
    : 0;
  const close = () => { setOpen(false); setAsk(null); setMsg(null); };
  const run = async () => {
    if (!ask) return;
    setBusy(true);
    if (ask.kind === 'oos') {
      const targets = ask.targetOrderIds.length > 0 ? ask.targetOrderIds : [order.id];
      // Server /api/stock/out-of-stock automatically cascades to all other pending orders for the same product,
      // so calling it a second time for another pending order in the same batch would hit a spurious 409.
      const pendingTargets = targets.filter((id) => batchOrders.find((bo) => bo.id === id)?.status === 'pending');
      const nonPendingTargets = targets.filter((id) => batchOrders.find((bo) => bo.id === id)?.status !== 'pending');
      const callTargets = [...(pendingTargets.length > 0 ? [pendingTargets[0]] : []), ...nonPendingTargets];
      let lastRes: any = { ok: false };
      for (const oid of callTargets) {
        const res = await markOutOfStock(oid, [ask.id]);
        if (!res.ok) {
          setBusy(false);
          setMsg({ ok: false, text: res.error || 'Could not save.' });
          return;
        }
        lastRes = res;
      }
      setBusy(false);
      close();
      const extraPendingInBatch = Math.max(0, pendingTargets.length - 1);
      const more = Math.max(0, (Number(lastRes.alsoDeclined) || 0) + (Number(lastRes.alsoPartial) || 0) - extraPendingInBatch);
      const isPartial = remainingActiveAfterAsk > 0 || Boolean(lastRes.partial);
      const summary = isPartial
        ? `${ask.name} marked out of stock. ${remainingActiveAfterAsk} remaining item${remainingActiveAfterAsk === 1 ? '' : 's'} stay active${more ? `, and ${more} other pending order${more > 1 ? 's were' : ' was'} updated too` : ''}.`
        : `${ask.name} marked out of stock. The order is now in Stock pending${more ? `, and ${more} other pending order${more > 1 ? 's' : ''} for it ${more > 1 ? 'were' : 'was'} updated too` : ''}.`;
      onDone?.(summary, { partial: isPartial });
      return;
    }
    const r = await restockProduct(ask.id);
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.error || 'Could not save.' }); return; }
    close();
    onDone?.(`${ask.name} restocked. ${(r as any).orders || 0} waiting order(s) updated, ${(r as any).customersTold || 0} customer(s) informed.`, { partial: true });
  };

  const titleLabel = batchOrders.length > 1
    ? `Orders #${batchOrders.map((bo) => bo.orderNumber).join(', #')} · Stock`
    : `Order #${order.orderNumber} · Stock`;

  return (
    <>
      {variant === 'button' ? (
        <button type="button" data-testid="oos-button" onClick={(e) => { e.stopPropagation(); setOpen(true); }}
          className={`px-3 py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1 cursor-pointer active:scale-95 transition-all shrink-0 text-white shadow-2xs ${canOos ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'} ${className}`}>
          {canOos ? <PackageX size={14} /> : <PackageCheck size={14} />}
          <span>{canOos ? 'Out of stock' : 'Restock'}</span>
        </button>
      ) : (
        <button type="button" aria-label="More options" title="More options" onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        className="p-1 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0">
        <MoreVertical size={16} />
      </button>
      )}
      {open && createPortal(
        <div className="fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center p-3" onClick={(e) => { e.stopPropagation(); close(); }}>
          <div role="dialog" aria-modal="true" className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl p-3 space-y-2 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-black text-slate-900 dark:text-white">{titleLabel}</p>
              <button type="button" aria-label="Close" onClick={close} className="p-1 cursor-pointer text-slate-500"><X size={16} /></button>
            </div>
            {!ask && lines.map((l) => {
              const out = Boolean(l.outOfStock) || flagged.has(l.productId);
              if (!out && !canOos) return null;
              const targetOrderIds = productOrderIds.get(l.productId) || [order.id];
              return (
                <div key={l.productId} className="flex items-center gap-2 p-2 rounded-xl border border-slate-200 dark:border-slate-700">
                  <span className="min-w-0 flex-1 text-xs font-bold text-slate-800 dark:text-slate-100 break-words">{l.name}</span>
                  {out
                    ? <button type="button" onClick={() => setAsk({ kind: 'restock', id: l.productId, name: l.name, targetOrderIds })} className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-black flex items-center gap-1 cursor-pointer"><PackageCheck size={13} />Restock</button>
                    : <button type="button" onClick={() => setAsk({ kind: 'oos', id: l.productId, name: l.name, targetOrderIds })} className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-black flex items-center gap-1 cursor-pointer"><PackageX size={13} />Out of stock</button>}
                </div>
              );
            })}
            {ask && (
              <div className="space-y-2">
                <p className="text-xs text-slate-700 dark:text-slate-200">
                  {ask.kind === 'oos'
                    ? <>Mark <b>{ask.name}</b> out of stock?{' '}
                        {remainingActiveAfterAsk > 0
                          ? <>Your remaining <b>{remainingActiveAfterAsk} item{remainingActiveAfterAsk === 1 ? '' : 's'}</b> stay active and the customer gets an apology naming <b>{ask.name}</b>.</>
                          : <>This order moves to <b>Stock pending</b> and the customer gets an apology.</>}{' '}
                        {others.length > 0
                          ? <><b>{others.length} other pending order{others.length > 1 ? 's' : ''}</b> for this product ({others.length > 1 ? `from ${new Set(others.map((o) => o.customerNumber)).size} customer(s): ` : 'from '}{others.slice(0, 5).map((o) => `#${o.orderNumber}`).join(', ')}{others.length > 5 ? ` and ${others.length - 5} more` : ''}) will be updated too.</>
                          : <>No other pending order is waiting for this product.</>}{' '}Accepted orders are not changed.</>
                    : <>Restock <b>{ask.name}</b>? One press restocks it for <b>every</b> waiting order, and every customer waiting for it is told to order again.</>}
                </p>
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => setAsk(null)} className="flex-1 py-2 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-bold cursor-pointer">Back</button>
                  <button type="button" disabled={busy} onClick={run} className={`flex-1 py-2 rounded-xl text-white text-xs font-black flex items-center justify-center gap-1 cursor-pointer ${ask.kind === 'oos' ? 'bg-rose-600' : 'bg-emerald-600'}`}>
                    {busy && <Loader2 size={13} className="animate-spin" />}Confirm
                  </button>
                </div>
              </div>
            )}
            {msg && <p role="status" className={`text-xs font-bold ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}
          </div>
        </div>
      , document.body)}
    </>
  );
};
