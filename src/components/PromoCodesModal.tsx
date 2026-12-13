import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  TicketPercent,
  Pause,
  Play,
  Pencil,
  Trash2,
  Plus,
  Lock,
  Timer,
  Search,
  Copy,
  Check,
  X,
  AlertCircle,
  CheckCircle2,
  Shuffle
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { PromoCode, PromoDiscountType, PromoExpiryUnit } from '../types/store';
import { formatPromoLabel, isPromoExpired, normalizePromoCode } from '../utils/promos';
import { OwnerToolShell } from './OwnerToolShell';

const promoHeaders = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const tok = sessionStorage.getItem('np_session_token');
    if (tok) h['Authorization'] = `Bearer ${tok}`;
  } catch { /* ignore */ }
  return h;
};

const EXPIRY_UNITS: Array<{ id: PromoExpiryUnit; label: string }> = [
  { id: 'hours', label: 'Hours' },
  { id: 'days', label: 'Day' },
  { id: 'months', label: 'Month' },
  { id: 'years', label: 'Year' }
];

const digits = (v: string, max: number) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, max);

const generateRandomPromoNumber = (existingCodes: Set<string>, currentCode = ''): string => {
  const randomInt = (min: number, max: number) => {
    const span = max - min + 1;
    if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
      const buf = new Uint32Array(1);
      window.crypto.getRandomValues(buf);
      return min + (buf[0] % span);
    }
    return min + Math.floor(Math.random() * span);
  };
  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate = String(randomInt(100000, 999999));
    if (candidate !== currentCode && !existingCodes.has(candidate)) {
      return candidate;
    }
  }
  return String(randomInt(10000000, 99999999));
};

const onlyNumberKeys = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.ctrlKey || e.metaKey || e.key.length > 1) return;
  if (!/^\d$/.test(e.key)) e.preventDefault();
};

const formatCountdown = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 30) {
    const mo = Math.floor(d / 30);
    const remD = d % 30;
    return remD > 0 ? `${mo}mo ${remD}d` : `${mo}mo`;
  }
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  return `${m}m ${sec}s`;
};

interface DraftState {
  code: string;
  type: PromoDiscountType;
  value: string;
  minOrderAmount: string;
  maxDiscountAmount: string;
  maxUses: string;
  durationValue: string;
  durationUnit: PromoExpiryUnit;
  description: string;
  allowWithSale: boolean;
  showInAssistant: boolean;
  active: boolean;
}

type PromoFilter = 'all' | 'active' | 'paused' | 'expired';

const emptyDraft = (): DraftState => ({
  code: '',
  type: 'percent',
  value: '10',
  minOrderAmount: '',
  maxDiscountAmount: '',
  maxUses: '',
  durationValue: '',
  durationUnit: 'days',
  description: '',
  allowWithSale: false,
  showInAssistant: true,
  active: true
});

export const PromoCodesModal: React.FC = () => {
  const { isPromoCodesOpen, setIsPromoCodesOpen, isOwnerLoggedIn } = useStore();

  const [promos, setPromos] = useState<PromoCode[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftState>(emptyDraft);
  const [now, setNow] = useState(() => Date.now());
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PromoFilter>('all');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    if (!isPromoCodesOpen) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isPromoCodesOpen]);

  const loadPromos = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/promos', {
        headers: promoHeaders(),
        credentials: 'include',
        cache: 'no-store'
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error || 'Could not load promo codes.');
        return;
      }
      setPromos(Array.isArray(data.promos) ? data.promos : []);
    } catch {
      setError('Could not reach the server to load promo codes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isPromoCodesOpen && isOwnerLoggedIn) {
      setError('');
      setNotice('');
      setConfirmDeleteId(null);
      void loadPromos();
    }
  }, [isPromoCodesOpen, isOwnerLoggedIn, loadPromos]);

  const promoCounts = useMemo(() => {
    let active = 0;
    let paused = 0;
    let expired = 0;
    for (const p of promos) {
      const exp = isPromoExpired(p, now);
      const limitReached = typeof p.maxUses === 'number' && p.maxUses > 0 && (p.usedCount || 0) >= p.maxUses;
      if (!p.active) paused++;
      else if (exp || limitReached) expired++;
      else active++;
    }
    return { active, paused, expired };
  }, [promos, now]);

  const filteredPromos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return promos.filter((p) => {
      const exp = isPromoExpired(p, now);
      const limitReached = typeof p.maxUses === 'number' && p.maxUses > 0 && (p.usedCount || 0) >= p.maxUses;
      const isPaused = !p.active;
      const isEnded = p.active && (exp || limitReached);
      const isActive = p.active && !exp && !limitReached;

      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'paused' && !isPaused) return false;
      if (statusFilter === 'expired' && !isEnded) return false;

      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q) ||
        formatPromoLabel(p).toLowerCase().includes(q)
      );
    });
  }, [promos, now, searchQuery, statusFilter]);

  if (!isPromoCodesOpen || !isOwnerLoggedIn) return null;

  const resetForm = () => {
    setEditingId(null);
    setDraft(emptyDraft());
    setError('');
  };

  const handleAutoGenerateCode = () => {
    const existing = new Set(promos.map((p) => normalizePromoCode(p.code)));
    const nextCode = generateRandomPromoNumber(existing, normalizePromoCode(draft.code));
    setDraft((d) => ({ ...d, code: nextCode }));
    setError('');
  };

  const handleCopyCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode((cur) => (cur === code ? null : cur)), 2000);
  };

  const startEdit = (p: PromoCode) => {
    setEditingId(p.id);
    setConfirmDeleteId(null);
    setError('');
    setNotice('');
    let initDurationValue = p.durationValue && p.durationValue > 0 ? String(p.durationValue) : '';
    let initDurationUnit: PromoExpiryUnit = p.durationUnit || 'days';
    if (!initDurationValue && p.expiresAt) {
      const remMs = Date.parse(p.expiresAt) - Date.now();
      if (Number.isFinite(remMs) && remMs > 0) {
        const hrs = Math.max(1, Math.ceil(remMs / 3_600_000));
        if (hrs < 24) {
          initDurationValue = String(hrs);
          initDurationUnit = 'hours';
        } else {
          initDurationValue = String(Math.max(1, Math.ceil(remMs / 86_400_000)));
          initDurationUnit = 'days';
        }
      }
    }
    setDraft({
      code: p.code,
      type: p.type,
      value: p.type === 'free_delivery' ? '0' : String(p.value ?? ''),
      minOrderAmount: p.minOrderAmount ? String(p.minOrderAmount) : '',
      maxDiscountAmount: p.maxDiscountAmount ? String(p.maxDiscountAmount) : '',
      maxUses: p.maxUses ? String(p.maxUses) : '',
      durationValue: initDurationValue,
      durationUnit: initDurationUnit,
      description: p.description || '',
      allowWithSale: Boolean(p.allowWithSale),
      showInAssistant: p.showInAssistant !== false,
      active: p.active !== false
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    const cleanDuration = draft.durationValue.trim() ? Number(draft.durationValue) : 0;

    const payload = {
      code: normalizePromoCode(draft.code),
      type: draft.type,
      value: draft.type === 'free_delivery' ? 0 : Number(draft.value),
      minOrderAmount: draft.minOrderAmount.trim() ? Number(draft.minOrderAmount) : null,
      maxDiscountAmount:
        draft.type === 'percent' && draft.maxDiscountAmount.trim()
          ? Number(draft.maxDiscountAmount)
          : null,
      maxUses: draft.maxUses.trim() ? Number(draft.maxUses) : null,
      durationValue: cleanDuration,
      durationUnit: draft.durationUnit,
      description: draft.description.trim(),
      onePerCustomer: true,
      allowWithSale: draft.allowWithSale,
      showInAssistant: draft.showInAssistant,
      active: draft.active
    };

    setSaving(true);
    try {
      const url = editingId ? `/api/promos/${encodeURIComponent(editingId)}` : '/api/promos';
      const method = editingId ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: promoHeaders(),
        credentials: 'include',
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error || 'Could not save promo code.');
        return;
      }
      if (editingId) {
        setPromos((prev) => prev.map((p) => (p.id === editingId ? data.promo : p)));
        setNotice(`Updated ${data.promo.code}.`);
      } else {
        setPromos((prev) => [data.promo, ...prev]);
        setNotice(`Created ${data.promo.code}.`);
      }
      resetForm();
    } catch {
      setError('Could not reach the server to save promo code.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (p: PromoCode) => {
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/promos/${encodeURIComponent(p.id)}`, {
        method: 'PUT',
        headers: promoHeaders(),
        credentials: 'include',
        body: JSON.stringify({ active: !p.active })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error || 'Could not update promo status.');
        return;
      }
      setPromos((prev) => prev.map((item) => (item.id === p.id ? data.promo : item)));
      setNotice(`${p.code} ${data.promo.active ? 'activated' : 'paused'}.`);
    } catch {
      setError('Could not update promo status.');
    }
  };

  const handleDelete = async (p: PromoCode) => {
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/promos/${encodeURIComponent(p.id)}`, {
        method: 'DELETE',
        headers: promoHeaders(),
        credentials: 'include'
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error || 'Could not delete promo code.');
        return;
      }
      setPromos((prev) => prev.filter((item) => item.id !== p.id));
      if (editingId === p.id) resetForm();
      setConfirmDeleteId(null);
      setNotice(`Removed ${p.code}.`);
    } catch {
      setError('Could not delete promo code.');
    }
  };

  const numericFieldClass =
    'w-full min-h-10 px-3 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-50 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500';

  const previewHeadline =
    draft.type === 'free_delivery'
      ? 'Free Delivery'
      : draft.type === 'percent'
      ? `${draft.value || '10'}% OFF`
      : `Rs. ${Number(draft.value || 0).toLocaleString('en-IN')} OFF`;

  const previewRules = [
    '1 use / account',
    draft.minOrderAmount ? `Min Rs. ${Number(draft.minOrderAmount).toLocaleString('en-IN')}` : null,
    draft.type === 'percent' && draft.maxDiscountAmount
      ? `Up to Rs. ${Number(draft.maxDiscountAmount).toLocaleString('en-IN')}`
      : null,
    draft.maxUses ? `Cap ${Number(draft.maxUses).toLocaleString('en-IN')} uses` : null,
    draft.durationValue && Number(draft.durationValue) > 0
      ? `Valid ${draft.durationValue} ${draft.durationUnit}`
      : 'No expiry',
    draft.allowWithSale ? 'Stacks with sale' : 'Regular prices only'
  ].filter(Boolean);

  return (
    <OwnerToolShell
      toolId="promo_codes"
      title="Promo Codes & Coupons"
      subtitle={
        <span className="font-mono tabular-nums">
          {promoCounts.active} active · {promoCounts.paused} paused · {promoCounts.expired} ended
        </span>
      }
      icon={<TicketPercent size={17} />}
      maxWidthClass="max-w-3xl"
      ariaLabel="Promo Codes Manager"
      dialogTestId="promo-codes-modal"
      onClose={() => setIsPromoCodesOpen(false)}
    >
      <div className="p-4 sm:p-6 space-y-6">
        {(error || notice) && (
          <div
            role={error ? 'alert' : 'status'}
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
              error
                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300'
                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {error ? <AlertCircle size={15} className="shrink-0" /> : <CheckCircle2 size={15} className="shrink-0" />}
            <span>{error || notice}</span>
          </div>
        )}

        {/* Create / Edit Promo Form + Live Coupon Preview */}
        <form
          onSubmit={handleSubmit}
          className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">
                {editingId ? 'Edit Promo Code' : 'Create Promo Code'}
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Verified on the server with automatic 1-per-customer-account enforcement.
              </p>
            </div>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer whitespace-nowrap px-2.5 py-1 rounded-lg hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
              >
                Cancel edit
              </button>
            )}
          </div>

          {/* Live Customer-Facing Coupon Preview */}
          <div className="rounded-xl border border-dashed border-emerald-300 dark:border-emerald-800/80 bg-white dark:bg-zinc-950 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono font-bold text-sm tracking-wide text-zinc-900 dark:text-zinc-50 px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                  {draft.code || 'WELCOME10'}
                </span>
                <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {previewHeadline}
                </span>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                {draft.description.trim() || previewRules.join(' · ')}
              </p>
            </div>
            <span className="text-[11px] font-mono text-zinc-400 shrink-0 whitespace-nowrap">
              Live Preview
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                Promo Code
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={draft.code}
                  onChange={(e) => setDraft((d) => ({ ...d, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') }))}
                  placeholder="WELCOME10"
                  data-testid="promo-code-input"
                  className="flex-1 min-w-0 min-h-10 px-3 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm font-mono font-bold uppercase text-zinc-900 dark:text-zinc-50 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
                <button
                  type="button"
                  onClick={handleAutoGenerateCode}
                  data-testid="promo-autogen-btn"
                  title="Generate a random numeric promo code"
                  className="min-h-10 px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-900 hover:border-emerald-500/70 text-xs font-semibold text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors active:scale-[0.98]"
                >
                  <Shuffle size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Auto Generate</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                Discount Type
              </label>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-zinc-200/70 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                {(
                  [
                    { id: 'percent', label: '% Off' },
                    { id: 'fixed', label: 'Rs. Off' },
                    { id: 'free_delivery', label: 'Free Delivery' }
                  ] as const
                ).map((opt) => {
                  const active = draft.type === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, type: opt.id }))}
                      className={`flex-1 min-h-8 px-2 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        active
                          ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-2xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {draft.type !== 'free_delivery' && (
              <div>
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                  {draft.type === 'percent' ? 'Percent (1–90%)' : 'Amount (Rs.)'}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  required
                  value={draft.value}
                  onKeyDown={onlyNumberKeys}
                  onChange={(e) => {
                    if (draft.type === 'percent') {
                      const raw = digits(e.target.value, 2);
                      const clamped = raw ? String(Math.min(90, parseInt(raw, 10))) : '';
                      setDraft((d) => ({ ...d, value: clamped }));
                    } else {
                      setDraft((d) => ({ ...d, value: digits(e.target.value, 5) }));
                    }
                  }}
                  placeholder={draft.type === 'percent' ? '10' : '200'}
                  data-testid="promo-value-input"
                  className={numericFieldClass}
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                Min Order (Rs.)
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                value={draft.minOrderAmount}
                onKeyDown={onlyNumberKeys}
                onChange={(e) => setDraft((d) => ({ ...d, minOrderAmount: digits(e.target.value, 6) }))}
                placeholder="Optional"
                className={numericFieldClass}
              />
            </div>

            {draft.type === 'percent' && (
              <div>
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                  Max Cap (Rs.)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  value={draft.maxDiscountAmount}
                  onKeyDown={onlyNumberKeys}
                  onChange={(e) => setDraft((d) => ({ ...d, maxDiscountAmount: digits(e.target.value, 6) }))}
                  placeholder="Optional"
                  className={numericFieldClass}
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                Max Total Uses
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                value={draft.maxUses}
                onKeyDown={onlyNumberKeys}
                onChange={(e) => setDraft((d) => ({ ...d, maxUses: digits(e.target.value, 6) }))}
                placeholder="Unlimited"
                className={numericFieldClass}
              />
            </div>

            <div className="col-span-2 sm:col-span-2">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1" htmlFor="promo-expiry-duration">
                Expiry Timer (Optional)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="promo-expiry-duration"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  value={draft.durationValue}
                  onKeyDown={onlyNumberKeys}
                  onChange={(e) => setDraft((d) => ({ ...d, durationValue: digits(e.target.value, 4) }))}
                  placeholder="0"
                  data-testid="promo-duration-input"
                  className={`${numericFieldClass} text-center`}
                />
                <select
                  value={draft.durationUnit}
                  onChange={(e) => setDraft((d) => ({ ...d, durationUnit: e.target.value as PromoExpiryUnit }))}
                  aria-label="Promo expiry unit"
                  data-testid="promo-duration-unit"
                  className="min-h-10 px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-50 cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500/40 shrink-0"
                >
                  {EXPIRY_UNITS.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
                Leave 0 or empty for no expiry date.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
              Short Offer Note (optional)
            </label>
            <input
              type="text"
              maxLength={120}
              value={draft.description}
              onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
              placeholder="Festive welcome offer for new orders"
              className="w-full min-h-10 px-3 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm text-zinc-900 dark:text-zinc-50 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-zinc-200 dark:border-zinc-800">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-700 dark:text-zinc-300">
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-semibold min-h-8">
                <Lock size={13} className="shrink-0" aria-hidden="true" />
                <span>1 use / account</span>
              </span>
              <label className="inline-flex items-center gap-2 cursor-pointer select-none min-h-8">
                <input
                  type="checkbox"
                  checked={draft.allowWithSale}
                  onChange={(e) => setDraft((d) => ({ ...d, allowWithSale: e.target.checked }))}
                  className="rounded border-zinc-300 dark:border-zinc-700 accent-emerald-600"
                />
                <span>Stack with sale</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer select-none min-h-8">
                <input
                  type="checkbox"
                  checked={draft.showInAssistant}
                  onChange={(e) => setDraft((d) => ({ ...d, showInAssistant: e.target.checked }))}
                  className="rounded border-zinc-300 dark:border-zinc-700 accent-emerald-600"
                />
                <span>Share in Assistant</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={saving}
              data-testid="promo-save-btn"
              className="min-h-10 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus size={15} />
              <span>{saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Promo Code'}</span>
            </button>
          </div>
        </form>

        {/* Saved Codes Directory */}
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 tabular-nums">
              Saved Codes ({promos.length})
            </h3>

            {promos.length > 0 && (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter codes..."
                    aria-label="Filter promo codes"
                    className="w-full sm:w-44 min-h-9 pl-8 pr-7 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear promo search"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                <div
                  role="tablist"
                  aria-label="Filter promo codes by status"
                  className="inline-flex items-center p-0.5 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 gap-0.5"
                >
                  {(
                    [
                      { id: 'all', label: `All (${promos.length})` },
                      { id: 'active', label: `Active (${promoCounts.active})` },
                      { id: 'paused', label: `Paused (${promoCounts.paused})` },
                      { id: 'expired', label: `Ended (${promoCounts.expired})` }
                    ] as const
                  ).map((tab) => {
                    const active = statusFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setStatusFilter(tab.id)}
                        className={`min-h-8 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 tabular-nums cursor-pointer transition-colors ${
                          active
                            ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-2xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {loading ? (
            <div className="space-y-2" aria-label="Loading promo codes">
              {[0, 1].map((i) => (
                <div key={i} className="h-20 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 animate-pulse" />
              ))}
            </div>
          ) : promos.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 space-y-1">
              <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">No promo codes yet</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Create your first code above to offer targeted discounts or free delivery.
              </p>
            </div>
          ) : filteredPromos.length === 0 ? (
            <div className="py-8 px-4 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 space-y-2">
              <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                No promo codes match the current filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                }}
                className="min-h-8 px-3 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden bg-white dark:bg-zinc-950">
              {filteredPromos.map((p) => {
                const expired = isPromoExpired(p, now);
                const usedCount = p.usedCount || 0;
                const limitReached = typeof p.maxUses === 'number' && p.maxUses > 0 && usedCount >= p.maxUses;
                const stateLabel = !p.active
                  ? 'Paused'
                  : expired
                  ? 'Expired'
                  : limitReached
                  ? 'Limit reached'
                  : 'Active';
                const stateColor = !p.active || expired || limitReached
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400';

                const remMs = p.expiresAt ? Date.parse(p.expiresAt) - now : NaN;
                const usagePct = p.maxUses && p.maxUses > 0 ? Math.min(100, Math.round((usedCount / p.maxUses) * 100)) : null;

                return (
                  <div
                    key={p.id}
                    data-testid={`promo-row-${p.code}`}
                    className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <button
                          type="button"
                          onClick={() => handleCopyCode(p.code)}
                          title={`Copy ${p.code}`}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 font-mono font-bold text-xs sm:text-sm text-zinc-900 dark:text-zinc-50 hover:border-emerald-500 cursor-pointer transition-colors"
                        >
                          <span>{p.code}</span>
                          {copiedCode === p.code ? (
                            <Check size={12} className="text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy size={11} className="text-zinc-400" />
                          )}
                        </button>
                        <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 tabular-nums">
                          {formatPromoLabel(p)}
                        </span>
                        <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                        <span className={`text-xs font-semibold ${stateColor}`}>
                          {stateLabel}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                        <span className="font-mono">
                          Used {usedCount}
                          {p.maxUses ? ` / ${p.maxUses}` : ''}
                        </span>
                        {p.minOrderAmount ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Min Rs. {p.minOrderAmount.toLocaleString('en-IN')}</span>
                          </>
                        ) : null}
                        <span aria-hidden="true">·</span>
                        <span>1/account</span>
                        {p.allowWithSale ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Stacks with sale</span>
                          </>
                        ) : null}
                        {p.expiresAt && Number.isFinite(remMs) ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Timer size={11} className="shrink-0" aria-hidden="true" />
                              {remMs > 0 ? `Ends in ${formatCountdown(remMs)}` : 'Expired'}
                            </span>
                          </>
                        ) : null}
                      </div>

                      {usagePct !== null && (
                        <div className="max-w-xs pt-0.5">
                          <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-900 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${limitReached ? 'bg-amber-500' : 'bg-emerald-600'}`}
                              style={{ width: `${Math.max(4, usagePct)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {p.description && (
                        <p className="text-xs text-zinc-600 dark:text-zinc-400">{p.description}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(p)}
                        className="min-h-9 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-900 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                      >
                        {p.active ? <Pause size={13} /> : <Play size={13} />}
                        <span>{p.active ? 'Pause' : 'Resume'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(p)}
                        className="min-h-9 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-900 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Pencil size={13} />
                        <span>Edit</span>
                      </button>
                      {confirmDeleteId === p.id ? (
                        <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 px-2 py-1 rounded-lg border border-rose-200 dark:border-rose-900">
                          <button
                            type="button"
                            onClick={() => void handleDelete(p)}
                            className="min-h-7 px-2.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-7 px-2 rounded-md text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer whitespace-nowrap"
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(p.id)}
                          aria-label={`Delete ${p.code}`}
                          className="min-h-9 min-w-9 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </OwnerToolShell>
  );
};
