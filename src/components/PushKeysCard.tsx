import React, { useEffect, useRef, useState } from 'react';
import { BellRing, Copy, Check, Loader2, EyeOff } from 'lucide-react';

const headers = (): Record<string, string> => {
  const h: Record<string, string> = {};
  try { const t = sessionStorage.getItem('np_session_token'); if (t) h['Authorization'] = `Bearer ${t}`; } catch { /* ignore */ }
  return h;
};

interface Keys { publicKey: string; privateKey: string; fromSecrets: boolean }

/** Owner only. Hidden automatically when notification keys are already available in AI Studio Secrets; only prompts when missing. */
export const PushKeysCard: React.FC = () => {
  const [needsKeysPrompt, setNeedsKeysPrompt] = useState<boolean | null>(null);
  const [keys, setKeys] = useState<Keys | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/owner/push-keys?status=1', {
          headers: headers(),
          credentials: 'include',
          cache: 'no-store'
        });
        const d = await r.json().catch(() => null);
        if (cancelled) return;
        if (r.ok && d?.ok) {
          // Only show the setup notice if the keys are NOT yet saved in Secrets (or missing)
          setNeedsKeysPrompt(!d.fromSecrets || !d.hasKeys);
        } else if (r.status === 503) {
          setNeedsKeysPrompt(true);
        } else {
          setNeedsKeysPrompt(false);
        }
      } catch {
        if (!cancelled) setNeedsKeysPrompt(false);
      }
    })();
    return () => {
      cancelled = true;
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
    };
  }, []);

  if (needsKeysPrompt !== true) return null;

  const show = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await fetch('/api/owner/push-keys', { headers: headers(), credentials: 'include', cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d?.ok) {
        if (d.fromSecrets) {
          setNeedsKeysPrompt(false);
          return;
        }
        setKeys(d);
        if (hideTimer.current) window.clearTimeout(hideTimer.current);
        hideTimer.current = window.setTimeout(() => setKeys(null), 90_000); // the private key does not stay on the screen
      } else setErr(d?.error || 'Could not load the keys. Please sign in again.');
    } catch { setErr('No internet. Please try again.'); }
    setBusy(false);
  };
  const copy = async (label: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(label); window.setTimeout(() => setCopied(null), 2000); } catch { setErr('Could not copy. Press and hold the text to copy it.'); }
  };
  const Field: React.FC<{ label: string; name: string; value: string }> = ({ label, name, value }) => (
    <div className="mt-2">
      <p className="text-[11px] font-black text-slate-600 dark:text-slate-300">Secret name: <span className="font-mono">{name}</span></p>
      <div className="mt-0.5 flex items-stretch gap-1.5">
        <input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1.5 text-[11px] font-mono text-slate-800 dark:text-slate-100" />
        <button type="button" onClick={() => copy(name, value)} className="shrink-0 px-2.5 rounded-lg bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 text-[11px] font-black flex items-center gap-1 cursor-pointer">
          {copied === name ? <Check size={13} /> : <Copy size={13} />}{copied === name ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="mt-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" data-testid="push-keys-card">
      <p className="text-xs font-black flex items-center gap-1.5"><BellRing size={14} className="text-amber-500" />Order notification keys</p>
      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">Save these two keys in your server environment settings once. Then customers keep getting order notifications after every deploy.</p>
      {!keys && (
        <button type="button" onClick={show} disabled={busy} className="mt-2 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <BellRing size={14} />}Show my notification keys
        </button>
      )}
      {err && <p className="mt-2 text-[11px] font-bold text-rose-600 dark:text-rose-300">{err}</p>}
      {keys && !keys.fromSecrets && (
        <div>
          <Field label="Public key" name="VAPID_PUBLIC_KEY" value={keys.publicKey} />
          <Field label="Private key" name="VAPID_PRIVATE_KEY" value={keys.privateKey} />
          <ol className="list-decimal pl-4 mt-2 space-y-0.5 text-[11px] text-slate-700 dark:text-slate-200">
            <li>Open Settings in your hosting panel, then Environment Variables / Secrets.</li>
            <li>Add a variable with the name above and paste the matching value. Do this for both.</li>
            <li>Restart or redeploy the app.</li>
          </ol>
          <p className="mt-1.5 text-[11px] font-bold text-rose-600 dark:text-rose-300">The private key is secret. Do not send it to anyone or paste it into a chat. It hides itself after 90 seconds.</p>
          <button type="button" onClick={() => setKeys(null)} className="mt-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-[11px] font-bold flex items-center gap-1 cursor-pointer"><EyeOff size={12} />Hide now</button>
        </div>
      )}
    </div>
  );
};
