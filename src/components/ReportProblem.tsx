import { createPortal } from 'react-dom';
import React, { useEffect, useState } from 'react';
import { Send, Loader2, User, X } from 'lucide-react';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';

import { getClientSessionToken } from '../utils/authSessionToken';

const token = (): string | null => getClientSessionToken();
const MAX = 600;

/** Customer side: a small form to tell the shop about a problem (3 lines of space, a Send button with an icon) + Center Screen Celebration Card pop-in/pop-out. */
export const ReportProblemForm: React.FC = () => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [celebrationPhase, setCelebrationPhase] = useState<'enter' | 'in' | 'out' | null>(null);

  useEffect(() => {
    if (!celebrationPhase) return;
    if (celebrationPhase === 'enter') {
      const raf = window.requestAnimationFrame(() => setCelebrationPhase('in'));
      return () => window.cancelAnimationFrame(raf);
    }
    if (celebrationPhase === 'in') {
      const timer = window.setTimeout(() => setCelebrationPhase('out'), 2500);
      return () => window.clearTimeout(timer);
    }
    if (celebrationPhase === 'out') {
      const timer = window.setTimeout(() => setCelebrationPhase(null), 230);
      return () => window.clearTimeout(timer);
    }
  }, [celebrationPhase]);

  useEffect(() => {
    if (!celebrationPhase) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCelebrationPhase('out');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [celebrationPhase]);

  const dismissCelebration = () => {
    if (celebrationPhase && celebrationPhase !== 'out') {
      setCelebrationPhase('out');
    }
  };

  const send = async () => {
    const t = text.trim();
    if (t.length < 3) { setNote({ ok: false, text: 'Please write a few words about the problem.' }); return; }
    setBusy(true); setNote(null);
    try {
      const tok = token();
      const r = await fetch('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, credentials: 'include', body: JSON.stringify({ text: t }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) setNote({ ok: false, text: d.error || (r.status === 401 ? 'Please sign in first, then send your report.' : 'Could not send. Please try again.') });
      else {
        setText('');
        setNote({ ok: true, text: 'Thank you! Your report was sent to the shop owner.' });
        setCelebrationPhase('enter');
      }
    } catch { setNote({ ok: false, text: 'No internet. Please try again.' }); }
    setBusy(false);
  };

  const isVisible = celebrationPhase === 'in';

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">Something not working or wrong? Tell the shop owner here.</p>
      <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, MAX))} rows={3} placeholder="Write the problem here…" aria-label="Describe the problem"
        className="w-full rounded-xl bg-white dark:bg-[#161B24] border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white placeholder-slate-400 text-xs p-2.5 resize-none focus:outline-none focus:ring-2 focus:ring-emerald-500" />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">{text.length}/{MAX}</span>
        <button type="button" onClick={send} disabled={busy || !text.trim()}
          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}Send
        </button>
      </div>
      {note && <p role="status" className={`text-[11px] font-bold ${note.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-300'}`}>{note.text}</p>}

      {celebrationPhase && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Thank you for reporting a problem"
          data-testid="report-thank-you-modal"
          onClick={dismissCelebration}
          className={`fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px] transition-opacity duration-200 cursor-pointer ${
            isVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div
            onClick={dismissCelebration}
            className={`relative w-full max-w-xs rounded-2xl bg-white dark:bg-slate-900 border border-emerald-500/30 dark:border-emerald-400/25 shadow-2xl px-5 pt-6 pb-5 text-center overflow-hidden transition-all duration-220 ease-out ${
              isVisible
                ? 'opacity-100 scale-100 translate-y-0'
                : 'opacity-0 scale-90 translate-y-2'
            }`}
          >
            {/* Soft ambient top glow */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-12 left-1/2 -translate-x-1/2 w-40 h-24 rounded-full bg-emerald-500/20 blur-2xl"
            />

            {/* Springy Checkmark Seal + Expanding Halo Ring */}
            <div className="relative mx-auto mb-3.5 w-14 h-14 flex items-center justify-center">
              <span
                aria-hidden="true"
                className="np-order-ring-expand pointer-events-none absolute inset-0 rounded-full border-2 border-emerald-400"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-1.5 rounded-full bg-emerald-500/15 dark:bg-emerald-400/15 animate-pulse"
              />
              <div className="np-order-seal-pop relative w-12 h-12 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-lg shadow-emerald-600/30">
                <svg
                  viewBox="0 0 24 24"
                  className="w-6 h-6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12.5l4.5 4.5L19 7.5" className="np-order-check-draw" />
                </svg>
              </div>
            </div>

            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white leading-snug">
              Thank You for Helping Us Improve!
            </h3>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              We received your report and will fix it soon.
            </p>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

interface Report { id: string; text: string; createdAt: string; groupId?: string; groupSize?: number }
type Sort = 'latest' | 'oldest' | 'common';
const SORTS: { id: Sort; label: string }[] = [{ id: 'latest', label: 'Latest' }, { id: 'oldest', label: 'Oldest' }, { id: 'common', label: 'Common' }];

/** Latest / Oldest by time; Common puts the problem the most customers reported on top (reports of one problem stay together). */
export const sortReports = (list: Report[], sort: Sort): Report[] => {
  const t = (r: Report) => new Date(r.createdAt).getTime();
  if (sort === 'oldest') return [...list].sort((a, b) => t(a) - t(b));
  if (sort === 'latest') return [...list].sort((a, b) => t(b) - t(a));
  const newest = new Map<string, number>();
  for (const r of list) newest.set(r.groupId || r.id, Math.max(newest.get(r.groupId || r.id) || 0, t(r)));
  return [...list].sort((a, b) => (b.groupSize || 1) - (a.groupSize || 1) || (newest.get(b.groupId || b.id)! - newest.get(a.groupId || a.id)!) || (a.groupId || a.id).localeCompare(b.groupId || b.id) || t(b) - t(a));
};
const SEEN = 'np_reports_seen_v1';
const seenAt = (): number => { try { return Number(localStorage.getItem(SEEN)) || 0; } catch { return 0; } };

/** Owner side: the 💬 button in the Owner Hub header and the read-only list of what customers reported. */
export const OwnerReportsButton: React.FC = () => {
  const [list, setList] = useState<Report[]>([]);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [seen, setSeen] = useState(seenAt);
  const [sort, setSort] = useState<Sort>('latest');
  const load = async () => {
    try {
      const tok = token();
      const r = await fetch('/api/reports', { headers: tok ? { Authorization: `Bearer ${tok}` } : {}, credentials: 'include', cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) { setErr(d.error || 'Could not load the reports.'); return; }
      setErr(null); setList(d.reports || []);
    } catch { setErr('No internet. Could not load the reports.'); }
  };
  useEffect(() => { void load(); const t = window.setInterval(load, 60000); return () => window.clearInterval(t); }, []);
  const unread = list.filter((x) => {
    const ts = new Date(x.createdAt).getTime();
    return Number.isFinite(ts) && ts > seen;
  }).length;
  const markSeenNow = (items: Report[]) => {
    const maxTs = items.reduce((m, x) => {
      const ts = new Date(x.createdAt).getTime();
      return Number.isFinite(ts) && ts > m ? ts : m;
    }, Date.now());
    try { localStorage.setItem(SEEN, String(maxTs)); } catch { /* ignore */ }
    setSeen(maxTs);
  };
  const show = () => { setOpen(true); markSeenNow(list); void load(); };
  const close = () => {
    setOpen(false);
    markSeenNow(list);
  };
  const sheet = useSheetSwipeGesture({ onClose: close, isOpen: open });
  return (
    <>
      <button type="button" onClick={show} aria-label={unread ? `Customer reports, ${unread} new` : 'Customer reports'} title="Customer reports"
        className="relative w-8 h-8 sm:w-9 sm:h-9 before:content-[''] before:absolute before:-inset-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center text-base transition-all cursor-pointer shadow-2xs shrink-0">
        <span aria-hidden="true">💬</span>
        {unread > 0 && <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[11px] font-black flex items-center justify-center">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && createPortal(
        <div className={`fixed inset-0 z-[80] bg-black/60 flex items-end sm:items-center justify-center p-3 ${sheet.backdropFullScreenClass}`} onClick={close}>
          <div ref={sheet.sheetRef} style={sheet.sheetStyle} role="dialog" aria-modal="true" aria-label="Customer reports" className={`w-full max-w-md max-h-[85vh] flex flex-col bg-white dark:bg-slate-900 rounded-2xl shadow-xl overflow-hidden ${sheet.dialogFullScreenClass}`} onClick={(e) => e.stopPropagation()}>
            <SheetGrabHandle
              isFullScreen={sheet.isFullScreen}
              onToggleFullScreen={sheet.toggleFullScreen}
              gestureHint={sheet.gestureHint}
            />
            <div data-sheet-drag-zone="true" className="flex items-center justify-between px-3 pt-1 pb-3 border-b border-slate-200 dark:border-slate-800">
              <p className="text-sm font-black text-slate-900 dark:text-white">💬 Customer reports</p>
              <div className="flex items-center gap-1.5">
                <SheetFullScreenButton isFullScreen={sheet.isFullScreen} onToggle={sheet.toggleFullScreen} />
                <button type="button" aria-label="Close" onClick={close} className="p-1 text-slate-500 cursor-pointer"><X size={18} /></button>
              </div>
            </div>
            <div className="px-3 pt-2.5 space-y-1.5">
              <div role="tablist" aria-label="Sort reports" className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                {SORTS.map((o) => (
                  <button key={o.id} type="button" role="tab" aria-selected={sort === o.id} onClick={() => setSort(o.id)}
                    className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${sort === o.id ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-500 dark:text-slate-400'}`}>{o.label}</button>
                ))}
              </div>
              <p className="text-[11px] text-slate-400 text-center">{sort === 'common' ? 'Problems many customers reported are on top.' : 'Reports are deleted by themselves after 24 hours.'}</p>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2.5">
              {err && <p role="alert" className="text-xs font-bold text-rose-600">{err}</p>}
              {!err && list.length === 0 && <p className="text-xs text-slate-500 text-center py-6">No problems reported in the last 24 hours.</p>}
              {sortReports(list, sort).map((x) => (
                <div key={x.id} className="flex items-start justify-end gap-2">
                  <div className="min-w-0 max-w-[80%] rounded-2xl rounded-tr-sm bg-slate-100 dark:bg-slate-800 px-3 py-2">
                    {(x.groupSize || 1) > 1 && <p className="mb-1 inline-block px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 text-[11px] font-black">Same problem · {x.groupSize} reports</p>}
                    <p className="text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap break-words">{x.text}</p>
                    <p className="mt-1 text-[11px] text-slate-400">{new Date(x.createdAt).toLocaleString()}</p>
                  </div>
                  <span className="w-8 h-8 rounded-full bg-slate-300 dark:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center shrink-0" aria-hidden="true"><User size={16} /></span>
                </div>
              ))}
            </div>
          </div>
        </div>
      , document.body)}
    </>
  );
};
