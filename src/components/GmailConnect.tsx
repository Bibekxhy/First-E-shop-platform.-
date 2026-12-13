import React, { useEffect, useRef, useState } from 'react';
import { Mail, KeyRound, Loader2, CheckCircle2, AlertCircle, ShieldCheck, Circle } from 'lucide-react';

interface Diagnosis { code: string; title: string; why: string; fix: string[]; blame: string }
interface Job { id: string; state: 'running' | 'awaiting-code' | 'done' | 'failed'; percent: number; stage: string; email: string; diagnosis?: Diagnosis; steps: { name: string; ok: boolean | null }[] }

const headers = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try { const t = sessionStorage.getItem('np_session_token'); if (t) h['Authorization'] = `Bearer ${t}`; } catch { /* ignore */ }
  return h;
};

const INPUT =
  'w-full min-w-0 min-h-11 px-3.5 py-2.5 pl-10 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-colors focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 focus:border-transparent';

/**
 * Adds a Gmail as the shop's reset + backup e-mail. The owner types the real Gmail address and the real 16-letter
 * Google App Password (nothing is pre-filled or suggested). The server logs in to Google for real, shows a % while it
 * checks, and explains exactly why when something is wrong. Only when every check passes is the Gmail saved.
 */
export const GmailConnect: React.FC<{ onConnected: (email: string) => void }> = ({ onConnected }) => {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [shown, setShown] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);
  const [otp, setOtp] = useState('');
  const [confirming, setConfirming] = useState(false);
  const timer = useRef<number | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; if (timer.current) window.clearTimeout(timer.current); }, []);

  // the bar glides toward the real percentage and creeps a little while a step is running, so it never looks frozen
  useEffect(() => {
    const target = job ? job.percent : 0;
    const t = window.setInterval(() => {
      setShown((s) => {
        const cap = job?.state === 'running' ? Math.min(99, target + 12) : target;
        if (s < target) return Math.min(target, s + 2);
        if (job?.state === 'running' && s < cap) return s + 0.25;
        if (s > target && job?.state !== 'running') return target;
        return s;
      });
    }, 60);
    return () => window.clearInterval(t);
  }, [job?.percent, job?.state]);

  const poll = async (id: string) => {
    try {
      const r = await fetch(`/api/owner/mail/connect/${id}`, { headers: headers(), credentials: 'include', cache: 'no-store' });
      const d = await r.json();
      if (!alive.current) return;
      if (!r.ok || !d.ok) { setErr(d.error || 'The check could not be followed.'); setBusy(false); return; }
      setJob(d.job);
      if (d.job.state === 'running') { timer.current = window.setTimeout(() => poll(id), 500); return; }
      if (d.job.state === 'awaiting-code') { setBusy(false); setCode(''); return; }
      setBusy(false);
      setCode('');   // the App Password is never kept on screen after the check
      if (d.job.state === 'done') onConnected(d.job.email);
    } catch {
      if (!alive.current) return;
      timer.current = window.setTimeout(() => poll(id), 1500);
    }
  };

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null); setJob(null); setShown(0); setOtp('');
    setBusy(true);
    try {
      const r = await fetch('/api/owner/mail/connect', { method: 'POST', headers: headers(), credentials: 'include', body: JSON.stringify({ email: email.trim(), appPassword: code }) });
      const d = await r.json();
      if (!r.ok || !d.ok) { setErr(d.error || 'Could not start the check.'); setBusy(false); return; }
      poll(d.id);
    } catch {
      setErr('Network error. Please check the internet and try again.');
      setBusy(false);
    }
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!job) return;
    setErr(null);
    if (otp.replace(/\D/g, '').length !== 6) { setErr('Enter the full 6-digit code from the e-mail.'); return; }
    setConfirming(true);
    try {
      const r = await fetch(`/api/owner/mail/connect/${job.id}/confirm`, { method: 'POST', headers: headers(), credentials: 'include', body: JSON.stringify({ code: otp }) });
      const d = await r.json();
      if (!alive.current) return;
      if (r.ok && d.ok) {
        setJob({ ...job, state: 'done', percent: 100, stage: 'Gmail updated', email: d.email, steps: job.steps.map((x) => ({ ...x, ok: true })) });
        setShown(100); setOtp('');
        onConnected(d.email);
      } else {
        setErr(d.error || 'The code could not be checked.');
        setOtp('');
        if (d.final) setJob(null);
      }
    } catch {
      setErr('Network error. Please check the internet and press Confirm again.');
    } finally {
      if (alive.current) setConfirming(false);
    }
  };

  const pct = Math.round(Math.min(100, shown));
  const running = busy || job?.state === 'running';
  const waiting = job?.state === 'awaiting-code';
  const failed = job?.state === 'failed';
  const done = job?.state === 'done';

  return (
    <div className="space-y-3.5 w-full min-w-0">
      {!done && !waiting && (
        <form onSubmit={start} className="space-y-3.5 w-full min-w-0" autoComplete="off">
          <div className="w-full min-w-0">
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Gmail address *
            </label>
            <div className="relative">
              <input
                type="email"
                required
                disabled={running}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="yourshop@gmail.com"
                className={INPUT}
              />
              <Mail size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
            </div>
          </div>

          <div className="w-full min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Google App Password (16 letters) *
              </label>
              <button
                type="button"
                onClick={() => setHelp((v) => !v)}
                className="text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 underline cursor-pointer"
              >
                {help ? 'Hide guide' : 'How to get this'}
              </button>
            </div>
            <div className="relative">
              <input
                type="password"
                required
                disabled={running}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="new-password"
                spellCheck={false}
                placeholder="xxxx xxxx xxxx xxxx"
                className={`${INPUT} font-mono tracking-widest`}
              />
              <KeyRound size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
            </div>
            {help && (
              <ol className="mt-2.5 p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-600 dark:text-zinc-300 list-decimal pl-7 space-y-1">
                <li>Open <strong className="text-zinc-900 dark:text-zinc-100">myaccount.google.com</strong> and sign in to this Gmail.</li>
                <li>Go to Security and turn <strong className="text-zinc-900 dark:text-zinc-100">2-Step Verification</strong> ON.</li>
                <li>Search for <strong className="text-zinc-900 dark:text-zinc-100">App passwords</strong> and create one named "Shop".</li>
                <li>Copy the 16 letters Google shows and paste them above (spaces are fine).</li>
              </ol>
            )}
          </div>

          <button
            type="submit"
            disabled={running || !email.trim() || !code.trim()}
            className="w-full min-h-11 bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 disabled:opacity-45 text-white dark:text-zinc-950 font-semibold text-xs rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {running ? <Loader2 size={15} className="animate-spin shrink-0" /> : <ShieldCheck size={15} className="shrink-0" />}
            <span className="truncate">{running ? 'Verifying connection…' : 'Verify & send confirmation code'}</span>
          </button>
        </form>
      )}

      {waiting && job && (
        <form onSubmit={confirm} className="space-y-3.5 w-full min-w-0" autoComplete="off">
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-700 dark:text-zinc-300 space-y-1 break-words">
            <p className="font-semibold text-zinc-950 dark:text-zinc-50">Verification code sent</p>
            <p>
              Enter the 6-digit code sent to <strong className="text-zinc-950 dark:text-zinc-50">{job.email}</strong>. The code expires in 10 minutes.
            </p>
          </div>

          <div className="w-full min-w-0">
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              6-digit verification code *
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              autoFocus
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              autoComplete="one-time-code"
              className="w-full min-w-0 min-h-12 px-3 py-2.5 text-lg font-mono tabular-nums font-semibold text-center tracking-[0.45em] bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl text-zinc-950 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100"
            />
          </div>

          <div className="flex gap-2 w-full min-w-0">
            <button
              type="button"
              disabled={confirming}
              onClick={() => { setJob(null); setErr(null); setOtp(''); setShown(0); }}
              className="min-h-10 px-4 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 font-medium text-xs rounded-xl cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={confirming || otp.length !== 6}
              className="flex-1 min-h-10 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white font-semibold text-xs rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors min-w-0"
            >
              {confirming ? <Loader2 size={15} className="animate-spin shrink-0" /> : <CheckCircle2 size={15} className="shrink-0" />}
              <span className="truncate">{confirming ? 'Checking code…' : 'Confirm Gmail'}</span>
            </button>
          </div>
        </form>
      )}

      {err && (
        <div role="alert" className="p-3 text-xs font-medium rounded-xl border bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 break-words">
          {err}
        </div>
      )}

      {(running || (job && !waiting)) && (
        <div role="status" className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60 space-y-2.5">
          <div className="flex items-center justify-between text-xs font-medium text-zinc-800 dark:text-zinc-200">
            <span className="truncate">{job?.stage || 'Starting check…'}</span>
            <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">{pct}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden" aria-label="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className={`h-full rounded-full transition-[width] duration-150 ${failed ? 'bg-rose-500' : done ? 'bg-emerald-600' : 'bg-zinc-900 dark:bg-zinc-100'}`} style={{ width: `${pct}%` }} />
          </div>
          {job && (
            <ul className="space-y-1">
              {job.steps.map((s, i) => (
                <li key={i} className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                  {s.ok === true ? <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" /> : s.ok === false ? <AlertCircle size={13} className="text-rose-500 shrink-0" /> : <Circle size={13} className="text-zinc-300 dark:text-zinc-600 shrink-0" />}
                  <span className={s.ok === false ? 'font-medium text-rose-600 dark:text-rose-400' : ''}>{s.name}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {failed && job?.diagnosis && (
        <div role="alert" className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-900 dark:text-rose-200 space-y-1.5 break-words">
          <p className="font-semibold">{job.diagnosis.title}</p>
          <p><strong>Why:</strong> {job.diagnosis.why}</p>
          <div>
            <strong>What to do:</strong>
            <ol className="list-decimal pl-4 mt-1 space-y-0.5">{job.diagnosis.fix.map((f, i) => <li key={i}>{f}</li>)}</ol>
          </div>
          <p className="text-[11px] opacity-75">Nothing was changed — your previous Gmail remains active.</p>
        </div>
      )}

      {done && (
        <div role="status" className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-900 dark:text-emerald-200 space-y-1 break-words">
          <p className="font-semibold flex items-center gap-1.5"><CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400" /> Connected and verified</p>
          <p><strong>{job?.email}</strong> is now your active reset and backup Gmail. A confirmation notice was sent to the previous address.</p>
        </div>
      )}
    </div>
  );
};
