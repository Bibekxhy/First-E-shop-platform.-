import { HeadAgentPanel } from './HeadAgentPanel';
import { PushKeysCard } from './PushKeysCard';
import { PaymentsStatusCard } from '../payments/PaymentsStatusCard'; // [payments]
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCenteredCategoryNav } from '../hooks/useCenteredCategoryNav';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';
import { ListRowsSkeleton } from './SkeletonLoaders';
import { CLOSE_ALL_OWNER_TOOLS_EVENT } from './OwnerToolShell';
import {
  X, RefreshCw, CheckCircle2, AlertTriangle, XCircle, ChevronDown, Activity, Database, HardDrive, Mail,
  Gauge, Bug, Shield, Bot, History, Cloud, Wrench, Trash2, RotateCcw, LayoutDashboard, ChevronRight, Search, ShieldCheck,
  Clock, Check, CheckSquare, ImageOff, ChevronLeft
} from 'lucide-react';

// Operations Center: one screen for the shop's health. Opened from the Owner Hub ("Operations Center" button).
// Read-only by default. SAFE actions are plain buttons. Anything that changes shop data (restore, overwrite, delete forever) needs a click and an on-screen confirmation.

type Level = 'ok' | 'warn' | 'fail';
export const OPEN_EVENT = 'np-open-ops-center';

const authHeaders = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try { const t = sessionStorage.getItem('np_session_token'); if (t) h['Authorization'] = `Bearer ${t}`; } catch { /* ignore */ }
  return h;
};
const api = async (path: string, method = 'GET', body?: unknown, signal?: AbortSignal) => {
  const r = await fetch(path, { method, headers: authHeaders(), credentials: 'include', body: body === undefined ? undefined : JSON.stringify(body), signal });
  let data: any = null;
  try { data = await r.json(); } catch { /* not json */ }
  return { ok: r.ok, status: r.status, data };
};

const ago = (iso?: string | null) => {
  if (!iso) return 'never';
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const LEVEL: Record<Level, { label: string; dot: string; text: string; card: string }> = {
  ok: { label: 'OK', dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-300', card: 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30' },
  warn: { label: 'Warning', dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300', card: 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30' },
  fail: { label: 'Problem', dot: 'bg-red-500', text: 'text-red-700 dark:text-red-300', card: 'border-red-300 dark:border-red-900 bg-red-50/80 dark:bg-red-950/30' }
};
const Icon: React.FC<{ level: Level; size?: number }> = ({ level, size = 15 }) =>
  level === 'ok' ? <CheckCircle2 size={size} className="text-emerald-600" /> : level === 'warn' ? <AlertTriangle size={size} className="text-amber-600" /> : <XCircle size={size} className="text-red-600" />;

type Accent = 'teal' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'sky' | 'violet';
const ACCENT: Record<Accent, { tint: string; bar: string; icon: string; ring: string }> = {
  teal: { tint: 'from-teal-50 dark:from-teal-950/40', bar: 'border-l-teal-500', icon: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300', ring: 'ring-teal-200 dark:ring-teal-900' },
  indigo: { tint: 'from-indigo-50 dark:from-indigo-950/40', bar: 'border-l-indigo-500', icon: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300', ring: 'ring-indigo-200 dark:ring-indigo-900' },
  emerald: { tint: 'from-emerald-50 dark:from-emerald-950/40', bar: 'border-l-emerald-500', icon: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300', ring: 'ring-emerald-200 dark:ring-emerald-900' },
  amber: { tint: 'from-amber-50 dark:from-amber-950/40', bar: 'border-l-amber-500', icon: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300', ring: 'ring-amber-200 dark:ring-amber-900' },
  rose: { tint: 'from-rose-50 dark:from-rose-950/40', bar: 'border-l-rose-500', icon: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300', ring: 'ring-rose-200 dark:ring-rose-900' },
  sky: { tint: 'from-sky-50 dark:from-sky-950/40', bar: 'border-l-sky-500', icon: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300', ring: 'ring-sky-200 dark:ring-sky-900' },
  violet: { tint: 'from-violet-50 dark:from-violet-950/40', bar: 'border-l-violet-500', icon: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300', ring: 'ring-violet-200 dark:ring-violet-900' }
};

// A main section: big bold title, coloured icon tile, status badge under the title (so the title is never squeezed), tap to open or close.
const Section: React.FC<{ title: string; icon: React.ReactNode; badge?: React.ReactNode; defaultOpen?: boolean; accent?: Accent; children: React.ReactNode }> = ({ title, icon, badge, defaultOpen, accent = 'teal', children }) => {
  const [open, setOpen] = useState(!!defaultOpen);
  const A = ACCENT[accent];
  return (
    <section className={`rounded-2xl border border-slate-200 dark:border-slate-800 border-l-4 ${A.bar} bg-white dark:bg-slate-900 shadow-xs overflow-hidden`}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`w-full flex items-center gap-3 px-3.5 py-3.5 text-left cursor-pointer bg-gradient-to-r ${A.tint} to-white dark:to-slate-900 active:opacity-80`}>
        <span className={`w-11 h-11 shrink-0 rounded-xl flex items-center justify-center shadow-xs ${A.icon} [&_svg]:!w-5 [&_svg]:!h-5`}>{icon}</span>
        <span className="flex-1 min-w-0">
          <span className="block text-base sm:text-lg font-black tracking-tight leading-tight text-slate-900 dark:text-white">{title}</span>
          {badge && <span className="mt-0.5 block text-[11px] leading-snug">{badge}</span>}
        </span>
        <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center bg-slate-100 dark:bg-slate-800 transition-transform ${open ? 'rotate-180' : ''}`}><ChevronDown size={16} className="text-slate-500 dark:text-slate-300" /></span>
      </button>
      {open && <div className="px-3.5 pb-3.5 pt-3 text-xs text-slate-600 dark:text-slate-300 space-y-2 border-t border-slate-100 dark:border-slate-800">{children}</div>}
    </section>
  );
};

const Pill: React.FC<{ level: Level }> = ({ level }) => (
  <span className={`inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-0.5 rounded-full ${LEVEL[level].card} ${LEVEL[level].text} border`}>
    <span className={`w-1.5 h-1.5 rounded-full ${LEVEL[level].dot}`} />{LEVEL[level].label}
  </span>
);

// A tile is a shortcut: tap it to jump to the tab with the details.
const Tile: React.FC<{ icon: React.ReactNode; label: string; value: string; level: Level; onGo?: () => void }> = ({ icon, label, value, level, onGo }) => (
  <button type="button" onClick={onGo} aria-label={`${label}: ${value}. Open details`} className={`text-left rounded-xl border p-2.5 min-w-0 cursor-pointer active:scale-[0.98] transition hover:shadow-xs ${LEVEL[level].card}`}>
    <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400">
      <span className="shrink-0">{icon}</span><span className="truncate">{label}</span>
      <span className={`ml-auto w-2 h-2 rounded-full shrink-0 ${LEVEL[level].dot}`} />
    </div>
    <p className="mt-1 text-[12px] sm:text-[13px] font-bold text-slate-900 dark:text-white leading-snug break-words">{value}</p>
    <span className="mt-1 flex items-center text-[11px] font-bold text-slate-400">Details<ChevronRight size={11} /></span>
  </button>
);

// Tabs: the Operations Center is split in four rooms so nothing is a long scroll any more.
type TabId = 'overview' | 'agents' | 'data' | 'health';
const TAB_KEY = 'np_ops_tab';
const readTab = (): TabId => { try { const v = sessionStorage.getItem(TAB_KEY); if (v === 'overview' || v === 'agents' || v === 'data' || v === 'health') return v; } catch { /* ignore */ } return 'overview'; };
const SubTitle: React.FC<{ children: React.ReactNode; hint?: string }> = ({ children, hint }) => (
  <div className="px-1 pt-2">
    <h4 className="flex items-center gap-2 text-sm font-black tracking-tight text-slate-900 dark:text-white"><span className="w-1.5 h-4 rounded-full bg-[#009b86]" />{children}</h4>
    {hint && <p className="mt-0.5 pl-3.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">{hint}</p>}
  </div>
);

const lv = (checks: any[] | undefined, ...names: string[]): Level => {
  const f = (checks || []).filter((c) => names.includes(c.name));
  return f.some((c) => c.level === 'fail') ? 'fail' : f.some((c) => c.level === 'warn') ? 'warn' : 'ok';
};

const OPTIONAL_INFO_CHECKS = new Set(['Error tracking (Sentry)', 'Push notifications', 'E-mail sending']);
const computeEffectiveLevel = (d: any): Level => {
  if (!d) return 'ok';
  if (d?.manager?.level === 'fail' || d?.health?.level === 'fail') return 'fail';
  if (d?.manager?.level === 'warn') return 'warn';
  const checks: any[] = d?.health?.checks || [];
  if (checks.some((c) => c.level === 'warn' && !OPTIONAL_INFO_CHECKS.has(c.name))) return 'warn';
  return 'ok';
};

// Repair agents + live feed: what the automatic fixers are doing right now. Polls every 4 s while the Operations Center is open.
const STATE: Record<string, { label: string; dot: string; text: string }> = {
  ok: { label: 'OK', dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-300' },
  fixing: { label: 'Fixing…', dot: 'bg-sky-500 animate-pulse', text: 'text-sky-700 dark:text-sky-300' },
  problem: { label: 'Problem', dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300' },
  'needs-owner': { label: 'Needs you', dot: 'bg-red-500', text: 'text-red-700 dark:text-red-300' },
  paused: { label: 'Paused', dot: 'bg-slate-400', text: 'text-slate-500' },
  starting: { label: 'Starting', dot: 'bg-slate-400 animate-pulse', text: 'text-slate-500' }
};
const KIND: Record<string, string> = { info: 'text-slate-500', check: 'text-emerald-600', problem: 'text-amber-600', fixed: 'text-emerald-600', failed: 'text-red-600', owner: 'text-red-600' };

const RepairPanel: React.FC = () => {
  const [st, setSt] = useState<any>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [inc, setInc] = useState<any>(null);
  const [live, setLive] = useState(true);
  const [, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => { const t = window.setInterval(() => setTick((x) => x + 1), 1000); return () => window.clearInterval(t); }, []);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const [a, b, c] = await Promise.all([api('/api/ops/repair'), api('/api/ops/live?since=' + seq.current), api('/api/ops/incidents')]);
        if (!stop && c.ok) setInc(c.data);
        if (stop) return;
        if (a.ok) setSt(a.data);
        if (b.ok && b.data?.events) {
          setLive(true);
          if (b.data.events.length) { seq.current = b.data.lastSeq; setEvents((e) => [...e, ...b.data.events].slice(-120)); }
        } else if (!b.ok) setLive(false);
      } catch { if (!stop) setLive(false); }
    };
    tick();
    const t = window.setInterval(tick, 3000);
    return () => { stop = true; window.clearInterval(t); };
  }, []);
  if (!st) return null;
  const agents: any[] = st.agents || [];
  const shown = [...events].reverse().slice(0, 40);
  const secs = (iso?: string | null) => (iso ? Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)) : null);
  const inSecs = (iso?: string | null) => (iso ? Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 1000)) : null);
  const okN = agents.filter((a) => a.state === 'ok').length;
  const workN = agents.filter((a) => a.working || a.state === 'fixing').length;
  const ownerN = agents.filter((a) => a.state === 'needs-owner').length;
  const pausedN = agents.filter((a) => a.state === 'paused').length;
  return (
    <>
      {/* always visible: the system's pulse */}
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 p-3">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`w-2 h-2 rounded-full ${live ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
          <p className="text-xs font-black text-slate-900 dark:text-white">{live ? 'LIVE' : 'Offline'}: {agents.length} agents on duty</p>
          <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">{okN} OK</span>
          {workN > 0 && <span className="text-[11px] font-bold text-sky-600">{workN} working now</span>}
          {ownerN > 0 && <span className="text-[11px] font-bold text-red-600">{ownerN} need you</span>}
          {pausedN > 0 && <span className="text-[11px] font-bold text-slate-500">{pausedN} paused</span>}
          <span className="text-[11px] text-slate-400 ml-auto">{st.totals.fixes} fixed so far</span>
        </div>
        <div className="mt-2 space-y-0.5 font-mono text-[10.5px] leading-snug">
          {shown.slice(0, 5).map((e) => (
            <p key={e.seq} className="text-slate-600 dark:text-slate-300 truncate"><span className="text-slate-400">{new Date(e.t).toLocaleTimeString()}</span> <span className={`font-bold ${KIND[e.kind] || ''}`}>{e.agent}</span>: {e.text}</p>
          ))}
          {shown.length === 0 && <p className="text-slate-400">Agents are starting their first checks…</p>}
        </div>
      </div>
      <Section
        title="Repair agents (24/7)" icon={<Bot size={15} />} defaultOpen accent="indigo"
        badge={<span className={`text-[11px] font-extrabold ${st.totals.needOwner ? 'text-red-600' : st.totals.problems ? 'text-amber-600' : 'text-emerald-600'}`}>{st.totals.needOwner ? `${st.totals.needOwner} need you` : st.totals.problems ? 'fixing' : `${agents.length} on duty`} · {st.totals.fixes} fixed</span>}
      >
        <div className="space-y-2">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Each agent has one job. They fix safe things alone and ask you before anything else. They can never delete shop records.</p>
          {agents.map((a) => {
            const S = STATE[a.state] || STATE.starting;
            return (
              <div key={a.id} className={`rounded-lg border p-2.5 ${a.special ? 'border-indigo-300 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'}`}>
                <div className="flex items-center gap-2">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${S.dot}`} />
                  <p className="text-xs font-extrabold text-slate-900 dark:text-white flex-1 min-w-0 truncate">{a.name}{a.special ? ' · 24/7' : ''}</p>
                  <span className={`text-[11px] font-extrabold ${S.text}`}>{S.label}</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-700 dark:text-slate-200 leading-snug">{a.note}</p>
                {(a.state === 'needs-owner' || a.state === 'problem') && a.runbook?.length > 0 && (
                  <div className="mt-1.5 rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 p-2">
                    <p className="text-[11px] font-extrabold text-amber-800 dark:text-amber-300">What to do</p>
                    <ol className="mt-0.5 list-decimal pl-4 space-y-0.5 text-[10.5px] text-amber-900 dark:text-amber-200">{a.runbook.map((x: string, i: number) => <li key={i}>{x}</li>)}</ol>
                  </div>
                )}
                <details className="mt-1 group">
                  <summary className="text-[11px] font-bold text-slate-400 cursor-pointer select-none hover:text-slate-600 dark:hover:text-slate-200">{a.working ? 'Checking now…' : a.lastCheckAt ? `Checked ${secs(a.lastCheckAt)} s ago` : 'First check soon…'} · {a.fixes} fixed · Details</summary>
                  <div className="mt-1 space-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <p><b>Job:</b> {a.job}</p>
                    <p>{a.lastCheckAt ? `Next check in ${inSecs(a.nextCheckAt)} s · ` : ''}{a.checks} checks · {a.fixes} fixed{a.lastFix ? ` · last fix: ${a.lastFix}` : ''}{a.canFix ? '' : ' · reports only (cannot change anything)'}</p>
                  </div>
                </details>
              </div>
            );
          })}
        </div>
      </Section>
      <Section title="Incident log" icon={<History size={15} />} accent="amber" badge={<span className={`text-[11px] font-extrabold ${inc?.open?.length ? 'text-amber-600' : 'text-slate-500'}`}>{inc?.open?.length || 0} open · {inc?.recent?.length || 0} closed</span>}>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">Every problem the agents met: what happened, what they tried and how it ended.</p>
        {[...(inc?.open || []), ...(inc?.recent || [])].length === 0 && <p className="text-[11px] text-slate-400">No incidents yet.</p>}
        {[...(inc?.open || []), ...(inc?.recent || [])].slice(0, 20).map((i: any) => (
          <div key={i.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2 bg-white dark:bg-slate-900">
            <p className="text-[11px] font-extrabold text-slate-900 dark:text-white">{i.agent} <span className={`font-bold ${i.endedAt ? 'text-emerald-600' : 'text-amber-600'}`}>· {i.endedAt ? i.outcome : 'open'}</span></p>
            <p className="text-[10.5px] text-slate-600 dark:text-slate-300">{i.problem}</p>
            <p className="text-[11px] text-slate-400">{new Date(i.startedAt).toLocaleString()}{i.durationSec != null ? ` · ${i.durationSec < 90 ? i.durationSec + ' s' : Math.round(i.durationSec / 60) + ' min'}` : ''}</p>
            {i.steps?.length > 0 && <ul className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 list-disc pl-4">{i.steps.slice(-4).map((x: string, k: number) => <li key={k}>{x}</li>)}</ul>}
          </div>
        ))}
      </Section>
      <Section title="Live feed" icon={<Activity size={15} />} accent="emerald" badge={<span className={`text-[11px] font-extrabold flex items-center gap-1 ${live ? 'text-emerald-600' : 'text-slate-400'}`}><span className={`w-1.5 h-1.5 rounded-full ${live ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />{live ? 'LIVE' : 'offline'}</span>}>
        <div className="max-h-64 overflow-y-auto space-y-1 font-mono text-[10.5px] leading-snug">
          {shown.length === 0 && <p className="text-slate-400">Nothing to report yet. Everything is quiet.</p>}
          {shown.map((e) => (
            <p key={e.seq} className="text-slate-600 dark:text-slate-300">
              <span className="text-slate-400">{new Date(e.t).toLocaleTimeString()}</span>{' '}
              <span className={`font-bold ${KIND[e.kind] || ''}`}>{e.agent}</span>: {e.text}
            </p>
          ))}
        </div>
      </Section>
    </>
  );
};

// Recycle bin: everything deleted waits here locally and in the cloud for up to 30 days, with Gallery-style grid,
// multi-select, search/filter, photo detail preview, and irreversible permanent deletion (erasing local, cloud, and unused photos).
let BIN_CACHE: { items: any[]; unsynced: number; retentionDays?: number } | null = null;

const binKindLabel = (i: any) => (
  i.kind === 'catalog'
    ? `Catalog · ${i.count} item${i.count === 1 ? '' : 's'}`
    : i.kind === 'group'
    ? `Group · ${i.count} item${i.count === 1 ? '' : 's'}`
    : 'Product'
);

const binPhotoSrc = (p: string) => {
  const s = String(p || '').trim();
  if (!s) return '';
  if (s.startsWith('http://') || s.startsWith('https://') || s.startsWith('/') || s.startsWith('data:')) return s;
  return `/api/img/${s}`;
};

const BinImage: React.FC<{ src: string; alt?: string; className?: string; iconSize?: number }> = ({ src, alt = '', className = '', iconSize = 18 }) => {
  const [failed, setFailed] = useState(false);
  const url = binPhotoSrc(src);
  if (!url || failed) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-400">
        <ImageOff size={iconSize} />
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};

const BinPicture: React.FC<{ i: any; big?: boolean }> = ({ i, big }) => {
  const ph: string[] = Array.isArray(i.photos) ? i.photos.slice(0, 4) : [];
  if (ph.length === 0) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 dark:bg-slate-800">
        <Trash2 size={big ? 28 : 15} className="text-slate-400" />
      </div>
    );
  }
  if (!big || ph.length === 1) {
    return <BinImage src={ph[0]} alt={i.name} iconSize={big ? 24 : 14} className="w-full h-full object-cover" />;
  }
  return (
    <div className={`w-full h-full grid gap-0.5 bg-slate-200 dark:bg-slate-800 ${ph.length === 2 ? 'grid-cols-2' : 'grid-cols-2 grid-rows-2'}`}>
      {ph.map((n, idx) => (
        <BinImage key={`${n}-${idx}`} src={n} alt={i.name} iconSize={16} className="w-full h-full object-cover" />
      ))}
    </div>
  );
};

const formatBinMeta = (i: any): string => {
  const parts: string[] = [];
  if (typeof i.meta?.price === 'number') parts.push(`Rs. ${i.meta.price.toLocaleString()}`);
  if (i.meta?.category) parts.push(i.meta.category);
  if (i.meta?.code) parts.push(i.meta.code);
  parts.push(`Deleted ${ago(i.deletedAt)}`);
  return parts.join(' · ');
};

const daysBadgeText = (i: any) => {
  const d = typeof i.daysLeft === 'number' ? i.daysLeft : 30;
  return d <= 0 ? 'Expires today' : d === 1 ? '1d left' : `${d}d left`;
};

export const RecycleBin: React.FC = () => {
  const [items, setItems] = useState<any[] | null>(BIN_CACHE ? BIN_CACHE.items : null);
  const [unsynced, setUnsynced] = useState(BIN_CACHE ? BIN_CACHE.unsynced : 0);
  const [retentionDays, setRetentionDays] = useState(BIN_CACHE?.retentionDays || 30);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [asking, setAsking] = useState<string | null>(null); // an item id, 'all', or 'selected'
  const [gallery, setGallery] = useState(false);
  const [filterKind, setFilterKind] = useState<'all' | 'product' | 'group' | 'catalog'>('all');
  const { containerRef: filterTabsNavRef } = useCenteredCategoryNav<HTMLDivElement>({
    activeKey: filterKind
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [previewItem, setPreviewItem] = useState<any | null>(null);
  const [previewIdx, setPreviewIdx] = useState(0);

  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const ctl = new AbortController();
      const t = window.setTimeout(() => ctl.abort(), 12_000);
      let r: Awaited<ReturnType<typeof api>>;
      try { r = await api('/api/ops/trash', 'GET', undefined, ctl.signal); } finally { window.clearTimeout(t); }
      if (!alive.current) return;
      if (r.ok && r.data?.ok !== false) {
        const nextDays = Number(r.data.retentionDays) || 30;
        BIN_CACHE = { items: r.data.items || [], unsynced: r.data.unsynced || 0, retentionDays: nextDays };
        setItems(BIN_CACHE.items);
        setUnsynced(BIN_CACHE.unsynced);
        setRetentionDays(nextDays);
        setLoadErr(null);
      } else {
        setLoadErr(r.status === 401 || r.status === 403 ? 'Please sign in as the owner again.' : `The server answered ${r.status}.`);
      }
    } catch {
      if (alive.current) setLoadErr('Could not reach the server.');
    }
    if (alive.current) setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = window.setInterval(() => { if (!document.hidden) load(); }, loadErr ? 10_000 : 30_000);
    return () => window.clearInterval(t);
  }, [load, loadErr]);

  const waiting = (items || []).filter((i) => i.state === 'deleted');
  const waitingIds = new Set(waiting.map((i) => i.id));

  // Prune selection when items are removed/restored
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((id) => waitingIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [items]);

  useEffect(() => {
    if (!gallery) {
      setSelectMode(false);
      setSelectedIds(new Set());
      setPreviewItem(null);
      setSearchQuery('');
      setFilterKind('all');
      return;
    }
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (previewItem) { setPreviewItem(null); return; }
        setGallery(false);
        setAsking(null);
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [gallery, previewItem]);

  useEffect(() => { if (gallery && items && waiting.length === 0) setGallery(false); }, [gallery, items, waiting.length]);

  const recover = async (i: any) => {
    setBusy(i.id); setMsg(null);
    const r = await api(`/api/ops/trash/${encodeURIComponent(i.id)}/recover`, 'POST', {});
    setMsg(r.ok && r.data?.ok ? { ok: true, text: `"${i.name}" restored to your shop.` } : { ok: false, text: r.data?.error || 'Could not restore.' });
    if (previewItem?.id === i.id) setPreviewItem(null);
    setBusy(null);
    load();
  };

  const purge = async (i: any) => {
    setBusy(i.id); setMsg(null);
    const r = await api(`/api/ops/trash/${encodeURIComponent(i.id)}/purge`, 'POST', {});
    const phText = r.data?.photosDeleted ? ` (${r.data.photosDeleted} unused photo${r.data.photosDeleted === 1 ? '' : 's'} removed)` : '';
    setMsg(r.ok && r.data?.ok ? { ok: true, text: `"${i.name}" deleted permanently${phText}.` } : { ok: false, text: r.data?.error || 'Could not delete.' });
    if (previewItem?.id === i.id) setPreviewItem(null);
    setBusy(null); setAsking(null);
    load();
  };

  const recoverAll = async () => {
    setBusy('all'); setMsg(null);
    const r = await api('/api/ops/trash/recover-selected', 'POST', { ids: waiting.map((i) => i.id) });
    if (r.ok && r.data?.ok) {
      setMsg({ ok: true, text: `All ${r.data.count} item(s) restored to your shop.` });
    } else {
      let ok = 0; let fail = 0;
      for (const i of waiting) {
        const sr = await api(`/api/ops/trash/${encodeURIComponent(i.id)}/recover`, 'POST', {});
        if (sr.ok && sr.data?.ok) ok++; else fail++;
      }
      setMsg(fail ? { ok: false, text: `${ok} restored, ${fail} could not be restored.` } : { ok: true, text: `All ${ok} restored to the shop.` });
    }
    setBusy(null);
    load();
  };

  const purgeAll = async () => {
    setBusy('all'); setMsg(null);
    const r = await api('/api/ops/trash/purge-all', 'POST', {});
    const phText = r.data?.photosDeleted ? ` and ${r.data.photosDeleted} photo(s)` : '';
    setMsg(r.ok && r.data?.ok ? { ok: true, text: `Recycle bin emptied permanently (${r.data.count} item(s)${phText} deleted).` } : { ok: false, text: r.data?.error || 'Could not delete.' });
    setBusy(null); setAsking(null);
    load();
  };

  const recoverSelected = async () => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    setBusy('selected'); setMsg(null);
    const r = await api('/api/ops/trash/recover-selected', 'POST', { ids });
    setMsg(r.ok && r.data?.ok ? { ok: true, text: `${r.data.count} selected item(s) restored to the shop.` } : { ok: false, text: r.data?.error || 'Could not restore selected items.' });
    setSelectedIds(new Set());
    setSelectMode(false);
    setBusy(null);
    load();
  };

  const purgeSelected = async () => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    setBusy('selected'); setMsg(null);
    const r = await api('/api/ops/trash/purge-selected', 'POST', { ids });
    const phText = r.data?.photosDeleted ? ` and ${r.data.photosDeleted} photo(s)` : '';
    setMsg(r.ok && r.data?.ok ? { ok: true, text: `${r.data.count} item(s)${phText} deleted permanently.` } : { ok: false, text: r.data?.error || 'Could not delete selected items.' });
    setSelectedIds(new Set());
    setSelectMode(false);
    setAsking(null);
    setBusy(null);
    load();
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const confirmBtns = (onYes: () => void, label: string) => (
    <div className="flex items-center gap-1.5 shrink-0">
      <button type="button" disabled={!!busy} onClick={onYes} data-testid="bin-confirm" className="min-h-[36px] px-3 rounded-lg text-[11px] font-extrabold bg-red-600 hover:bg-red-700 text-white disabled:opacity-60 transition-colors duration-150 cursor-pointer">{label}</button>
      <button type="button" disabled={!!busy} onClick={() => setAsking(null)} className="min-h-[36px] px-3 rounded-lg text-[11px] font-extrabold border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors duration-150 cursor-pointer">Cancel</button>
    </div>
  );

  const allBar = (
    asking === 'all'
      ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-2.5">
          <span className="text-[11px] font-bold text-red-700 dark:text-red-300">Permanently delete all {waiting.length} items? This cannot be undone.</span>
          {confirmBtns(purgeAll, 'Delete forever')}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={!!busy} onClick={recoverAll} data-testid="bin-restore-all" className="min-h-[40px] rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 transition-colors duration-150 cursor-pointer">Restore all</button>
          <button type="button" disabled={!!busy} onClick={() => setAsking('all')} data-testid="bin-delete-all" className="min-h-[40px] rounded-xl text-xs font-extrabold border border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 transition-colors duration-150 cursor-pointer">Empty bin</button>
        </div>
      )
  );

  const counts = {
    all: waiting.length,
    product: waiting.filter((i) => i.kind === 'product').length,
    group: waiting.filter((i) => i.kind === 'group').length,
    catalog: waiting.filter((i) => i.kind === 'catalog').length
  };

  const q = searchQuery.trim().toLowerCase();
  const filteredWaiting = waiting.filter((i) => {
    if (filterKind !== 'all' && i.kind !== filterKind) return false;
    if (!q) return true;
    return [i.name, i.meta?.category, i.meta?.code, i.kind].some((v) => v && String(v).toLowerCase().includes(q));
  });

  const allFilteredSelected = filteredWaiting.length > 0 && filteredWaiting.every((i) => selectedIds.has(i.id));
  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const i of filteredWaiting) next.delete(i.id);
        return next;
      });
    } else {
      setSelectMode(true);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const i of filteredWaiting) next.add(i.id);
        return next;
      });
    }
  };

  const badge = items === null
    ? <span className={`text-[11px] font-extrabold ${loadErr ? 'text-red-600' : 'text-slate-500'}`}>{loadErr ? 'Could not load' : 'Loading…'}</span>
    : <span className={`text-[11px] font-extrabold ${unsynced ? 'text-amber-600' : 'text-slate-500'}`}>{waiting.length} item{waiting.length === 1 ? '' : 's'} · {retentionDays}-day trash{unsynced ? ' · syncing…' : ''}{loadErr ? ' · could not refresh' : ''}</span>;
  const SHORT = 4;

  return (
    <>
      <Section title="Recycle bin" icon={<Trash2 size={15} />} accent="rose" defaultOpen badge={badge}>
        {loadErr && (
          <div data-testid="bin-load-error" className="flex items-center justify-between gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-2.5">
            <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">{loadErr} {items ? 'Showing saved list.' : 'Trying again…'}</span>
            <button type="button" onClick={load} disabled={loading} data-testid="bin-retry" className="min-h-[36px] px-3 rounded-lg text-[11px] font-extrabold bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-60 cursor-pointer shrink-0">{loading ? 'Trying…' : 'Try again'}</button>
          </div>
        )}
        {items === null && !loadErr && (
          <ListRowsSkeleton rows={3} withThumb testId="bin-loading" label="Loading recycle bin" />
        )}
        {msg && <p className={`text-[11px] font-semibold ${msg.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'}`}>{msg.ok ? '✓ ' : '✕ '}{msg.text}</p>}
        <p className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          <Clock size={12} className="shrink-0 text-slate-400" />
          <span>Deleted items stay {retentionDays} days before permanent removal. Deleting here removes them forever.</span>
        </p>
        {items !== null && waiting.length === 0 && <p className="text-[11px] text-slate-400 py-1">The recycle bin is empty.</p>}
        {waiting.length > 0 && (
          <button type="button" onClick={() => setGallery(true)} data-testid="bin-viewall" className="w-full min-h-[42px] rounded-xl text-xs font-extrabold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-900 flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer">
            <LayoutDashboard size={14} /> Open Recycle Bin ({waiting.length})
          </button>
        )}
        {waiting.length > 1 && allBar}
        {waiting.slice(0, SHORT).map((i) => (
          <div key={i.id} data-testid="bin-row" className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 bg-white dark:bg-slate-900 flex items-center gap-3">
            <div className="w-12 h-12 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 flex items-center justify-center">
              <BinPicture i={i} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{i.name}</p>
              <p className={`text-[11px] truncate ${(i.daysLeft ?? 30) <= 5 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-500 dark:text-slate-400'}`}>
                {binKindLabel(i)} · {daysBadgeText(i)}
              </p>
            </div>
            {asking === i.id ? confirmBtns(() => purge(i), 'Delete forever') : (
              <div className="flex items-center gap-1.5 shrink-0">
                <button type="button" disabled={!!busy} onClick={() => recover(i)} aria-label={`Restore ${i.name}`} title="Restore" className="h-10 w-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center disabled:opacity-60 transition-colors duration-150 cursor-pointer">
                  {busy === i.id ? <RefreshCw size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                </button>
                <button type="button" disabled={!!busy} onClick={() => setAsking(i.id)} aria-label={`Delete ${i.name}`} title="Delete permanently" data-testid="bin-delete" className="h-10 w-10 rounded-xl border border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center disabled:opacity-60 transition-colors duration-150 cursor-pointer">
                  <Trash2 size={14} />
                </button>
              </div>
            )}
          </div>
        ))}
        {waiting.length > SHORT && <p className="text-[11px] text-slate-500 text-center">+ {waiting.length - SHORT} more items inside the Recycle Bin.</p>}
      </Section>

      {gallery && typeof document !== 'undefined' && createPortal(
        <div data-testid="bin-gallery" role="dialog" aria-modal="true" aria-label="Recycle bin" onClick={() => { setGallery(false); setAsking(null); }} className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div onClick={(e) => e.stopPropagation()} className="w-full sm:max-w-5xl h-[94vh] sm:h-[90vh] bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden relative">
            {/* Gallery Header */}
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <span className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0"><Trash2 size={18} /></span>
              <div className="min-w-0 flex-1">
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white leading-tight">Recycle bin</h2>
                <p className="text-[11px] text-slate-500 truncate">
                  {waiting.length} deleted item{waiting.length === 1 ? '' : 's'} · {retentionDays}-day retention{unsynced ? ' · syncing…' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (selectMode) { setSelectMode(false); setSelectedIds(new Set()); setAsking(null); }
                  else setSelectMode(true);
                }}
                className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold border transition-colors duration-150 cursor-pointer flex items-center gap-1.5 ${
                  selectMode
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <CheckSquare size={14} />
                <span>{selectMode ? 'Done' : 'Select'}</span>
              </button>
              <button type="button" onClick={() => { setGallery(false); setAsking(null); }} data-testid="bin-gallery-close" aria-label="Close" className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 transition-colors duration-150 cursor-pointer shrink-0">
                <X size={18} />
              </button>
            </div>

            {/* Retention Strip, Search & Segmented Filter Tabs */}
            <div className="px-4 py-3 space-y-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0 bg-slate-50/70 dark:bg-slate-950/40">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="flex items-center gap-1.5">
                  <Clock size={13} className="text-slate-400 shrink-0" />
                  Items are permanently deleted after {retentionDays} days, or immediately when deleted here.
                </span>
                {filteredWaiting.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleSelectAllFiltered}
                    className="text-xs font-extrabold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    {allFilteredSelected ? 'Deselect all' : `Select all (${filteredWaiting.length})`}
                  </button>
                )}
              </div>

              {msg && (
                <p className={`text-xs font-semibold ${msg.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'}`}>
                  {msg.ok ? '✓ ' : '✕ '}{msg.text}
                </p>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search deleted items, category, or code…"
                    className="w-full h-10 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                  />
                </div>
                <div ref={filterTabsNavRef} className="flex items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {([
                    { id: 'all', label: `All (${counts.all})` },
                    { id: 'product', label: `Products (${counts.product})` },
                    { id: 'group', label: `Groups (${counts.group})` },
                    { id: 'catalog', label: `Catalogs (${counts.catalog})` }
                  ] as const).filter((tab) => tab.id === 'all' || counts[tab.id] > 0).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      data-cat-active={filterKind === tab.id ? 'true' : undefined}
                      onClick={() => setFilterKind(tab.id)}
                      className={`shrink-0 min-h-[40px] px-3 rounded-xl text-xs font-bold whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                        filterKind === tab.id
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {!selectMode && allBar}
            </div>

            {/* Gallery Grid */}
            <div className="flex-1 overflow-y-auto p-4 pb-24">
              {filteredWaiting.length === 0 ? (
                <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center gap-2 text-slate-400">
                  <Trash2 size={28} />
                  <p className="text-sm font-bold text-slate-600 dark:text-slate-300">No matching deleted items</p>
                  <p className="text-xs">Try clearing your search or switching tabs.</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                  {filteredWaiting.map((i) => {
                    const isSelected = selectedIds.has(i.id);
                    const lowDays = (i.daysLeft ?? 30) <= 5;
                    return (
                      <div
                        key={i.id}
                        data-testid="bin-card"
                        className={`rounded-xl border bg-white dark:bg-slate-900 overflow-hidden flex flex-col transition-all duration-150 ${
                          isSelected
                            ? 'border-rose-500 ring-2 ring-rose-500/30 shadow-sm'
                            : 'border-slate-200 dark:border-slate-800 shadow-xs'
                        }`}
                      >
                        <div
                          onClick={() => {
                            if (selectMode) toggleSelect(i.id);
                            else { setPreviewItem(i); setPreviewIdx(0); }
                          }}
                          className="aspect-square bg-slate-100 dark:bg-slate-800 relative cursor-pointer group overflow-hidden"
                        >
                          <BinPicture i={i} big />
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-2.5 pt-6 pb-2 flex items-center justify-between gap-2 text-[11px] font-bold text-white">
                            <span className={lowDays ? 'text-amber-300' : 'text-white/95'}>{daysBadgeText(i)}</span>
                            <span className="text-white/80 tabular-nums">{i.kind === 'product' ? '1 item' : `${i.count}`}</span>
                          </div>
                          <button
                            type="button"
                            aria-label={isSelected ? `Deselect ${i.name}` : `Select ${i.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!selectMode) setSelectMode(true);
                              toggleSelect(i.id);
                            }}
                            className={`absolute top-2 left-2 w-7 h-7 rounded-full flex items-center justify-center transition-all duration-150 cursor-pointer ${
                              isSelected
                                ? 'bg-rose-600 text-white shadow-md scale-105'
                                : selectMode
                                ? 'bg-black/45 border-2 border-white text-transparent'
                                : 'bg-black/35 border border-white/75 text-transparent opacity-0 group-hover:opacity-100 sm:focus:opacity-100'
                            }`}
                          >
                            <Check size={14} strokeWidth={3} />
                          </button>
                        </div>

                        <div className="p-2.5 flex-1 flex flex-col gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-black text-slate-900 dark:text-white truncate" title={i.name}>{i.name}</p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">{formatBinMeta(i)}</p>
                          </div>

                          {!selectMode && (
                            asking === i.id ? (
                              <div className="space-y-1.5 mt-auto">
                                <p className="text-[11px] font-bold text-red-700 dark:text-red-300">Delete permanently? Unused photos will also be erased.</p>
                                {confirmBtns(() => purge(i), 'Delete forever')}
                              </div>
                            ) : (
                              <div className="grid grid-cols-2 gap-1.5 mt-auto">
                                <button type="button" disabled={!!busy} onClick={() => recover(i)} data-testid="bin-card-restore" className="min-h-[38px] rounded-lg text-[11px] font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 transition-colors duration-150 cursor-pointer flex items-center justify-center gap-1">
                                  {busy === i.id ? <RefreshCw size={12} className="animate-spin" /> : <RotateCcw size={12} />} Restore
                                </button>
                                <button type="button" disabled={!!busy} onClick={() => setAsking(i.id)} data-testid="bin-card-delete" className="min-h-[38px] rounded-lg text-[11px] font-extrabold border border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 transition-colors duration-150 cursor-pointer flex items-center justify-center gap-1">
                                  <Trash2 size={12} /> Delete
                                </button>
                              </div>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Sticky Bottom Multi-Select Action Bar (bounded height, Gallery style) */}
            {selectedIds.size > 0 && (
              <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-lg">
                <span className="text-xs font-black text-slate-900 dark:text-white">
                  {selectedIds.size} selected
                </span>
                {asking === 'selected' ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-red-600 dark:text-red-400">Delete {selectedIds.size} forever?</span>
                    {confirmBtns(purgeSelected, 'Yes, delete forever')}
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <button type="button" disabled={!!busy} onClick={recoverSelected} className="min-h-[40px] px-4 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 transition-colors duration-150 cursor-pointer flex items-center gap-1.5">
                      <RotateCcw size={13} /> Restore ({selectedIds.size})
                    </button>
                    <button type="button" disabled={!!busy} onClick={() => setAsking('selected')} className="min-h-[40px] px-4 rounded-xl text-xs font-extrabold bg-red-600 hover:bg-red-700 text-white disabled:opacity-60 transition-colors duration-150 cursor-pointer flex items-center gap-1.5">
                      <Trash2 size={13} /> Delete forever ({selectedIds.size})
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Gallery Detail Preview Overlay */}
            {previewItem && (
              <div
                onClick={() => setPreviewItem(null)}
                className="absolute inset-0 z-20 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col max-h-[86vh]"
                >
                  <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <div className="min-w-0">
                      <h3 className="text-sm font-black text-slate-900 dark:text-white truncate">{previewItem.name}</h3>
                      <p className="text-[11px] text-slate-500">{binKindLabel(previewItem)} · {daysBadgeText(previewItem)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreviewItem(null)}
                      aria-label="Close preview"
                      className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <div className="relative bg-slate-950 aspect-square max-h-[48vh] w-full flex items-center justify-center overflow-hidden">
                    {Array.isArray(previewItem.photos) && previewItem.photos.length > 0 ? (
                      <>
                        <BinImage
                          src={previewItem.photos[Math.min(previewIdx, previewItem.photos.length - 1)]}
                          alt={previewItem.name}
                          iconSize={36}
                          className="w-full h-full object-contain"
                        />
                        {previewItem.photos.length > 1 && (
                          <>
                            <button
                              type="button"
                              aria-label="Previous photo"
                              onClick={() => setPreviewIdx((p) => (p - 1 + previewItem.photos.length) % previewItem.photos.length)}
                              className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 text-white flex items-center justify-center cursor-pointer"
                            >
                              <ChevronLeft size={18} />
                            </button>
                            <button
                              type="button"
                              aria-label="Next photo"
                              onClick={() => setPreviewIdx((p) => (p + 1) % previewItem.photos.length)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 text-white flex items-center justify-center cursor-pointer"
                            >
                              <ChevronRight size={18} />
                            </button>
                          </>
                        )}
                      </>
                    ) : (
                      <Trash2 size={42} className="text-slate-600" />
                    )}
                  </div>

                  <div className="p-4 space-y-3">
                    <p className="text-xs text-slate-600 dark:text-slate-300">{formatBinMeta(previewItem)}</p>
                    {asking === previewItem.id ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-2.5">
                        <span className="text-xs font-bold text-red-700 dark:text-red-300">Permanently erase? Cannot be recovered.</span>
                        {confirmBtns(() => purge(previewItem), 'Delete forever')}
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" disabled={!!busy} onClick={() => recover(previewItem)} className="min-h-[42px] rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 cursor-pointer flex items-center justify-center gap-1.5">
                          <RotateCcw size={14} /> Restore to shop
                        </button>
                        <button type="button" disabled={!!busy} onClick={() => setAsking(previewItem.id)} className="min-h-[42px] rounded-xl text-xs font-extrabold border border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-1.5">
                          <Trash2 size={14} /> Delete permanently
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      , document.body)}
    </>
  );
};

export const OperationsCenterModal: React.FC<{ initialOpen?: boolean }> = ({ initialOpen = false }) => {
  const [open, setOpen] = useState(Boolean(initialOpen));
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [compare, setCompare] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [withCatalog, setWithCatalog] = useState(true);
  const [withCreds, setWithCreds] = useState(false);
  const [asking3, setAsking3] = useState(false);
  const [restoreFrom, setRestoreFrom] = useState(''); // '' = the cloud copy, otherwise a backup file name
  const [asking4, setAsking4] = useState(false);
  const timer = useRef<number | null>(null);

  const closeModal = useCallback(() => {
    setOpen(false);
    window.dispatchEvent(new Event('np-ops-updated'));
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const r = await api('/api/ops/center');
      if (r.ok) {
        setData(r.data);
        setErr(null);
        window.dispatchEvent(new CustomEvent('np-ops-updated', { detail: { level: computeEffectiveLevel(r.data) } }));
      } else {
        setErr(r.status === 401 || r.status === 403 ? 'Please sign in as the owner to see this page.' : 'Could not load the Operations Center (' + r.status + ').');
      }
    } catch { setErr('Could not reach the server.'); }
    setLoading(false);
  }, []);

  useEffect(() => {
    const onOpen = () => { setOpen(true); setResults({}); setPreview(null); setCompare(null); setAsking3(false); setAsking4(false); };
    const onCloseAll = () => setOpen(false);
    window.addEventListener(OPEN_EVENT, onOpen);
    window.addEventListener(CLOSE_ALL_OWNER_TOOLS_EVENT, onCloseAll);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen);
      window.removeEventListener(CLOSE_ALL_OWNER_TOOLS_EVENT, onCloseAll);
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    load();
    timer.current = window.setInterval(() => load(true), 30_000);
    return () => { if (timer.current) window.clearInterval(timer.current); };
  }, [open, load]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') closeModal(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, closeModal]);

  const [tab, setTabState] = useState<TabId>(readTab);
  const setTab = (t: TabId) => { setTabState(t); try { sessionStorage.setItem(TAB_KEY, t); } catch { /* ignore */ } };
  const [headSignal, setHeadSignal] = useState(0);
  const [headState, setHeadState] = useState<{ running: boolean; percent: number }>({ running: false, percent: 0 });
  const sheet = useSheetSwipeGesture({ onClose: closeModal, isOpen: open });
  if (!open) return null;

  const run = async (key: string, path: string, method: string, body: unknown, describe: (d: any) => string) => {
    setBusy(key);
    const r = await api(path, method, body);
    const text = r.data ? describe(r.data) : 'No answer from the server (' + r.status + ').';
    setResults((x) => ({ ...x, [key]: { ok: r.ok && r.data?.ok !== false, text } }));
    setBusy(null);
    if (r.ok) load(true);
    return r;
  };

  const checks: any[] = data?.health?.checks || [];
  const agents: any[] = data?.agents || [];
  const mgr = data?.manager;
  const level: Level = computeEffectiveLevel(data);

  const Btn: React.FC<{ k: string; label: string; onClick: () => void; tone?: 'primary' | 'plain'; icon?: React.ReactNode }> = ({ k, label, onClick, tone, icon }) => (
    <button
      type="button" disabled={!!busy} onClick={onClick}
      className={`min-h-10 py-1.5 px-3 rounded-lg text-[11px] sm:text-xs font-extrabold flex items-center justify-center gap-1.5 active:scale-[0.97] transition disabled:opacity-60 cursor-pointer ${tone === 'primary' ? 'bg-[#005a63] hover:bg-[#00464d] text-white' : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
    >
      {busy === k ? <RefreshCw size={13} className="animate-spin" /> : icon}<span className="min-w-0 text-center leading-tight">{label}</span>
    </button>
  );
  const Res: React.FC<{ k: string }> = ({ k }) => results[k]
    ? <p className={`text-[11px] font-semibold ${results[k].ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'}`}>{results[k].ok ? '✓ ' : '✕ '}{results[k].text}</p>
    : null;

  const cloudPaused: string | null = data?.jobs?.cloudPaused || null;
  const lossSuspected = !!data?.database?.loss?.suspected;
  const emailTile = data?.email?.provider;
  const b = data?.backup;

  return (
    <div onClick={closeModal} className={`fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/75 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto cursor-pointer animate-in fade-in duration-150 ${sheet.backdropFullScreenClass}`} role="dialog" aria-modal="true" aria-label="Operations Center">
      <div ref={sheet.sheetRef} style={sheet.sheetStyle} onClick={(e) => e.stopPropagation()} className={`relative w-full max-w-2xl bg-slate-50 dark:bg-slate-950 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col max-h-[96vh] overflow-hidden cursor-default ${sheet.dialogFullScreenClass}`}>
        <SheetGrabHandle
          isFullScreen={sheet.isFullScreen}
          onToggleFullScreen={sheet.toggleFullScreen}
          gestureHint={sheet.gestureHint}
          className="bg-white dark:bg-slate-900"
        />
        {/* Header */}
        <div data-sheet-drag-zone="true" className="shrink-0 flex items-center gap-2.5 px-3.5 pt-1 pb-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="p-2 rounded-xl bg-[#daf6ee] text-[#009b86]"><Activity size={18} /></div>
          <div className="min-w-0 flex-1">
            <h3 className="font-black text-sm sm:text-base text-slate-900 dark:text-white leading-tight">Operations Center</h3>
            <p className="text-[11px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">{data ? `Updated ${ago(data.generatedAt)}` : 'Loading…'}</p>
          </div>
          {data && <Pill level={level} />}
          <SheetFullScreenButton isFullScreen={sheet.isFullScreen} onToggle={sheet.toggleFullScreen} />
          <button type="button" onClick={() => load()} aria-label="Refresh" className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>
          <button type="button" onClick={closeModal} aria-label="Close" className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"><X size={18} /></button>
        </div>

        {/* Tabs */}
        {data && (
          <div role="tablist" aria-label="Operations Center sections" className="shrink-0 grid grid-cols-4 gap-1.5 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            {([
              { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={19} />, alert: level === 'fail' ? 'fail' : level === 'warn' ? 'warn' : null },
              { id: 'agents', label: 'Agents', icon: <Bot size={19} />, alert: agents.some((a) => a.level === 'fail') ? 'fail' : agents.some((a) => a.level === 'warn') ? 'warn' : null },
              { id: 'data', label: 'Backups', icon: <Database size={19} />, alert: lossSuspected || cloudPaused ? 'fail' : lv(checks, 'Backup', 'Cloud copy', 'Data checks') !== 'ok' ? 'warn' : null },
              { id: 'health', label: 'Health', icon: <Activity size={19} />, alert: data.health.level === 'fail' ? 'fail' : data.health.level === 'warn' || data.security.alerts.length ? 'warn' : null }
            ] as Array<{ id: TabId; label: string; icon: React.ReactNode; alert: 'fail' | 'warn' | null }>).map((t) => (
              <button key={t.id} type="button" role="tab" id={`ops-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`ops-pane-${t.id}`} onClick={() => setTab(t.id)}
                className={`relative h-14 px-1 rounded-xl text-[11px] sm:text-xs font-black flex flex-col items-center justify-center gap-0.5 cursor-pointer transition active:scale-[0.97] ${tab === t.id ? 'bg-[#005a63] text-white shadow-md' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
                {t.icon}<span className="leading-none">{t.label}</span>
                {t.alert && <span aria-label={t.alert === 'fail' ? 'problem' : 'warning'} className={`absolute top-1.5 right-2 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-slate-900 ${t.alert === 'fail' ? 'bg-red-500' : 'bg-amber-500'}`} />}
              </button>
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
          {err && <div className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/30 dark:border-red-900 text-red-700 dark:text-red-300 text-xs font-bold p-3">{err}</div>}

          {!data && !err && (
            <div className="space-y-3 animate-pulse" aria-label="Loading">
              <div className="h-20 rounded-xl bg-slate-200 dark:bg-slate-800" />
              <div className="grid grid-cols-2 gap-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-16 rounded-xl bg-slate-200 dark:bg-slate-800" />)}</div>
            </div>
          )}

          {data && (<>
            <div role="tabpanel" id="ops-pane-overview" aria-labelledby="ops-tab-overview" className={tab === 'overview' ? 'space-y-3' : 'hidden'}>
            {/* Shop status */}
            <div className={`rounded-xl border p-3 ${LEVEL[level].card}`}>
              <div className="flex items-start gap-2">
                <span className="mt-0.5 shrink-0"><Icon level={level} size={18} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400">Operations Manager</p>
                  <p className={`text-xs sm:text-sm font-black leading-snug ${LEVEL[level].text}`}>{mgr.summary}</p>
                </div>
              </div>
              {mgr.needsAttention?.length > 0 && <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-300"><b>Needs a look:</b> {mgr.needsAttention.join(' · ')}</p>}
              {mgr.pendingApprovals?.map((t: string) => <p key={t} className="mt-1.5 text-[11px] font-bold text-red-700 dark:text-red-300">⚠ {t}</p>)}
            </div>

            <HeadAgentPanel signal={headSignal} onState={setHeadState} onDone={() => load()} />
            <PushKeysCard />

            <SubTitle hint="Tap a tile to see its details.">At a glance</SubTitle>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <Tile icon={<Activity size={12} />} label="System health" level={data.health.level} value={data.health.level === 'ok' ? 'All checks pass' : `${checks.filter((c) => c.level !== 'ok').length} check(s) need a look`} onGo={() => setTab('health')} />
              <Tile icon={<Database size={12} />} label="Database" level={lv(checks, 'Data checks', 'Possible data loss', 'Cloud copy')} value={`${data.database.counts.customers} customers · ${data.database.counts.orders} orders${data.database.dataChecks ? ` · ${data.database.dataChecks.counts.error + data.database.dataChecks.counts.warn} issues` : ''}`} onGo={() => setTab('data')} />
              <Tile icon={<HardDrive size={12} />} label="Storage" level={lv(checks, 'Data folder size') === 'ok' && !data.storage.growthAlert ? 'ok' : 'warn'} value={`${data.storage.megabytes} MB used${data.storage.growthAlert ? ' · growing fast' : ''}`} onGo={() => setTab('data')} />
              <Tile icon={<Cloud size={12} />} label="Last backup" level={lv(checks, 'Backup')} value={b?.last ? `${ago(b.last.at)}${b.last.verified ? ' · tested' : ''}` : 'No backup yet'} onGo={() => setTab('data')} />
              <Tile icon={<Mail size={12} />} label="E-mail" level={lv(checks, 'E-mail provider', 'E-mail queue')} value={`${String(emailTile?.state || 'unknown').replace('_', ' ')} · ${data.email.counts.sent24h} sent today`} onGo={() => setTab('health')} />
              <Tile icon={<Wrench size={12} />} label="Failed jobs" level={data.jobs.safeMode ? 'fail' : data.jobs.failedMail || data.jobs.cloudSyncError ? 'warn' : 'ok'} value={data.jobs.safeMode ? 'Paused (safe mode)' : `${data.jobs.failedMail} mail · ${data.jobs.cloudSyncFailures} sync`} onGo={() => setTab('health')} />
              <Tile icon={<Gauge size={12} />} label="Speed (10 min)" level={agents.find((a) => a.id === 7)?.level || 'ok'} value={data.api.requests ? `${data.api.p50Ms} ms typical · ${data.api.errorRatePercent}% errors` : 'No traffic yet'} onGo={() => setTab('health')} />
              <Tile icon={<Bug size={12} />} label="Crashes (24 h)" level={lv(checks, 'Crashes (last 10 min)', 'Crash loop guard')} value={`${data.crashes.last24h} crash(es) · ${data.errors.browser24h} browser errors`} onGo={() => setTab('health')} />
              <Tile icon={<Shield size={12} />} label="Security" level={lv(checks, 'Security')} value={data.security.alerts[0] ? 'Alert: see below' : `${data.security.last24h['login-failed']} failed log-ins today`} onGo={() => setTab('health')} />
            </div>

            {/* Quick actions, in two groups */}
            <Section title="Quick actions" icon={<Wrench size={16} />} defaultOpen accent="teal" badge={<span className="text-[11px] font-bold text-slate-400">nothing is removed</span>}>
              <SubTitle hint="Make and test copies of the shop data.">Backups</SubTitle>
              <div className="grid grid-cols-2 gap-2">
                <Btn k="backup" tone="primary" icon={<Database size={13} />} label="Back up now" onClick={() => run('backup', '/api/ops/backup/run', 'POST', {}, (d) => d.verified ? `Backup saved and test-restored (${d.counts.customers} customers, ${d.counts.orders} orders)${d.savedToCloud ? ', also in the cloud' : ', local only'}.` : 'The backup was made but FAILED its restore test.')} />
                <Btn k="verify" icon={<CheckCircle2 size={13} />} label="Test latest backup" onClick={() => run('verify', '/api/ops/backup/verify', 'POST', {}, (d) => d.ok ? 'The latest backup restores correctly.' : d.error || 'The backup test FAILED: ' + (d.checks || []).filter((c: any) => !c.ok).map((c: any) => c.name).join(', '))} />
                <Btn k="sync" icon={<Cloud size={13} />} label="Copy to cloud now" onClick={() => run('sync', '/api/ops/mirror/sync', 'POST', {}, (d) => d.ok ? `Cloud copy is up to date (${d.wrote} record(s) written).` : d.error || 'Not copied.')} />
                <Btn k="compare" icon={<Search size={13} />} label="Compare with cloud" onClick={async () => { setBusy('compare'); const r = await api('/api/ops/durable?compare=1'); setCompare(r.data?.durable?.comparison || { error: 'No answer' }); setBusy(null); }} />
              </div>
              {['backup', 'verify', 'sync'].map((k) => <Res key={k} k={k} />)}
              {compare && (
                <div className="rounded-lg bg-slate-100 dark:bg-slate-800 p-2 text-[11px] font-semibold">
                  {compare.error ? <span className="text-red-600">{compare.error}</span> : (<>
                    <p>Customers: {compare.customers.local} here · {compare.customers.cloud} in the cloud · {compare.customers.missingInCloud} missing in the cloud</p>
                    <p>Orders: {compare.orders.local} here · {compare.orders.cloud} in the cloud · {compare.orders.missingInCloud} missing in the cloud</p>
                    <p className={compare.inSync ? 'text-emerald-600' : 'text-amber-600'}>{compare.inSync ? '✓ In sync' : compare.cloudEmpty ? 'The cloud copy is still empty.' : 'Not in sync yet.'}</p>
                  </>)}
                </div>
              )}
              <SubTitle hint="Look for problems and fix the safe ones.">Check and repair</SubTitle>
              <div className="grid grid-cols-2 gap-2">
                <Btn k="scan" icon={<Search size={13} />} label="Check my data" onClick={() => run('scan', '/api/ops/data-check', 'POST', {}, (d) => `${d.customers} customers and ${d.orders} orders checked: ${d.counts.error} errors, ${d.counts.warn} warnings. Nothing was changed.`)} />
                <Btn k="recover" icon={<ShieldCheck size={13} />} label="Run safe recovery" onClick={() => run('recover', '/api/ops/recovery/run', 'POST', {}, (d) => (d.steps || []).map((s: any) => `${s.ok ? '✓' : '✕'} ${s.step}: ${s.detail}`).join('  '))} />
                <Btn k="retry" icon={<Mail size={13} />} label="Retry failed e-mails" onClick={() => run('retry', '/api/ops/email/retry-failed', 'POST', {}, (d) => `${d.requeued} e-mail(s) put back in the queue.`)} />
                {data.jobs.safeMode && <Btn k="safe" icon={<RotateCcw size={13} />} label="End safe mode" onClick={() => run('safe', '/api/ops/safe-mode/clear', 'POST', {}, () => 'Safe mode ended. Background jobs run again.')} />}
              </div>
              {['scan', 'recover', 'retry', 'safe'].map((k) => <Res key={k} k={k} />)}
            </Section>
            </div>

            <div role="tabpanel" id="ops-pane-agents" aria-labelledby="ops-tab-agents" className={tab === 'agents' ? 'space-y-3' : 'hidden'}>
            <RepairPanel />
            {/* Specialists */}
            <Section title="The 12 specialists" icon={<Bot size={16} />} defaultOpen accent="violet" badge={<span className="text-[11px] font-bold text-slate-400">{agents.filter((a) => a.level === 'ok').length} of 12 OK</span>}>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Each has one fixed job and can only read or run safe actions. None can delete data or change passwords.</p>
              <ul className="space-y-1.5">
                {agents.map((a) => (
                  <li key={a.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2">
                    <div className="flex items-center gap-1.5"><Icon level={a.level} /><span className="font-extrabold text-slate-800 dark:text-slate-100 flex-1">{a.id}. {a.name}</span><span className="text-[11px] font-bold text-slate-400 whitespace-nowrap">{a.can}</span></div>
                    <p className="mt-0.5 font-semibold">{a.summary}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">{a.job}{a.lastAction ? ` · Last: ${a.lastAction}` : ''}</p>
                  </li>
                ))}
              </ul>
            </Section>
            </div>

            <div role="tabpanel" id="ops-pane-data" aria-labelledby="ops-tab-data" className={tab === 'data' ? 'space-y-3' : 'hidden'}>
            {(() => {
              const dc = data?.database?.dataChecks;
              const issues: Array<{ kind: string; severity: 'info' | 'warn' | 'error'; id: string; detail: string }> = dc?.issues || [];
              const errCount = Number(dc?.counts?.error || 0);
              const warnCount = Number(dc?.counts?.warn || 0);
              const dcLevel: Level = errCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'ok';
              return (
                <Section
                  title="Database checks & auto-repair"
                  icon={<Database size={16} />}
                  accent="emerald"
                  defaultOpen={errCount + warnCount > 0}
                  badge={<Pill level={dcLevel} />}
                >
                  <p className="font-semibold">
                    {data.database.counts.customers} customers · {data.database.counts.orders} orders ·{' '}
                    {dc ? `${errCount} error(s), ${warnCount} warning(s)` : 'scan pending'}
                  </p>
                  {issues.length > 0 ? (
                    <ul className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                      {issues.slice(0, 30).map((iss, idx) => (
                        <li
                          key={`${iss.kind}-${iss.id}-${idx}`}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] flex items-start gap-2 ${
                            iss.severity === 'error'
                              ? 'border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-red-800 dark:text-red-200'
                              : iss.severity === 'warn'
                                ? 'border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="font-mono font-bold shrink-0">{iss.id}</span>
                          <span className="min-w-0 flex-1">
                            <b>{iss.kind}:</b> {iss.detail}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold">
                      No mismatched order totals, missing fields, or duplicate IDs detected.
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-2 pt-0.5">
                    <Btn
                      k="dataScan"
                      icon={<Search size={13} />}
                      label="Check data now"
                      onClick={() => run('dataScan', '/api/ops/data-check', 'POST', {}, (d) => `${d.customers} customers and ${d.orders} orders scanned: ${d.counts.error} error(s), ${d.counts.warn} warning(s).`)}
                    />
                    <Btn
                      k="dataHeal"
                      tone="primary"
                      icon={<ShieldCheck size={13} />}
                      label="Auto-fix safe issues"
                      onClick={() =>
                        run('dataHeal', '/api/ops/data-heal', 'POST', {}, (d) => {
                          const healed = Number(d.healedRecords || 0);
                          return healed > 0
                            ? `Repaired ${d.healedOrders || 0} order(s) and ${d.healedCustomers || 0} customer(s)${d.repriced ? ', repriced open orders' : ''}. Remaining: ${d.scanErrors || 0} error(s), ${d.scanWarnings || 0} warning(s).`
                            : `Checked ${d.scan?.customers ?? data.database.counts.customers} customers & ${d.scan?.orders ?? data.database.counts.orders} orders (${d.scanErrors || 0} error(s), ${d.scanWarnings || 0} warning(s) left).`;
                        })
                      }
                    />
                  </div>
                  <Res k="dataScan" />
                  <Res k="dataHeal" />
                </Section>
              );
            })()}
            <RecycleBin />
            <PaymentsStatusCard /> {/* [payments] */}
            <Section title="Restore and overwrite" icon={<History size={16} />} accent="amber" defaultOpen={lossSuspected || !!cloudPaused}
              badge={(lossSuspected || cloudPaused) ? <Pill level="fail" /> : <span className="text-[11px] font-bold text-slate-400">needs your approval</span>}>
              {lossSuspected && <p className="font-bold text-red-700 dark:text-red-300">{data.database.loss.note}</p>}
              {cloudPaused && <p className="font-bold text-amber-700 dark:text-amber-300">Cloud copy is paused to protect it: {cloudPaused}.</p>}
              <p>A restore only <b>adds</b> missing customers and orders. It never overwrites or deletes. The catalog and settings come back only if this shop's copy is older than the cloud one.</p>
              <p className="text-[11px] font-black text-slate-700 dark:text-slate-200">Step 1 · Choose where to restore from</p>
              <label className="block text-[11px] font-bold">Restore from
                <select value={restoreFrom} onChange={(e) => { setRestoreFrom(e.target.value); setPreview(null); setAsking3(false); }} className="mt-1 w-full h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs">
                  <option value="">The cloud copy (latest)</option>
                  {(b?.local || []).map((f: any) => <option key={f.name} value={f.name}>Backup file: {f.name}</option>)}
                </select>
              </label>
              <p className="text-[11px] font-black text-slate-700 dark:text-slate-200">Step 2 · Preview (changes nothing)</p>
              <Btn k="preview" icon={<Search size={13} />} label="Preview what a restore would do" onClick={async () => { setBusy('preview'); const r = await api('/api/ops/restore/preview' + (restoreFrom ? '?backup=' + encodeURIComponent(restoreFrom) : '')); setPreview(r.data || { ok: false, error: 'No answer' }); setBusy(null); }} />
              {preview && (preview.ok === false
                ? <p className="text-red-600 font-semibold">{preview.error}</p>
                : <div className="rounded-lg bg-slate-100 dark:bg-slate-800 p-2.5 space-y-1.5">
                    <p className="font-bold">A restore would add {preview.willAddCustomers} customer(s) and {preview.willAddOrders} order(s).</p>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={withCatalog} onChange={(e) => setWithCatalog(e.target.checked)} disabled={!preview.catalogReplaceable && !preview.settingsReplaceable} /> Also restore the product catalog and settings {(!preview.catalogReplaceable && !preview.settingsReplaceable) ? '(not needed: this shop is newer)' : ''}</label>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={withCreds} onChange={(e) => setWithCreds(e.target.checked)} disabled={!preview.credentialsRestorable} /> Also restore owner and manager passwords {preview.credentialsRestorable ? '' : '(not needed: passwords are already set)'}</label>
                    {asking3 ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-red-700 dark:text-red-300">Restore now?</span>
                        <div className="flex gap-1.5">
                          <button type="button" disabled={!!busy} data-testid="restore-confirm" onClick={async () => { setAsking3(false); await run('restore', '/api/ops/restore/approve', 'POST', { includeCatalog: withCatalog, includeCredentials: withCreds, ...(restoreFrom ? { backup: restoreFrom } : {}) }, (d) => d.ok ? `Restored: ${d.customersAdded} customers, ${d.ordersAdded} orders${d.catalogRestored ? ', catalog' : ''}${d.settingsRestored ? ', settings' : ''}${d.credentialsRestored ? ', passwords' : ''}${d.photosRestored ? `, ${d.photosRestored} photos` : ''}.` : d.error || 'Restore failed.'); }} className="h-9 px-3 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer">Yes, restore</button>
                          <button type="button" onClick={() => setAsking3(false)} className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-extrabold text-slate-600 dark:text-slate-300 cursor-pointer">Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <button type="button" disabled={!!busy} data-testid="restore-button" onClick={() => setAsking3(true)} className="w-full h-9 px-3 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer">Restore</button>
                    )}
                  </div>)}
              <Res k="restore" />
              {cloudPaused && (
                <div className="rounded-lg border border-amber-300 dark:border-amber-800 p-2.5 space-y-1.5">
                  <p className="font-bold text-amber-800 dark:text-amber-300">Replace the cloud copy with what is in this shop?</p>
                  <p>Only do this if you are sure this shop's data is the right one.</p>
                  {asking4 ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300">Replace it now?</span>
                      <div className="flex gap-1.5">
                        <button type="button" disabled={!!busy} data-testid="release-confirm" onClick={async () => { setAsking4(false); await run('release', '/api/ops/mirror/release', 'POST', {}, () => 'Approved. The cloud copy will now follow this shop.'); }} className="h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer">Yes, replace</button>
                        <button type="button" onClick={() => setAsking4(false)} className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-extrabold text-slate-600 dark:text-slate-300 cursor-pointer">Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" disabled={!!busy} onClick={() => setAsking4(true)} className="w-full h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer">Replace the cloud copy</button>
                  )}
                  <Res k="release" />
                </div>
              )}
              <p className="text-[11px] text-slate-400">Always needs your approval and is never done automatically: deleting records, changing passwords, changing orders or payments, schema changes, deploying code.</p>
            </Section>
            <Section title="Backups and storage" icon={<HardDrive size={16} />} accent="sky" badge={<span className="text-[11px] font-bold text-slate-400">{data.storage.megabytes} MB · {b.files.length} backup file(s)</span>}>
              <p>Storage: {data.storage.megabytes} MB in {data.storage.files} files{Object.keys(data.storage.byFolderMB).length ? ' (' + Object.entries(data.storage.byFolderMB).map(([k, v]) => `${k || 'data'}: ${v} MB`).join(', ') + ')' : ''}.</p>
              <p>Backups kept here: {b.files.length}{b.last ? ` · latest ${b.last.name}` : ''}. Cloud copy: {b.cloudConfigured ? 'on' : 'not set up'}.</p>
            </Section>
            <Section title="Recovery history" icon={<History size={16} />} accent="violet">
              {data.recovery.length === 0 ? <p>No recovery events yet.</p> : <ul className="space-y-1">{data.recovery.slice(0, 15).map((h: any, i: number) => <li key={i}><b>{h.action}</b> <span className="text-slate-400">({ago(h.t)}, {h.by})</span><br /><span className="break-words">{String(h.detail).slice(0, 160)}</span></li>)}</ul>}
            </Section>
            </div>

            <div role="tabpanel" id="ops-pane-health" aria-labelledby="ops-tab-health" className={tab === 'health' ? 'space-y-3' : 'hidden'}>
            <Section title="Health checks" icon={<Activity size={16} />} accent="emerald" defaultOpen={data.health.level !== 'ok'} badge={<Pill level={data.health.level} />}>
              <ul className="space-y-1.5">{[...checks].sort((x: any, y: any) => ({ fail: 0, warn: 1, ok: 2 } as any)[x.level] - ({ fail: 0, warn: 1, ok: 2 } as any)[y.level]).map((c) => (
                <li key={c.name} className="flex gap-2"><span className="mt-0.5 shrink-0"><Icon level={c.level} size={13} /></span><span><b className="text-slate-800 dark:text-slate-100">{c.name}.</b> {c.detail}</span></li>
              ))}</ul>
            </Section>

            <Section title="E-mail delivery" icon={<Mail size={16} />} accent="sky" badge={<Pill level={lv(checks, 'E-mail provider', 'E-mail queue')} />}>
              <p>Provider: <b>{String(emailTile?.state).replace('_', ' ')}</b>{emailTile?.lastSuccessAt ? ` · last mail sent ${ago(emailTile.lastSuccessAt)}` : ''}{emailTile?.lastError ? ` · last error: ${emailTile.lastError}` : ''}</p>
              <p>Waiting {data.email.counts.pending} · failed {data.email.counts.failed} · refused addresses {data.email.counts.bounced} · sent in 24 h {data.email.counts.sent24h}</p>
              {data.email.recent.length > 0 && <ul className="space-y-1">{data.email.recent.slice(0, 6).map((j: any) => <li key={j.id} className="flex justify-between gap-2"><span>{j.kind} to {j.to}</span><span className="font-bold">{j.status}{j.attempts > 1 ? ` (${j.attempts} tries)` : ''}</span></li>)}</ul>}
              {data.email.bouncedAddresses.length > 0 && <p>Refused: {data.email.bouncedAddresses.map((x: any) => x.address).join(', ')}</p>}
            </Section>

            <Section title="Crashes and errors" icon={<Bug size={16} />} accent="rose" badge={data.crashes.last24h ? <Pill level="warn" /> : undefined}>
              <p>{data.crashes.last24h} crash(es) and {data.errors.lastDay} error(s) in 24 h · {data.errors.browser24h} from customers' browsers.</p>
              {data.crashes.lastCrash && <p>Last crash: {data.crashes.lastCrash.message} ({ago(data.crashes.lastCrash.t)})</p>}
              {data.errors.recent.length === 0 ? <p>No recent errors.</p> : <ul className="space-y-1">{data.errors.recent.map((e: any, i: number) => <li key={i}><b>{e.source}</b>{e.where ? ` @ ${e.where}` : ''}: {e.message}{e.count > 1 ? ` ×${e.count}` : ''} <span className="text-slate-400">({ago(e.at)})</span></li>)}</ul>}
            </Section>

            <Section title="Security alerts" icon={<Shield size={16} />} accent="amber" badge={data.security.alerts.length ? <Pill level="warn" /> : undefined}>
              {data.security.alerts.length ? data.security.alerts.map((a: string) => <p key={a} className="font-bold text-amber-700 dark:text-amber-300">⚠ {a}</p>) : <p>No alerts.</p>}
              <p>Last 24 h: {data.security.last24h['login-failed']} failed log-ins · {data.security.last24h['blocked-ops']} refused ops requests · {data.security.last24h['rate-limited']} rate-limited · {data.security.last24h['forbidden']} forbidden.</p>
              <p className="text-[11px] text-slate-400">Only counts are kept: no IP addresses, names or passwords.</p>
            </Section>

            <Section title="Speed and server" icon={<Gauge size={16} />} accent="indigo">
              <p>Server answers (last {data.api.windowMinutes} min): {data.api.requests} requests, typical {data.api.p50Ms} ms, slow ones {data.api.p95Ms} ms, {data.api.errorRatePercent}% server errors.</p>
              {data.api.slowest.length > 0 && <ul>{data.api.slowest.slice(0, 5).map((r: any) => <li key={r.route} className="flex justify-between gap-2"><span className="truncate font-mono text-[11px]">{r.route}</span><span className="font-bold whitespace-nowrap">{r.avgMs} ms avg</span></li>)}</ul>}
              <p>Memory {data.system.memory.heapUsedMB} MB of {data.system.memory.heapLimitMB} MB · up {Math.round(data.system.uptimeSeconds / 60)} min.</p>
            </Section>
            </div>
          </>)}
        </div>

        {/* Bottom bar: the same "Fix everything" button, always in reach on a phone */}
        {data && (
          <div className="shrink-0 px-3 py-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-b-2xl">
            <button type="button" onClick={() => setHeadSignal((n) => n + 1)} disabled={headState.running}
              className="relative w-full overflow-hidden py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-90 text-white text-sm font-black flex items-center justify-center gap-2 cursor-pointer shadow-xs">
              {headState.running && <span className="absolute inset-y-0 left-0 bg-indigo-400/60 transition-[width] duration-200" style={{ width: `${headState.percent}%` }} />}
              <span className="relative flex items-center gap-2">{headState.running ? <><RefreshCw size={15} className="animate-spin" /> Fixing… {headState.percent}%</> : <><Wrench size={15} /> Fix everything</>}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
