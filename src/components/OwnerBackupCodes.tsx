import React, { useEffect, useState } from 'react';
import { KeyRound, Loader2, Copy, Check, AlertCircle } from 'lucide-react';
import { copyText } from '../utils/clipboard';

const headers = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try { const t = sessionStorage.getItem('np_session_token'); if (t) h['Authorization'] = `Bearer ${t}`; } catch { /* ignore */ }
  return h;
};

/**
 * Paper backup codes for the Owner Hub. A sign-in from a NEW device needs an e-mail approval; if the e-mail cannot be reached
 * (phone lost, Gmail down), one backup code takes its place, once. Making new codes needs the password again and replaces the old ones.
 */
export const OwnerBackupCodes: React.FC = () => {
  const [remaining, setRemaining] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);

  const load = async () => {
    try {
      const r = await fetch('/api/auth/owner-backup-codes', { credentials: 'include', headers: headers() });
      const j = await r.json().catch(() => null);
      if (j?.ok) setRemaining(Number(j.remaining) || 0);
    } catch { /* shown as unknown */ }
  };
  useEffect(() => { void load(); }, []);

  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const r = await fetch('/api/auth/owner-backup-codes', { method: 'POST', credentials: 'include', headers: headers(), body: JSON.stringify({ password }) });
      const j = await r.json().catch(() => null);
      if (r.ok && j?.ok && Array.isArray(j.codes)) { setCodes(j.codes); setAsking(false); setPassword(''); void load(); }
      else setErr(j?.error || 'Could not generate backup codes. Please try again.');
    } catch { setErr('No connection. Please try again.'); }
    setBusy(false);
  };

  const handleCopyAll = async () => {
    if (!codes?.length) return;
    if (await copyText(codes.join('\n'))) {
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 2000);
    }
  };

  if (codes) {
    return (
      <div className="space-y-3.5">
        <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
          Write these down on paper and keep them somewhere safe. They are shown only once.
        </div>
        <div className="grid grid-cols-2 gap-2">
          {codes.map((c) => (
            <div
              key={c}
              className="rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 py-2.5 text-center font-mono tabular-nums text-sm font-semibold tracking-[0.2em] text-zinc-950 dark:text-zinc-50 select-all"
            >
              {c}
            </div>
          ))}
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Each code works once in place of e-mail approval when signing in on a new device. Generating new codes replaces these.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopyAll()}
            className="min-h-10 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            {copiedAll ? <Check size={14} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={14} />}
            <span>{copiedAll ? 'Copied' : 'Copy all'}</span>
          </button>
          <button
            type="button"
            onClick={() => setCodes(null)}
            className="flex-1 min-h-10 rounded-xl bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer transition-colors"
          >
            I saved them safely
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
        {remaining === null
          ? 'Checking backup code status…'
          : remaining > 0
          ? `${remaining} unused backup code${remaining === 1 ? '' : 's'} remaining. Use one if you sign in on a new device without access to your e-mail.`
          : 'No backup codes generated yet. Create a set so you can still access your shop if you lose your phone or e-mail access.'}
      </p>

      {!asking ? (
        <button
          type="button"
          onClick={() => setAsking(true)}
          className="min-h-10 px-4 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
        >
          <KeyRound size={14} />
          <span>{remaining ? 'Regenerate backup codes' : 'Generate backup codes'}</span>
        </button>
      ) : (
        <form onSubmit={make} className="space-y-2.5 pt-1">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder="Confirm with your owner password"
            className="w-full min-h-11 px-3.5 py-2.5 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100"
          />
          {err && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
              <AlertCircle size={13} className="shrink-0" />
              <span>{err}</span>
            </p>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => { setAsking(false); setErr(''); setPassword(''); }}
              className="min-h-10 px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !password}
              className="flex-1 min-h-10 px-4 rounded-xl bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 text-xs font-semibold disabled:opacity-45 inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              {busy && <Loader2 size={14} className="animate-spin" />}
              <span>Generate codes</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
