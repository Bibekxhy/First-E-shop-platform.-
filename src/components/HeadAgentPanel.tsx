import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, Loader2, CheckCircle2, AlertTriangle, Circle, Copy, XCircle } from 'lucide-react';

interface Step { name: string; state: 'wait' | 'run' | 'ok' | 'warn' | 'fail'; note?: string }
interface Remaining { name: string; why: string; todo: string[]; owner: boolean }
interface Report { headline: string; fixed: string[]; stillNeeds: Remaining[]; notes: string[]; forClaude: string }
interface Job { id: string; state: 'running' | 'done' | 'failed'; percent: number; stage: string; by?: string; finishedAt?: string; steps: Step[]; report?: Report }
interface WatchdogInfo { enabled: boolean; active: boolean; totalTriggers: number; triggersLast24h: number; lastTriggerAt: string | null; lastReason: string | null }

const headers = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try { const t = sessionStorage.getItem('np_session_token'); if (t) h['Authorization'] = `Bearer ${t}`; } catch { /* ignore */ }
  return h;
};

/**
 * Head Agent: the owner's "Fix everything" button. Runs every safe repair, a cloud copy, a backup and a restore test,
 * with a live percentage, then explains in plain words what it fixed and what still needs the owner or Claude.
 */
export const HeadAgentPanel: React.FC<{ onDone?: () => void; signal?: number; onState?: (s: { running: boolean; percent: number }) => void }> = ({ onDone, signal = 0, onState }) => {
  const [job, setJob] = useState<Job | null>(null);
  const [shown, setShown] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  const alive = useRef(true);
  const finished = useRef(false);
  const [last, setLast] = useState<Job | null>(null);
  const [watchdog, setWatchdog] = useState<WatchdogInfo | null>(null);
  // when the screen opens, show the newest finished run (night & 24/7 auto-heal runs included)
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/ops/head/latest', { headers: headers(), credentials: 'include', cache: 'no-store' });
        const d = await r.json().catch(() => ({}));
        if (alive.current && d?.ok) {
          if (d.watchdog) setWatchdog(d.watchdog);
          if (d.job) { if (d.job.state === 'running') { setJob(d.job); poll(d.job.id); } else setLast(d.job); }
        }
      } catch { /* no earlier run to show */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => { alive.current = false; if (timer.current) window.clearTimeout(timer.current); }, []);

  // the ring glides toward the real percentage and creeps a little between updates, so it never looks frozen
  useEffect(() => {
    const target = job ? job.percent : 0;
    const t = window.setInterval(() => {
      setShown((s) => {
        if (job?.state !== 'running') return s < target ? Math.min(target, s + 3) : target;
        if (s < target) return Math.min(target, s + 1.5);
        return s < Math.min(99, target + 6) ? s + 0.15 : s;
      });
    }, 50);
    return () => window.clearInterval(t);
  }, [job?.percent, job?.state]);

  const poll = async (id: string) => {
    try {
      const r = await fetch(`/api/ops/head/${id}`, { headers: headers(), credentials: 'include', cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!alive.current) return;
      if (!r.ok || !d.ok) { setErr(d.error || (r.status === 401 ? 'You are signed out. Sign in as owner again.' : 'Could not follow the run.')); return; }
      setJob(d.job);
      if (d.job.state === 'running') { timer.current = window.setTimeout(() => poll(id), 700); return; }
      if (!finished.current) { finished.current = true; onDone?.(); }
    } catch {
      if (alive.current) timer.current = window.setTimeout(() => poll(id), 1500);
    }
  };

  const start = async () => {
    setErr(null); setJob(null); setShown(0); setCopied(false); finished.current = false;
    try {
      const r = await fetch('/api/ops/head/run', { method: 'POST', headers: headers(), credentials: 'include', body: '{}' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) { setErr(d.error || (r.status === 401 ? 'You are signed out. Sign in as owner again.' : 'Could not start.')); return; }
      setJob({ id: d.id, state: 'running', percent: 1, stage: 'Starting…', steps: [] });
      poll(d.id);
    } catch { setErr('Network error. Check the internet and try again.'); }
  };

  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    if (signal > 0) {
      if (job?.state !== 'running') void startRef.current();
      document.getElementById('head-agent-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signal]);

  const copy = async () => {
    const text = job?.report?.forClaude || '';
    try { await navigator.clipboard.writeText(text); }
    catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch { /* ignore */ } document.body.removeChild(ta); }
    setCopied(true); window.setTimeout(() => setCopied(false), 2500);
  };

  const running = job?.state === 'running';
  const pct = Math.round(Math.min(100, shown));
  useEffect(() => { onState?.({ running: !!running, percent: pct }); }, [running, pct]); // eslint-disable-line react-hooks/exhaustive-deps
  const R = 38, C = 2 * Math.PI * R;
  const rep = job?.report;
  const allGood = rep && rep.stillNeeds.length === 0;

  return (
    <div id="head-agent-panel" className="rounded-xl border border-indigo-300 dark:border-indigo-800 bg-gradient-to-br from-indigo-50 to-white dark:from-indigo-950/40 dark:to-slate-900 p-3 space-y-3">
      <style>{`@keyframes headPulse{0%,100%{opacity:.55;transform:scale(1)}50%{opacity:1;transform:scale(1.06)}}@keyframes headSpin{to{transform:rotate(360deg)}}`}</style>
      <div className="flex items-center gap-3">
        <div className="relative shrink-0" style={{ width: 92, height: 92 }}>
          <svg width="92" height="92" viewBox="0 0 92 92" aria-hidden="true" style={running ? { animation: 'headPulse 1.6s ease-in-out infinite' } : undefined}>
            <circle cx="46" cy="46" r={R} fill="none" strokeWidth="8" className="stroke-slate-200 dark:stroke-slate-700" />
            <circle cx="46" cy="46" r={R} fill="none" strokeWidth="8" strokeLinecap="round" transform="rotate(-90 46 46)"
              strokeDasharray={C} strokeDashoffset={C * (1 - pct / 100)}
              className={job?.state === 'failed' ? 'stroke-rose-500' : allGood ? 'stroke-emerald-500' : rep ? 'stroke-amber-500' : 'stroke-indigo-500'} />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            {running ? <Loader2 size={14} className="text-indigo-500 mb-0.5" style={{ animation: 'headSpin 1s linear infinite' }} /> : allGood ? <CheckCircle2 size={14} className="text-emerald-500 mb-0.5" /> : <Sparkles size={14} className="text-indigo-500 mb-0.5" />}
            <span className="text-lg font-black tabular-nums text-slate-900 dark:text-white leading-none" role="status" aria-live="polite">{pct}%</span>
          </div>
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-black text-slate-900 dark:text-white leading-tight">Head Agent</p>
            {watchdog?.active && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                24/7 Auto-Heal Active
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
            {running ? job?.stage : rep ? rep.headline : 'Autonomously coordinates every 24/7 agent, resolves cascading issues in dependency order, reconciles cloud syncs, refreshes keys, and verifies backups.'}
          </p>
          <button type="button" onClick={start} disabled={running}
            className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-xs">
            {running ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {running ? 'Working…' : rep ? 'Fix everything again' : 'Fix everything'}
          </button>
        </div>
      </div>

      {!job && last?.report && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 break-words">
          Last full check: {last.finishedAt ? new Date(last.finishedAt).toLocaleString() : ''} ({last.by === 'auto' ? '24/7 autonomous watchdog' : last.by === 'night' ? 'by itself, at night' : last.by === 'catchup' ? 'by itself, after the app woke up' : 'you pressed it'}) · {last.report.headline}
        </p>
      )}
      <p className="text-[11px] text-slate-400">
        Runs 24/7 via autonomous watchdog whenever issues escalate, plus a full nightly sweep.{watchdog?.totalTriggers ? ` Auto-healed ${watchdog.totalTriggers} time(s) this session.` : ''}
      </p>

      {err && <div role="alert" className="p-2 rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold break-words">{err}</div>}

      {job && job.steps.length > 0 && (
        <ul className="space-y-1">
          {job.steps.map((s, i) => (
            <li key={i} className="flex items-start gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
              <span className="mt-0.5 shrink-0">
                {s.state === 'ok' ? <CheckCircle2 size={13} className="text-emerald-500" /> : s.state === 'warn' ? <AlertTriangle size={13} className="text-amber-500" /> : s.state === 'fail' ? <XCircle size={13} className="text-rose-500" /> : s.state === 'run' ? <Loader2 size={13} className="text-indigo-500 animate-spin" /> : <Circle size={13} className="text-slate-300" />}
              </span>
              <span className="min-w-0 break-words"><span className={s.state === 'run' ? 'font-bold' : ''}>{s.name}</span>{s.note ? <span className="text-slate-500 dark:text-slate-400"> · {s.note}</span> : null}</span>
            </li>
          ))}
        </ul>
      )}

      {rep && (
        <div className="space-y-2">
          {rep.fixed.length > 0 && (
            <div className="p-2 rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 text-[11px] text-emerald-800 dark:text-emerald-200">
              <p className="font-black mb-0.5">Fixed</p>
              <ul className="list-disc pl-4 space-y-0.5 break-words">{rep.fixed.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </div>
          )}
          {rep.stillNeeds.map((s, i) => (
            <div key={i} className="p-2 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-[11px] text-amber-900 dark:text-amber-100 break-words">
              <p className="font-black">{s.name}{s.owner ? ' · needs you' : ''}</p>
              <p className="mt-0.5"><b>Why:</b> {s.why}</p>
              <ol className="list-decimal pl-4 mt-0.5 space-y-0.5">{s.todo.map((t, k) => <li key={k}>{t}</li>)}</ol>
            </div>
          ))}
          <button type="button" onClick={copy} className="w-full py-2 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
            <Copy size={13} /> {copied ? 'Copied. Share it with support.' : 'Copy report'}
          </button>
          <p className="text-[11px] text-slate-400">The Head Agent has escalated safe-repair authority: it reconciles paused syncs additively and unlocks stuck agents, while never deleting records or overwriting newer cloud data.</p>
        </div>
      )}
    </div>
  );
};
