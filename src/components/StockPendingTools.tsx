import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical, PackageCheck, ListChecks, X, Loader2, CheckSquare, Square } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { CustomerOrder } from '../types/store';
import { useHeaderToastOffset } from '../hooks/useHeaderToastOffset';

type Ask = { kind: 'product'; id: string; name: string; count: number } | { kind: 'all' } | { kind: 'chosen'; ids: string[] };

/**
 * The main 3-dot menu of the "Stock pending" list. From here the manager restocks one product (every order waiting
 * for it comes back by itself), restocks everything, or chooses orders by hand (with Select all).
 */
export const StockPendingTools: React.FC<{ waiting: CustomerOrder[]; onNote: (t: string) => void; onSelecting: (on: boolean) => void }> = ({ waiting, onNote, onSelecting }) => {
  const { restockProduct, restockOrders } = useStore();
  const [menu, setMenu] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const stickyBarTopPx = useHeaderToastOffset(selecting, 8);

  const products = useMemo(() => {
    const m = new Map<string, { id: string; name: string; code: string; count: number }>();
    for (const o of waiting) for (const p of o.stockHold?.products || []) {
      const cur = m.get(p.id) || { id: p.id, name: p.name, code: p.code || '', count: 0 };
      cur.count++; m.set(p.id, cur);
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  }, [waiting]);

  const setSel = (on: boolean) => { setSelecting(on); onSelecting(on); if (!on) setPicked(new Set()); };
  const closeMenu = () => { setMenu(false); setAsk(null); setErr(''); };
  // only orders that are still waiting count: one that was restocked meanwhile (by another phone or Restock all) must not stay in the chosen count
  const chosen = waiting.filter((o) => picked.has(o.id)).map((o) => o.id);
  const allPicked = waiting.length > 0 && chosen.length === waiting.length;
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const run = async () => {
    if (!ask) return;
    setBusy(true); setErr('');
    const r = ask.kind === 'product' ? await restockProduct(ask.id)
      : ask.kind === 'all' ? await restockOrders(waiting.map((o) => o.id))
      : await restockOrders(ask.ids);
    setBusy(false);
    if (!r.ok) { setErr(r.error || 'Could not save. Try again.'); return; }
    const n = (r as any).orders ?? 0;
    closeMenu(); setSel(false);
    onNote(`${n} order${n === 1 ? '' : 's'} restocked. ${(r as any).customersTold || 0} customer(s) told.`);
  };

  useEffect(() => {
    if (!menu && !ask) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setMenu(false);
        setAsk(null);
        setErr('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menu, ask, busy]);

  if (waiting.length === 0 && !selecting) return null;

  return (
    <div data-testid="stock-tools" className="w-full">
      <div className="flex items-center justify-between gap-2 px-1 py-1">
        <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
          {selecting ? `${chosen.length} of ${waiting.length} chosen` : `${waiting.length} waiting for stock`}
        </p>
        {!selecting && (
          <button type="button" aria-label="Stock pending options" title="Restock options" data-testid="stock-menu" onClick={() => setMenu(true)}
            className="w-9 h-9 rounded-lg flex items-center justify-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer active:scale-95">
            <MoreVertical size={17} />
          </button>
        )}
      </div>

      {selecting && (
        <>
          <div
            style={{ top: `${stickyBarTopPx}px` }}
            className="sticky z-20 flex flex-wrap items-center gap-2 p-2 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 shadow-sm"
          >
            <button type="button" onClick={() => setPicked(allPicked ? new Set() : new Set(waiting.map((o) => o.id)))} data-testid="select-all"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer">
              {allPicked ? <CheckSquare size={15} /> : <Square size={15} />} Select all
            </button>
            <button type="button" disabled={chosen.length === 0} onClick={() => { setAsk({ kind: 'chosen', ids: chosen }); setMenu(true); }} data-testid="restock-chosen"
              className={`ml-auto px-3 py-1.5 rounded-lg text-xs font-black text-white flex items-center gap-1 cursor-pointer ${chosen.length ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-300 dark:bg-slate-700 cursor-not-allowed'}`}>
              <PackageCheck size={14} /> Restock {chosen.length || ''}
            </button>
            <button type="button" aria-label="Stop choosing" onClick={() => setSel(false)} className="p-1.5 rounded-lg text-slate-500 cursor-pointer"><X size={16} /></button>
          </div>
          <ul className="mt-2 space-y-1.5">
            {waiting.map((o) => {
              const on = picked.has(o.id);
              return (
                <li key={o.id}>
                  <button type="button" onClick={() => toggle(o.id)} aria-pressed={on} data-testid="pick-order"
                    className={`w-full text-left flex items-center gap-2.5 p-2.5 rounded-xl border-2 cursor-pointer transition-colors ${on ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'}`}>
                    {on ? <CheckSquare size={18} className="text-emerald-600 shrink-0" /> : <Square size={18} className="text-slate-400 shrink-0" />}
                    <span className="px-1.5 py-0.5 rounded-md bg-[#e0f2fe] text-[#0369a1] font-black text-xs leading-none shrink-0">#{o.orderNumber}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-extrabold text-slate-900 dark:text-white truncate">{o.customerName}</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">{(o.stockHold?.products || []).map((p) => p.name).join(', ')}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {menu && createPortal(
        <div className="fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center p-3" onClick={closeMenu}>
          <div role="dialog" aria-modal="true" className="w-full max-w-sm max-h-[85vh] overflow-y-auto bg-white dark:bg-slate-900 rounded-2xl p-3 space-y-2 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-black text-slate-900 dark:text-white">Restock</p>
              <button type="button" aria-label="Close" onClick={closeMenu} className="p-1 cursor-pointer text-slate-500"><X size={16} /></button>
            </div>
            {!ask && (
              <>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Products waiting</p>
                {products.map((p) => (
                  <div key={p.id} className="flex items-center gap-2 p-2 rounded-xl border border-slate-200 dark:border-slate-700">
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-bold text-slate-800 dark:text-slate-100 break-words">{p.name}</span>
                      <span className="block text-[11px] text-slate-500">{p.count} order{p.count === 1 ? '' : 's'} waiting{p.code ? ` · ${p.code}` : ''}</span>
                    </span>
                    <button type="button" onClick={() => setAsk({ kind: 'product', id: p.id, name: p.name, count: p.count })}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-black flex items-center gap-1 cursor-pointer shrink-0"><PackageCheck size={13} />Restock</button>
                  </div>
                ))}
                <button type="button" onClick={() => setAsk({ kind: 'all' })} data-testid="restock-everything"
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer">
                  <PackageCheck size={14} /> Restock everything ({waiting.length})
                </button>
                <button type="button" onClick={() => { closeMenu(); setSel(true); }} data-testid="choose-orders"
                  className="w-full py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer">
                  <ListChecks size={14} /> Choose orders by hand
                </button>
              </>
            )}
            {ask && (
              <div className="space-y-2">
                <p className="text-xs text-slate-700 dark:text-slate-200">
                  {ask.kind === 'product' && <>Restock <b>{ask.name}</b>? All <b>{ask.count}</b> order{ask.count === 1 ? '' : 's'} waiting for it are restocked, and the customers are told.</>}
                  {ask.kind === 'all' && <>Restock <b>everything</b>? All <b>{waiting.length}</b> waiting orders are restocked, and the customers are told.</>}
                  {ask.kind === 'chosen' && <>Restock the <b>{ask.ids.length}</b> chosen order{ask.ids.length === 1 ? '' : 's'}? The customers are told. The product stays out of stock until no order is waiting for it.</>}
                </p>
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => (ask.kind === 'chosen' ? closeMenu() : setAsk(null))} className="flex-1 py-2 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-bold cursor-pointer text-slate-800 dark:text-slate-100">Back</button>
                  <button type="button" disabled={busy} onClick={run} data-testid="restock-confirm" className="flex-1 py-2 rounded-xl bg-emerald-600 text-white text-xs font-black flex items-center justify-center gap-1 cursor-pointer">
                    {busy && <Loader2 size={13} className="animate-spin" />}Confirm
                  </button>
                </div>
              </div>
            )}
            {err && <p role="status" className="text-xs font-bold text-rose-700">{err}</p>}
          </div>
        </div>
      , document.body)}
    </div>
  );
};
