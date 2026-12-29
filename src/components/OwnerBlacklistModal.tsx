import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Search,
  Ban,
  ShieldBan,
  ShieldCheck,
  UserCheck,
  Wifi,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Phone,
  MapPin,
  Mail,
  UserX,
  Plus,
  CheckCircle2,
  AlertCircle,
  Calendar,
  ShoppingBag,
  Copy,
  Check
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { isRateLimited, noteRateLimit } from '../utils/rateLimitBackoff';
import { CLOSE_ALL_OWNER_TOOLS_EVENT, OwnerToolShell } from './OwnerToolShell';

export const OPEN_OWNER_BLACKLIST_EVENT = 'np-open-owner-blacklist';

export interface OwnerCustomerItem {
  customerNumber: string;
  username: string;
  name: string;
  phone: string;
  district: string;
  municipality: string;
  wardNo: string;
  place: string;
  email: string;
  emailVerified: boolean;
  createdAt: string;
  online: boolean;
  orderCount: number;
  blacklisted: boolean;
  accountBlacklisted: boolean;
  phoneBlacklisted: boolean;
  emailBlacklisted?: boolean;
  blacklistedAt: string | null;
  blacklistReason: string;
}

export interface StandaloneBlacklistedPhone {
  phone: string;
  customerNumber: string;
  name: string;
  reason: string;
  blacklistedAt: string;
}

export interface StandaloneBlacklistedEmail {
  email: string;
  customerNumber: string;
  name: string;
  reason: string;
  blacklistedAt: string;
}

type FilterMode = 'all' | 'active' | 'blacklisted';

const PAGE_SIZE = 30;

function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

function getInitials(name?: string | null): string {
  const cleaned = String(name || '').trim();
  if (!cleaned) return 'CU';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

function authHeaders(): Record<string, string> {
  try {
    const tok = sessionStorage.getItem('np_session_token');
    return tok ? { Authorization: `Bearer ${tok}` } : {};
  } catch {
    return {};
  }
}

interface OwnerBlacklistModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  initialOpen?: boolean;
}

export const OwnerBlacklistModal: React.FC<OwnerBlacklistModalProps> = ({
  isOpen: propIsOpen,
  onClose: propOnClose,
  initialOpen = false
}) => {
  const { isOwnerLoggedIn } = useStore();
  const [internalOpen, setInternalOpen] = useState(Boolean(initialOpen));
  const isOpen = (propIsOpen !== undefined ? propIsOpen : internalOpen) && isOwnerLoggedIn;

  const handleClose = useCallback(() => {
    if (propOnClose) propOnClose();
    setInternalOpen(false);
  }, [propOnClose]);

  useEffect(() => {
    const onOpen = () => setInternalOpen(true);
    const onCloseAll = () => setInternalOpen(false);
    window.addEventListener(OPEN_OWNER_BLACKLIST_EVENT, onOpen);
    window.addEventListener(CLOSE_ALL_OWNER_TOOLS_EVENT, onCloseAll);
    return () => {
      window.removeEventListener(OPEN_OWNER_BLACKLIST_EVENT, onOpen);
      window.removeEventListener(CLOSE_ALL_OWNER_TOOLS_EVENT, onCloseAll);
    };
  }, []);

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [page, setPage] = useState(1);

  const [customers, setCustomers] = useState<OwnerCustomerItem[]>([]);
  const [standalonePhones, setStandalonePhones] = useState<StandaloneBlacklistedPhone[]>([]);
  const [standaloneEmails, setStandaloneEmails] = useState<StandaloneBlacklistedEmail[]>([]);
  const [totalCustomers, setTotalCustomers] = useState(0);
  const [activeCustomersCount, setActiveCustomersCount] = useState(0);
  const [blacklistedCount, setBlacklistedCount] = useState(0);
  const [totalMatching, setTotalMatching] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [actionBanner, setActionBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Inline confirm state for blacklisting an existing registered customer
  const [confirmTarget, setConfirmTarget] = useState<OwnerCustomerItem | null>(null);
  const [confirmReason, setConfirmReason] = useState('');
  const [blockPhoneAndEmail, setBlockPhoneAndEmail] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Manual phone / email block drawer
  const [showManualBlock, setShowManualBlock] = useState(false);
  const [manualPhone, setManualPhone] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualReason, setManualReason] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  const fetchCustomers = useCallback(async (targetPage: number, q: string, mode: FilterMode) => {
    if (isRateLimited()) return;
    setLoading(true);
    setFetchError('');
    try {
      const params = new URLSearchParams({
        page: String(targetPage),
        limit: String(PAGE_SIZE),
        filter: mode
      });
      if (q) params.set('q', q);

      const res = await fetch(`/api/owner/customers?${params.toString()}`, {
        headers: authHeaders(),
        credentials: 'include',
        cache: 'no-store'
      });
      if (res.status === 429) {
        noteRateLimit(res);
        setFetchError('Too many requests. Please wait a moment.');
        return;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFetchError(data?.error || 'Could not load registered customers.');
        return;
      }
      setCustomers(Array.isArray(data.customers) ? data.customers : []);
      setStandalonePhones(Array.isArray(data.standalonePhones) ? data.standalonePhones : []);
      setStandaloneEmails(Array.isArray(data.standaloneEmails) ? data.standaloneEmails : []);
      setTotalCustomers(Number(data.totalCustomers) || 0);
      setActiveCustomersCount(Number(data.activeCustomersCount) || 0);
      setBlacklistedCount(Number(data.blacklistedCount) || 0);
      setTotalMatching(Number(data.totalMatching) || 0);
      setTotalPages(Math.max(1, Number(data.totalPages) || 1));
      if (typeof data.page === 'number' && data.page !== targetPage) {
        setPage(data.page);
      }
    } catch {
      setFetchError('Network error while loading registered customers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void fetchCustomers(page, debouncedQuery, filter);
  }, [isOpen, page, debouncedQuery, filter, fetchCustomers]);

  useEffect(() => {
    if (!isOpen) {
      setConfirmTarget(null);
      setConfirmReason('');
      setActionBanner(null);
      setShowManualBlock(false);
      setManualPhone('');
      setManualEmail('');
      setManualReason('');
    }
  }, [isOpen]);

  const copyText = (value: string, key: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
  };

  const handleConfirmBlacklist = async (target: OwnerCustomerItem) => {
    if (busyKey) return;
    setBusyKey(target.customerNumber);
    setActionBanner(null);
    try {
      const res = await fetch('/api/owner/blacklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          customerNumber: target.customerNumber,
          blockPhone: blockPhoneAndEmail,
          blockEmail: blockPhoneAndEmail,
          reason: confirmReason.trim() || undefined
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setActionBanner({ kind: 'error', text: data?.error || 'Could not blacklist this customer.' });
        return;
      }
      setConfirmTarget(null);
      setConfirmReason('');
      setBlockPhoneAndEmail(true);
      setActionBanner({
        kind: 'success',
        text: `${target.name} (${target.customerNumber}) has been blacklisted from the shop.`
      });
      await fetchCustomers(page, debouncedQuery, filter);
    } catch {
      setActionBanner({ kind: 'error', text: 'Connection error while updating blacklist.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleUnblock = async (payload: { customerNumber?: string; phone?: string; email?: string; label: string }) => {
    const key = payload.customerNumber || payload.phone || payload.email || 'unblock';
    if (busyKey) return;
    setBusyKey(key);
    setActionBanner(null);
    try {
      const res = await fetch('/api/owner/unblacklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          ...(payload.customerNumber ? { customerNumber: payload.customerNumber } : {}),
          ...(payload.phone ? { phone: payload.phone } : {}),
          ...(payload.email ? { email: payload.email } : {})
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setActionBanner({ kind: 'error', text: data?.error || 'Could not unblock this entry.' });
        return;
      }
      setActionBanner({
        kind: 'success',
        text: `${payload.label} unblocked and shop access restored.`
      });
      await fetchCustomers(page, debouncedQuery, filter);
    } catch {
      setActionBanner({ kind: 'error', text: 'Connection error while restoring access.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleManualBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPhone = manualPhone.trim();
    const cleanedEmail = manualEmail.trim().toLowerCase();
    const digits = cleanedPhone.replace(/\D/g, '');
    const emailValid = cleanedEmail ? /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanedEmail) : false;

    if (!cleanedPhone && !cleanedEmail) {
      setActionBanner({ kind: 'error', text: 'Enter a phone number or an email address to block.' });
      return;
    }
    if (cleanedPhone && (digits.length < 8 || digits.length > 15)) {
      setActionBanner({ kind: 'error', text: 'Enter a valid mobile number (at least 8 digits).' });
      return;
    }
    if (cleanedEmail && !emailValid) {
      setActionBanner({ kind: 'error', text: 'Enter a valid email address.' });
      return;
    }
    if (busyKey) return;

    setBusyKey(`manual:${digits || cleanedEmail}`);
    setActionBanner(null);
    try {
      const res = await fetch('/api/owner/blacklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          ...(cleanedPhone ? { phone: cleanedPhone, blockPhone: true } : {}),
          ...(cleanedEmail ? { email: cleanedEmail, blockEmail: true } : {}),
          reason: manualReason.trim() || undefined
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setActionBanner({ kind: 'error', text: data?.error || 'Could not blacklist that contact.' });
        return;
      }
      const blockedLabel = [cleanedPhone, cleanedEmail].filter(Boolean).join(' & ');
      setManualPhone('');
      setManualEmail('');
      setManualReason('');
      setShowManualBlock(false);
      setActionBanner({
        kind: 'success',
        text: `${blockedLabel} has been blacklisted from the shop.`
      });
      await fetchCustomers(page, debouncedQuery, filter);
    } catch {
      setActionBanner({ kind: 'error', text: 'Connection error while updating blacklist.' });
    } finally {
      setBusyKey(null);
    }
  };

  if (!isOpen) return null;

  const startIdx = totalMatching === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(totalMatching, page * PAGE_SIZE);
  const hasAnyStandalone = standalonePhones.length > 0 || standaloneEmails.length > 0;

  const headerActions = (
    <>
      <button
        type="button"
        onClick={() => {
          setShowManualBlock((v) => !v);
          setActionBanner(null);
        }}
        className={`min-h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          showManualBlock
            ? 'bg-rose-600 text-white border-rose-600'
            : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 hover:border-rose-300 dark:hover:border-rose-800'
        }`}
      >
        <Plus size={14} />
        <span className="hidden sm:inline">Block Phone / Email</span>
        <span className="sm:hidden">Block</span>
      </button>
      <button
        type="button"
        onClick={() => void fetchCustomers(page, debouncedQuery, filter)}
        title="Refresh list"
        aria-label="Refresh customer list"
        className="w-9 h-9 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center justify-center transition-colors cursor-pointer shrink-0"
      >
        <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
      </button>
    </>
  );

  const paginationFooter =
    totalPages > 1 ? (
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
          Page {page} of {totalPages}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="min-h-9 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-200 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <ChevronLeft size={14} />
            Prev
          </button>
          <button
            type="button"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="min-h-9 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-200 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            Next
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
    ) : undefined;

  return (
    <OwnerToolShell
      toolId="blacklist"
      title="Registered Users & Blacklist"
      subtitle={
        <span className="font-mono tabular-nums">
          {totalCustomers.toLocaleString('en-IN')} registered · {activeCustomersCount.toLocaleString('en-IN')} active ·{' '}
          <span className={blacklistedCount > 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}>
            {blacklistedCount.toLocaleString('en-IN')} blacklisted
          </span>
        </span>
      }
      icon={<UserX size={17} />}
      iconTone="rose"
      maxWidthClass="max-w-4xl"
      ariaLabel="Registered Users and Blacklist"
      backdropTestId="owner-blacklist-modal"
      headerActions={headerActions}
      footer={paginationFooter}
      bodyClassName="flex-1 min-h-0 flex flex-col overflow-hidden"
      onClose={handleClose}
    >
      {/* Manual Phone / Email Block Form */}
      {showManualBlock && (
        <form
          onSubmit={handleManualBlock}
          className="px-4 sm:px-6 py-3.5 border-b border-zinc-200 dark:border-zinc-800 bg-rose-50/50 dark:bg-rose-950/20 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end shrink-0"
        >
          <div className="sm:col-span-4 min-w-0">
            <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
              Phone Number (optional if email filled)
            </label>
            <input
              type="tel"
              value={manualPhone}
              onChange={(e) => setManualPhone(e.target.value)}
              placeholder="e.g. 9812345678"
              className="w-full min-h-10 px-3 rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm font-mono tabular-nums text-zinc-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
            />
          </div>
          <div className="sm:col-span-4 min-w-0">
            <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
              Email Address (optional if phone filled)
            </label>
            <input
              type="email"
              value={manualEmail}
              onChange={(e) => setManualEmail(e.target.value)}
              placeholder="e.g. user@gmail.com"
              className="w-full min-h-10 px-3 rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm text-zinc-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
            />
          </div>
          <div className="sm:col-span-4 flex gap-2 items-end min-w-0">
            <div className="flex-1 min-w-0">
              <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                Reason (optional)
              </label>
              <input
                type="text"
                value={manualReason}
                onChange={(e) => setManualReason(e.target.value)}
                maxLength={140}
                placeholder="Fake orders"
                className="w-full min-h-10 px-3 rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm text-zinc-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
              />
            </div>
            <button
              type="submit"
              disabled={Boolean(busyKey)}
              className="min-h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Ban size={14} />
              <span>Block</span>
            </button>
          </div>
        </form>
      )}

      {/* Pinned KPI Strip + Search + Filter Controls */}
      <div className="px-4 sm:px-6 py-3.5 border-b border-zinc-200 dark:border-zinc-800 space-y-3 shrink-0 bg-white dark:bg-zinc-950">
        {/* Compact KPI Summary */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">Registered</span>
            <span className="font-mono text-sm sm:text-base font-bold tabular-nums text-zinc-900 dark:text-zinc-50">
              {totalCustomers.toLocaleString('en-IN')}
            </span>
          </div>
          <div className="px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">Active</span>
            <span className="font-mono text-sm sm:text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {activeCustomersCount.toLocaleString('en-IN')}
            </span>
          </div>
          <div className="px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">Blacklisted</span>
            <span className={`font-mono text-sm sm:text-base font-bold tabular-nums ${blacklistedCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-900 dark:text-zinc-50'}`}>
              {blacklistedCount.toLocaleString('en-IN')}
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, phone, NP-..., username, email, or address..."
              aria-label="Search registered users"
              className="w-full min-h-10 pl-10 pr-9 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2.5">
            <div
              role="tablist"
              aria-label="Filter accounts by status"
              className="inline-flex items-center p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 gap-0.5"
            >
              {(
                [
                  { id: 'all', label: `All (${totalCustomers})` },
                  { id: 'active', label: `Active (${activeCustomersCount})` },
                  { id: 'blacklisted', label: `Blacklisted (${blacklistedCount})` }
                ] as const
              ).map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setFilter(tab.id);
                      setPage(1);
                    }}
                    className={`min-h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                      active
                        ? tab.id === 'blacklisted'
                          ? 'bg-rose-600 text-white shadow-2xs'
                          : 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-2xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <span className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums whitespace-nowrap hidden md:inline">
              {totalMatching > 0 ? `${startIdx}–${endIdx} of ${totalMatching}` : '0 accounts'}
            </span>
          </div>
        </div>

        {actionBanner && (
          <div
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
              actionBanner.kind === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              {actionBanner.kind === 'success' ? (
                <CheckCircle2 size={15} className="shrink-0" />
              ) : (
                <AlertCircle size={15} className="shrink-0" />
              )}
              <span>{actionBanner.text}</span>
            </span>
            <button
              type="button"
              onClick={() => setActionBanner(null)}
              aria-label="Dismiss notice"
              className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {fetchError && (
          <div className="px-3.5 py-2.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
            {fetchError}
          </div>
        )}
      </div>

      {/* Scrollable Directory */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5 bg-zinc-50/60 dark:bg-zinc-950">
        {loading && customers.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5" aria-label="Loading users">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-4 space-y-3.5 animate-pulse"
              >
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-zinc-100 dark:border-zinc-800">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-zinc-200 dark:bg-zinc-800 shrink-0" />
                    <div className="space-y-1.5">
                      <div className="h-3.5 w-32 rounded bg-zinc-200 dark:bg-zinc-800" />
                      <div className="h-3 w-24 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                    </div>
                  </div>
                  <div className="h-4 w-16 rounded bg-zinc-200 dark:bg-zinc-800" />
                </div>
                <div className="space-y-2">
                  <div className="h-3 w-36 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                  <div className="h-3 w-48 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                </div>
                <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800">
                  <div className="h-10 w-full rounded-xl bg-zinc-100 dark:bg-zinc-800/80" />
                </div>
              </div>
            ))}
          </div>
        ) : customers.length === 0 && !hasAnyStandalone ? (
          <div className="py-12 px-4 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 space-y-3">
            <div className="w-11 h-11 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 flex items-center justify-center mx-auto">
              <UserX size={20} />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                {debouncedQuery
                  ? `No users matching "${debouncedQuery}"`
                  : filter === 'blacklisted'
                  ? 'No blacklisted users, numbers, or emails'
                  : filter === 'active'
                  ? 'No active users found'
                  : 'No registered customers found'}
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {debouncedQuery
                  ? 'Try searching by mobile digits, NP- number, email, name, or district.'
                  : 'Registered customer accounts and blocked contacts will appear here.'}
              </p>
            </div>
            {(debouncedQuery || filter !== 'all') && (
              <div className="flex items-center justify-center gap-2 pt-1">
                {debouncedQuery && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="min-h-9 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-200 cursor-pointer whitespace-nowrap"
                  >
                    Clear Search
                  </button>
                )}
                {filter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilter('all');
                      setPage(1);
                    }}
                    className="min-h-9 px-3.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Show All Users
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            {customers.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-stretch">
                {customers.map((c) => {
                  const locationParts = [
                    c.district,
                    c.municipality,
                    c.wardNo ? `Ward ${c.wardNo}` : '',
                    c.place
                  ].filter(Boolean);
                  const isConfirming = confirmTarget?.customerNumber === c.customerNumber;
                  const isBusy = busyKey === c.customerNumber;
                  const restrictedScopes = [
                    c.accountBlacklisted ? 'Account' : '',
                    c.phoneBlacklisted ? 'Phone' : '',
                    c.emailBlacklisted ? 'Email' : ''
                  ].filter(Boolean);

                  return (
                    <article
                      key={c.customerNumber}
                      data-testid={`blacklist-card-${c.customerNumber}`}
                      className={`rounded-xl border p-4 flex flex-col justify-between gap-3.5 bg-white dark:bg-zinc-900/70 transition-colors ${
                        c.blacklisted
                          ? 'border-rose-200 dark:border-rose-900/70'
                          : 'border-zinc-200 dark:border-zinc-800'
                      }`}
                    >
                      <div className="space-y-3 min-w-0">
                        {/* Identity Header */}
                        <div className="flex items-start justify-between gap-3 pb-3 border-b border-zinc-100 dark:border-zinc-800">
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              aria-hidden="true"
                              className={`w-10 h-10 rounded-xl flex items-center justify-center text-xs font-bold tracking-tight shrink-0 ${
                                c.blacklisted
                                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-900'
                                  : c.online
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-900'
                                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 border border-zinc-200/80 dark:border-zinc-700'
                              }`}
                            >
                              {getInitials(c.name)}
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-50 truncate">
                                {c.name || 'Customer'}
                              </h3>
                              <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => copyText(c.customerNumber, `id:${c.customerNumber}`)}
                                  title="Copy customer ID"
                                  className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer truncate"
                                >
                                  <span>{c.customerNumber}</span>
                                  {copiedKey === `id:${c.customerNumber}` ? (
                                    <Check size={11} className="text-emerald-600 shrink-0" />
                                  ) : (
                                    <Copy size={10} className="opacity-60 shrink-0" />
                                  )}
                                </button>
                                {c.username && (
                                  <span className="text-xs text-zinc-400 truncate">· @{c.username}</span>
                                )}
                              </div>
                            </div>
                          </div>

                          <span
                            className={`text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 pt-0.5 ${
                              c.blacklisted
                                ? 'text-rose-600 dark:text-rose-400'
                                : c.online
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-zinc-500 dark:text-zinc-400'
                            }`}
                          >
                            {c.blacklisted ? (
                              <ShieldBan size={13} aria-hidden="true" />
                            ) : c.online ? (
                              <Wifi size={13} aria-hidden="true" />
                            ) : (
                              <UserCheck size={13} aria-hidden="true" />
                            )}
                            <span>{c.blacklisted ? 'Blacklisted' : c.online ? 'Online' : 'Active'}</span>
                          </span>
                        </div>

                        {/* Structured Contact & Metadata */}
                        <dl className="space-y-2 text-xs text-zinc-600 dark:text-zinc-300">
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <Phone size={13} className="text-zinc-400 shrink-0" aria-hidden="true" />
                              <dd className="flex items-center gap-1.5 min-w-0 truncate">
                                <span className="font-mono tabular-nums font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                                  {c.phone || 'No phone number'}
                                </span>
                                {c.phone && c.phoneBlacklisted && (
                                  <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 shrink-0">
                                    · Blocked
                                  </span>
                                )}
                              </dd>
                            </div>
                            {c.phone && (
                              <button
                                type="button"
                                onClick={() => copyText(c.phone, `ph:${c.customerNumber}`)}
                                aria-label={`Copy phone ${c.phone}`}
                                className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer shrink-0"
                              >
                                {copiedKey === `ph:${c.customerNumber}` ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-2 min-w-0">
                            <Mail size={13} className="text-zinc-400 shrink-0" aria-hidden="true" />
                            <dd className="flex items-center gap-1.5 min-w-0 truncate text-zinc-700 dark:text-zinc-300">
                              {c.email ? (
                                <>
                                  <span className="truncate">{c.email}</span>
                                  <span
                                    className={`text-[11px] shrink-0 ${
                                      c.emailBlacklisted
                                        ? 'font-semibold text-rose-600 dark:text-rose-400'
                                        : c.emailVerified
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-zinc-400'
                                    }`}
                                  >
                                    · {c.emailBlacklisted ? 'Blocked' : c.emailVerified ? 'Verified' : 'Unverified'}
                                  </span>
                                </>
                              ) : (
                                <span className="text-zinc-400">No email added</span>
                              )}
                            </dd>
                          </div>

                          {locationParts.length > 0 && (
                            <div className="flex items-start gap-2 min-w-0">
                              <MapPin size={13} className="text-zinc-400 shrink-0 mt-0.5" aria-hidden="true" />
                              <dd className="text-zinc-600 dark:text-zinc-300 leading-snug">
                                {locationParts.join(', ')}
                              </dd>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                            <span className="inline-flex items-center gap-1">
                              <Calendar size={12} aria-hidden="true" />
                              Joined {formatShortDate(c.createdAt)}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <ShoppingBag size={12} aria-hidden="true" />
                              {c.orderCount} {c.orderCount === 1 ? 'order' : 'orders'}
                            </span>
                          </div>
                        </dl>

                        {c.blacklisted && (
                          <div className="p-2.5 rounded-lg bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-900/60 space-y-1 text-xs">
                            {(restrictedScopes.length > 0 || c.blacklistedAt) && (
                              <p className="text-[11px] font-mono tabular-nums text-rose-700 dark:text-rose-300">
                                {restrictedScopes.length > 0 ? `Restricted: ${restrictedScopes.join(' · ')}` : ''}
                                {restrictedScopes.length > 0 && c.blacklistedAt ? ' · ' : ''}
                                {c.blacklistedAt ? `Blocked ${formatShortDate(c.blacklistedAt)}` : ''}
                              </p>
                            )}
                            {c.blacklistReason && (
                              <p className="text-rose-800 dark:text-rose-200 leading-snug">
                                <span className="font-semibold">Reason:</span> {c.blacklistReason}
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Action Footer */}
                      <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800">
                        {c.blacklisted ? (
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void handleUnblock({
                                customerNumber: c.customerNumber,
                                phone: c.phone,
                                email: c.email,
                                label: `${c.name} (${c.customerNumber})`
                              })
                            }
                            className="w-full min-h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                          >
                            <ShieldCheck size={15} />
                            <span>{isBusy ? 'Unblocking...' : 'Unblock'}</span>
                          </button>
                        ) : isConfirming ? (
                          <div className="space-y-2.5">
                            <input
                              type="text"
                              value={confirmReason}
                              onChange={(e) => setConfirmReason(e.target.value)}
                              maxLength={140}
                              placeholder="Reason for blacklisting (optional)"
                              className="w-full min-h-9 px-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                            />
                            <label className="flex items-start gap-2 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={blockPhoneAndEmail}
                                onChange={(e) => setBlockPhoneAndEmail(e.target.checked)}
                                className="mt-0.5 w-4 h-4 rounded border-zinc-300 accent-rose-600 shrink-0"
                              />
                              <span>
                                Also block this phone number &amp; email from creating new accounts or logging in
                              </span>
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setConfirmTarget(null);
                                  setConfirmReason('');
                                }}
                                className="min-h-10 px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleConfirmBlacklist(c)}
                                className="min-h-10 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-[0.99] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Ban size={14} />
                                <span>{isBusy ? 'Blocking...' : 'Confirm Blacklist'}</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => {
                              setConfirmTarget(c);
                              setConfirmReason('');
                              setBlockPhoneAndEmail(true);
                              setActionBanner(null);
                            }}
                            className="w-full min-h-10 px-4 rounded-xl border border-rose-200 dark:border-rose-900/80 bg-white dark:bg-zinc-950 hover:bg-rose-50 dark:hover:bg-rose-950/30 active:scale-[0.99] text-rose-600 dark:text-rose-400 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                          >
                            <Ban size={14} />
                            <span>Blacklist Account</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Standalone Blocked Contacts */}
            {hasAnyStandalone && (
              <section className="space-y-3 pt-1">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 tabular-nums">
                  Standalone Blocked Contacts ({standalonePhones.length + standaloneEmails.length})
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {standalonePhones.map((entry) => {
                    const isBusy = busyKey === entry.phone;
                    return (
                      <article
                        key={`phone:${entry.phone}`}
                        className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-zinc-900/70 p-4 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2 min-w-0">
                          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-zinc-100 dark:border-zinc-800">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                                <Phone size={15} />
                              </div>
                              <span className="text-sm font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-50 truncate">
                                {entry.phone}
                              </span>
                            </div>
                            <span className="text-xs font-semibold text-rose-600 dark:text-rose-400 shrink-0 inline-flex items-center gap-1 whitespace-nowrap">
                              <ShieldBan size={13} aria-hidden="true" />
                              <span>Phone Blocked</span>
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                            Blocked {formatShortDate(entry.blacklistedAt)}
                          </p>
                          {entry.reason && (
                            <p className="text-xs text-rose-700 dark:text-rose-300 leading-snug">
                              <span className="font-semibold">Reason:</span> {entry.reason}
                            </p>
                          )}
                        </div>
                        <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800">
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleUnblock({ phone: entry.phone, label: entry.phone })}
                            className="w-full min-h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                          >
                            <ShieldCheck size={15} />
                            <span>{isBusy ? 'Unblocking...' : 'Unblock'}</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}

                  {standaloneEmails.map((entry) => {
                    const isBusy = busyKey === entry.email;
                    return (
                      <article
                        key={`email:${entry.email}`}
                        className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-zinc-900/70 p-4 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2 min-w-0">
                          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-zinc-100 dark:border-zinc-800">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                                <Mail size={15} />
                              </div>
                              <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-50 truncate">
                                {entry.email}
                              </span>
                            </div>
                            <span className="text-xs font-semibold text-rose-600 dark:text-rose-400 shrink-0 inline-flex items-center gap-1 whitespace-nowrap">
                              <ShieldBan size={13} aria-hidden="true" />
                              <span>Email Blocked</span>
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                            Blocked {formatShortDate(entry.blacklistedAt)}
                          </p>
                          {entry.reason && (
                            <p className="text-xs text-rose-700 dark:text-rose-300 leading-snug">
                              <span className="font-semibold">Reason:</span> {entry.reason}
                            </p>
                          )}
                        </div>
                        <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800">
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleUnblock({ email: entry.email, label: entry.email })}
                            className="w-full min-h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                          >
                            <ShieldCheck size={15} />
                            <span>{isBusy ? 'Unblocking...' : 'Unblock'}</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </OwnerToolShell>
  );
};
