import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useStore } from '../context/StoreContext';
import {
  X,
  Trash2,
  RotateCcw,
  Plus,
  Layers,
  AlertTriangle,
  Clock,
  CheckCircle2,
  ShieldCheck,
  ChevronUp,
  ChevronDown,
  Eye,
  EyeOff,
  Pencil,
  Image as ImageIcon,
  Search,
  AlertCircle
} from 'lucide-react';
import { itemCategoryId, itemMatchesSubcategory } from '../data/categories';
import type { ResolvedCategory } from '../data/categories';
import { CategoryArt } from './CategoryArt';
import { CompressingReader } from '../utils/image';
import { OwnerToolShell } from './OwnerToolShell';

const REQUIRED_COUNTDOWN_SECONDS = 20;

interface PendingCategoryRemoval {
  id: string;
  name: string;
  icon: string;
  count: number;
}

type CategoryFilter = 'all' | 'visible' | 'hidden' | 'removed';

const ICON_BTN =
  'w-8 h-8 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer transition-colors shrink-0';

/** Edit one category: its name, its picture and its subcategories (each with name, picture, order, hidden). */
const CategoryEditor: React.FC<{ cat: ResolvedCategory; say: (ok: boolean, text: string) => void }> = ({ cat, say }) => {
  const { groups, updateCategory, addSubcategory, updateSubcategory, removeSubcategory, moveSubcategory } = useStore();
  const [newSub, setNewSub] = useState('');
  const [confirmSubId, setConfirmSubId] = useState<string | null>(null);

  const readPicture = (file: File | undefined, maxDim: number, done: (url: string) => void) => {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      say(false, 'Please choose a PNG, JPG or WebP picture.');
      return;
    }
    const reader = new CompressingReader({ maxDim, keepPng: true, square: false });
    reader.onload = (evt) => {
      if (evt.target?.result) done(evt.target.result as string);
    };
    reader.onerror = () => say(false, 'That picture could not be read.');
    reader.readAsDataURL(file);
  };

  const subCount = (name: string) =>
    groups.reduce(
      (n, g) => n + (g.items || []).filter((it) => itemCategoryId(it, g) === cat.id && itemMatchesSubcategory(it, g, name)).length,
      0
    );

  const report = (r: { ok: boolean; error?: string }, okText?: string) => {
    if (!r.ok) say(false, r.error || 'Could not save.');
    else if (okText) say(true, okText);
  };

  return (
    <div className="px-4 py-4 space-y-4 bg-zinc-50/70 dark:bg-zinc-900/50 border-t border-zinc-200 dark:border-zinc-800">
      <div className="flex items-end gap-3">
        <label
          className="relative w-14 h-14 shrink-0 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 hover:border-emerald-500 bg-white dark:bg-zinc-950 flex items-center justify-center cursor-pointer overflow-hidden transition-colors"
          title="Change this category's picture"
        >
          <CategoryArt category={cat} alt="" className="w-full h-full object-contain p-1" />
          <span className="absolute bottom-0 inset-x-0 bg-black/65 text-white text-[10px] font-semibold text-center py-0.5 flex items-center justify-center gap-0.5">
            <ImageIcon size={9} /> Edit
          </span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            data-role="category-image-input"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              readPicture(f, 480, (url) => report(updateCategory(cat.id, { stickerUrl: url }), `Picture of "${cat.name}" saved.`));
            }}
          />
        </label>
        <div className="flex-1 min-w-0">
          <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-400 mb-1">
            Category Name
          </label>
          <input
            key={`${cat.id}:${cat.name}`}
            data-role="category-name-input"
            defaultValue={cat.name}
            maxLength={40}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v === cat.name) return;
              const r = updateCategory(cat.id, { name: v });
              if (!r.ok) e.target.value = cat.name;
              report(r, `Renamed to "${v}".`);
            }}
            className="w-full min-h-9 px-3 py-1.5 text-xs sm:text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 tabular-nums">
            Subcategories ({cat.subs.length})
          </p>
        </div>

        {cat.subs.length > 0 ? (
          <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
            {cat.subs.map((sub, i) => (
              <div
                key={`sub-${sub.id}-${i}`}
                data-sub-id={sub.id}
                className={`flex items-center gap-2 px-2.5 py-2 ${sub.hidden ? 'opacity-60' : ''}`}
              >
                <label
                  className="relative w-8 h-8 shrink-0 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 hover:border-emerald-500 flex items-center justify-center cursor-pointer overflow-hidden bg-zinc-50 dark:bg-zinc-900"
                  title="Subcategory picture"
                >
                  {sub.imageUrl ? (
                    <img loading="lazy" decoding="async" src={sub.imageUrl} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <ImageIcon size={12} className="text-zinc-400" />
                  )}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    data-role="sub-image-input"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      readPicture(f, 240, (url) => report(updateSubcategory(cat.id, sub.id, { imageUrl: url }), `Picture of "${sub.name}" saved.`));
                    }}
                  />
                </label>

                <input
                  key={`${sub.id}:${sub.name}`}
                  data-role="sub-name-input"
                  defaultValue={sub.name}
                  maxLength={40}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  }}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v === sub.name) return;
                    const r = updateSubcategory(cat.id, sub.id, { name: v });
                    if (!r.ok) e.target.value = sub.name;
                    report(r, `Renamed to "${v}".`);
                  }}
                  className="flex-1 min-w-0 px-2 py-1 text-xs bg-transparent border border-transparent focus:border-zinc-300 dark:focus:border-zinc-700 focus:bg-zinc-50 dark:focus:bg-zinc-900 rounded-md text-zinc-900 dark:text-zinc-100 focus:outline-none"
                />

                <span className="text-xs font-mono tabular-nums text-zinc-400 shrink-0 px-1">
                  {subCount(sub.name)}
                </span>

                <div className="flex items-center gap-1 shrink-0">
                  {sub.imageUrl && (
                    <button
                      type="button"
                      className={ICON_BTN}
                      title="Remove picture"
                      aria-label={`Remove picture of ${sub.name}`}
                      onClick={() => report(updateSubcategory(cat.id, sub.id, { imageUrl: null }))}
                    >
                      <X size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    className={ICON_BTN}
                    disabled={i === 0}
                    title="Move up"
                    aria-label={`Move ${sub.name} up`}
                    onClick={() => report(moveSubcategory(cat.id, sub.id, 'up'))}
                  >
                    <ChevronUp size={13} />
                  </button>
                  <button
                    type="button"
                    className={ICON_BTN}
                    disabled={i === cat.subs.length - 1}
                    title="Move down"
                    aria-label={`Move ${sub.name} down`}
                    onClick={() => report(moveSubcategory(cat.id, sub.id, 'down'))}
                  >
                    <ChevronDown size={13} />
                  </button>
                  <button
                    type="button"
                    className={ICON_BTN}
                    title={sub.hidden ? 'Show to customers' : 'Hide from customers'}
                    aria-label={sub.hidden ? `Show ${sub.name}` : `Hide ${sub.name}`}
                    onClick={() => report(updateSubcategory(cat.id, sub.id, { hidden: !sub.hidden }))}
                  >
                    {sub.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>

                  {confirmSubId === sub.id ? (
                    <div className="flex items-center gap-1 shrink-0 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 rounded-lg px-1.5 py-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          report(removeSubcategory(cat.id, sub.id), `"${sub.name}" deleted.`);
                          setConfirmSubId(null);
                        }}
                        className="px-2 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-md text-[11px] font-semibold cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmSubId(null)}
                        className="px-1.5 py-1 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-md text-[11px] font-medium cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={`${ICON_BTN} text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:border-rose-200 dark:hover:border-rose-900`}
                      title="Delete subcategory"
                      aria-label={`Delete ${sub.name}`}
                      onClick={() => setConfirmSubId(sub.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">No subcategories yet.</p>
        )}

        <form
          className="flex items-center gap-2 pt-1"
          onSubmit={(e) => {
            e.preventDefault();
            const r = addSubcategory(cat.id, { name: newSub });
            if (r.ok) setNewSub('');
            report(r, `Subcategory added to "${cat.name}".`);
          }}
        >
          <input
            data-role="new-sub-input"
            value={newSub}
            onChange={(e) => setNewSub(e.target.value)}
            maxLength={40}
            placeholder="Add a subcategory name..."
            className="flex-1 min-w-0 min-h-9 px-3 py-1.5 text-xs bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
          />
          <button
            type="submit"
            data-role="add-sub"
            className="min-h-9 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
          >
            <Plus size={13} strokeWidth={2.5} />
            <span>Add</span>
          </button>
        </form>
      </div>
    </div>
  );
};

export const ManageTitlesModal: React.FC = () => {
  const {
    isManageTitlesOpen,
    setIsManageTitlesOpen,
    removeCategoryTile,
    resetAllCategoryTitles,
    groups,
    allCategories,
    addCategory,
    updateCategory,
    purgeCategory,
    moveCategory,
    restoreCategory
  } = useStore();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const say = (ok: boolean, text: string) => {
    setNotice({ ok, text });
    setTimeout(() => setNotice((n) => (n && n.text === text ? null : n)), 4000);
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<CategoryFilter>('all');

  const [newTitleName, setNewTitleName] = useState('');
  const [pngUrl, setPngUrl] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [addError, setAddError] = useState('');

  // Category Deletion with Mandatory 20-second countdown state
  const [pendingRemoveCategory, setPendingRemoveCategory] = useState<PendingCategoryRemoval | null>(null);
  const [pendingPurgeCategory, setPendingPurgeCategory] = useState<ResolvedCategory | null>(null);
  const [countdownSeconds, setCountdownSeconds] = useState<number>(REQUIRED_COUNTDOWN_SECONDS);
  const [isRemoving, setIsRemoving] = useState<boolean>(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [removeSuccess, setRemoveSuccess] = useState<string | null>(null);

  const timerStartedAtRef = useRef<number>(Date.now());
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (pendingRemoveCategory) {
      const now = Date.now();
      timerStartedAtRef.current = now;
      setCountdownSeconds(REQUIRED_COUNTDOWN_SECONDS);
      setIsRemoving(false);
      setRemoveError(null);
      setRemoveSuccess(null);

      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);

      timerIntervalRef.current = setInterval(() => {
        const elapsedSec = Math.floor((Date.now() - timerStartedAtRef.current) / 1000);
        const left = Math.max(0, REQUIRED_COUNTDOWN_SECONDS - elapsedSec);
        setCountdownSeconds(left);
        if (left <= 0 && timerIntervalRef.current) {
          clearInterval(timerIntervalRef.current);
          timerIntervalRef.current = null;
        }
      }, 250);
    } else if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }

    return () => {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
    };
  }, [pendingRemoveCategory]);

  const activeCategories = useMemo(() => allCategories.filter((c) => !c.deleted), [allCategories]);
  const removedCategories = useMemo(() => allCategories.filter((c) => c.deleted), [allCategories]);
  const visibleCount = useMemo(() => activeCategories.filter((c) => !c.hidden).length, [activeCategories]);
  const hiddenCount = useMemo(() => activeCategories.filter((c) => c.hidden).length, [activeCategories]);

  const q = searchQuery.trim().toLowerCase();
  const isFiltered = Boolean(q) || filterMode !== 'all';

  const matchesQuery = (cat: ResolvedCategory) => {
    if (!q) return true;
    if (cat.name.toLowerCase().includes(q) || cat.id.toLowerCase().includes(q)) return true;
    return cat.subs.some((s) => s.name.toLowerCase().includes(q));
  };

  const displayedActive = useMemo(() => {
    if (filterMode === 'removed') return [];
    return activeCategories.filter((c) => {
      if (filterMode === 'visible' && c.hidden) return false;
      if (filterMode === 'hidden' && !c.hidden) return false;
      return matchesQuery(c);
    });
  }, [activeCategories, filterMode, q]);

  const displayedRemoved = useMemo(() => {
    if (filterMode === 'visible' || filterMode === 'hidden') return [];
    return removedCategories.filter(matchesQuery);
  }, [removedCategories, filterMode, q]);

  if (!isManageTitlesOpen) return null;

  const handlePngUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.png')) {
      setAddError('Only image files ending with .png are allowed.');
      e.target.value = '';
      return;
    }

    setAddError('');
    const reader = new CompressingReader({ maxDim: 480, keepPng: true, square: false });
    reader.onload = (evt) => {
      if (evt.target?.result) setPngUrl(evt.target.result as string);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitleName.trim()) {
      setAddError('Please enter a title name.');
      return;
    }
    if (!pngUrl) {
      setAddError('Please click + to attach a .png image file.');
      return;
    }

    const added = addCategory({ name: newTitleName.trim(), stickerUrl: pngUrl });
    if (!added.ok) {
      setAddError(added.error || 'Could not add this title.');
      return;
    }

    setNewTitleName('');
    setPngUrl(null);
    setAddError('');
    setShowAddForm(false);
    say(true, `Category "${newTitleName.trim()}" added.`);
  };

  const getProductCountForCategory = (catId: string) =>
    groups.reduce((sum, g) => sum + (g.items || []).filter((it) => itemCategoryId(it, g) === catId).length, 0);

  const handleInitiateRemove = (cat: ResolvedCategory) => {
    const count = getProductCountForCategory(cat.id);
    setPendingRemoveCategory({
      id: cat.id,
      name: cat.name,
      icon: cat.stickerUrl || cat.emoji || '📁',
      count
    });
    const authHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      const tok = sessionStorage.getItem('np_session_token');
      if (tok) authHeaders['Authorization'] = `Bearer ${tok}`;
    } catch { /* ignore */ }
    void fetch('/api/categories/verify-remove', {
      method: 'POST',
      headers: authHeaders,
      credentials: 'include',
      body: JSON.stringify({ categoryId: cat.id, action: 'arm' })
    }).catch(() => {});
  };

  const handleCancelRemoval = () => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    setPendingRemoveCategory(null);
    setRemoveError(null);
    setRemoveSuccess(null);
    setIsRemoving(false);
  };

  const handleConfirmRemoval = async () => {
    if (!pendingRemoveCategory || countdownSeconds > 0 || isRemoving) return;

    setIsRemoving(true);
    setRemoveError(null);
    setRemoveSuccess(null);

    const confirmedAt = Date.now();
    const startedAt = timerStartedAtRef.current;

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      try {
        const tok = sessionStorage.getItem('np_session_token');
        if (tok) headers['Authorization'] = `Bearer ${tok}`;
      } catch { /* ignore */ }
      const response = await fetch('/api/categories/verify-remove', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          categoryId: pendingRemoveCategory.id,
          timerStartedAt: startedAt,
          timerConfirmedAt: confirmedAt
        })
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.success) {
        throw new Error(data?.error || 'Server validation failed: category removal timer was not satisfied.');
      }

      removeCategoryTile(pendingRemoveCategory.id);
      setRemoveSuccess(
        `"${pendingRemoveCategory.name}" removed from active titles. All ${pendingRemoveCategory.count} product(s) remain safely preserved.`
      );
      setTimeout(() => {
        handleCancelRemoval();
      }, 1200);
    } catch (err: any) {
      console.error('Category removal error:', err);
      setRemoveError(err?.message || 'An error occurred while removing category title.');
      setIsRemoving(false);
    }
  };

  const handleClose = () => {
    handleCancelRemoval();
    setPendingPurgeCategory(null);
    setIsManageTitlesOpen(false);
  };

  const isCountdownActive = countdownSeconds > 0;
  const progressPercent = Math.min(
    100,
    Math.round(((REQUIRED_COUNTDOWN_SECONDS - countdownSeconds) / REQUIRED_COUNTDOWN_SECONDS) * 100)
  );

  const headerActions = (
    <button
      type="button"
      onClick={() => setShowAddForm((v) => !v)}
      className={`min-h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
        showAddForm
          ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950'
          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
      }`}
    >
      <Plus size={14} strokeWidth={2.5} />
      <span>Add Title</span>
    </button>
  );

  const footerNode = (
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
        Changes save live to the server and sync directly with the customer storefront.
      </p>
      <button
        type="button"
        onClick={handleClose}
        className="min-h-9 px-4 bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 rounded-xl text-xs font-semibold cursor-pointer transition-colors shrink-0"
      >
        Done
      </button>
    </div>
  );

  const modalOverlays = (
    <>
      {/* 20-Second Mandatory Removal Confirmation */}
      {pendingRemoveCategory && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-50 bg-black/75 backdrop-blur-xs p-4 sm:p-6 flex items-center justify-center animate-in fade-in duration-150 overflow-y-auto"
          role="alertdialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden flex flex-col max-h-full">
            <div className="px-5 py-4 bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200 dark:border-rose-900/70 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
                <AlertTriangle size={19} />
              </div>
              <div className="min-w-0">
                <h4 className="font-display text-sm sm:text-base font-bold text-zinc-900 dark:text-zinc-50 leading-tight">
                  Remove Category Title
                </h4>
                <p className="text-xs text-rose-700 dark:text-rose-300">
                  Mandatory 20-second safety verification
                </p>
              </div>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/70 rounded-xl text-xs font-semibold text-amber-900 dark:text-amber-200 leading-relaxed">
                WARNING: You are about to remove this category title. Check carefully before continuing.
              </div>

              <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-10 h-10 rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center shrink-0 text-xl">
                      {/^(data:image\/|https?:\/\/|\/)/.test(pendingRemoveCategory.icon) ? (
                        <img loading="lazy" decoding="async" src={pendingRemoveCategory.icon} alt="" className="w-8 h-8 object-contain" />
                      ) : (
                        pendingRemoveCategory.icon
                      )}
                    </span>
                    <div className="min-w-0">
                      <span className="text-[11px] text-zinc-500 uppercase tracking-wider block">Target Category</span>
                      <h5 className="font-bold text-sm text-zinc-900 dark:text-zinc-50 truncate">{pendingRemoveCategory.name}</h5>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[11px] text-zinc-500 uppercase tracking-wider block">Assigned</span>
                    <span className="font-mono font-bold text-sm tabular-nums text-amber-600 dark:text-amber-400">
                      {pendingRemoveCategory.count} items
                    </span>
                  </div>
                </div>

                <div className="p-2.5 bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-lg text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
                  <ShieldCheck size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    <strong>Zero Product Data Loss:</strong> Removing this category title hides it from storefront tabs without deleting any products, galleries, or orders. All {pendingRemoveCategory.count} product(s) remain preserved and restorable anytime.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                    <Clock size={14} className={isCountdownActive ? 'text-amber-500' : 'text-emerald-600'} />
                    <span>Safety Verification Countdown</span>
                  </span>
                  <span className="font-mono tabular-nums">
                    {isCountdownActive ? (
                      <span className="text-amber-600 dark:text-amber-400">{countdownSeconds}s remaining</span>
                    ) : (
                      <span className="text-emerald-600 dark:text-emerald-400">Ready</span>
                    )}
                  </span>
                </div>
                <div className="w-full h-2 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${isCountdownActive ? 'bg-amber-500' : 'bg-emerald-600'}`}
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {isCountdownActive
                    ? `Review the category details carefully. Confirmation unlocks in ${countdownSeconds}s.`
                    : 'Verification complete. You may now confirm removal.'}
                </p>
              </div>

              {removeError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-xs text-rose-700 dark:text-rose-300 font-medium">
                  {removeError}
                </div>
              )}

              {removeSuccess && (
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 font-semibold flex items-center gap-2">
                  <CheckCircle2 size={15} className="shrink-0" />
                  <span>{removeSuccess}</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-zinc-50 dark:bg-zinc-900/60 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelRemoval}
                disabled={isRemoving}
                className="min-h-10 px-4 text-xs font-semibold text-zinc-700 dark:text-zinc-300 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-xl cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRemoval}
                disabled={isCountdownActive || isRemoving}
                className={`min-h-10 px-4 text-xs font-semibold rounded-xl transition-all inline-flex items-center gap-1.5 whitespace-nowrap ${
                  isCountdownActive || isRemoving
                    ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                    : 'bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white cursor-pointer shadow-xs'
                }`}
              >
                {isCountdownActive ? (
                  <>
                    <Clock size={14} />
                    <span className="font-mono tabular-nums">Locked ({countdownSeconds}s)</span>
                  </>
                ) : (
                  <>
                    <Trash2 size={14} />
                    <span>{isRemoving ? 'Removing...' : 'Confirm Category Removal'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permanent Erase Confirmation */}
      {pendingPurgeCategory && (
        <div
          onClick={() => setPendingPurgeCategory(null)}
          className="absolute inset-0 z-50 bg-black/75 backdrop-blur-xs p-4 sm:p-6 flex items-center justify-center animate-in fade-in duration-150"
          role="alertdialog"
          aria-modal="true"
          aria-label={`Permanently delete ${pendingPurgeCategory.name}`}
          data-testid="erase-confirm-dialog"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 size={18} />
              </div>
              <div className="min-w-0">
                <h4 className="font-display text-base font-bold text-zinc-900 dark:text-zinc-50 leading-tight">
                  Delete Permanently?
                </h4>
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  This cannot be undone
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center gap-2.5">
              <span className="w-8 h-8 shrink-0 flex items-center justify-center">
                <CategoryArt category={pendingPurgeCategory} alt="" className="w-full h-full object-contain" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold text-zinc-900 dark:text-zinc-50 truncate">{pendingPurgeCategory.name}</p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">0 products · Removed title</p>
              </div>
            </div>

            <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
              Are you sure you want to permanently erase <strong>&ldquo;{pendingPurgeCategory.name}&rdquo;</strong>? It will be removed from the shop and cannot be restored later.
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingPurgeCategory(null)}
                className="min-h-10 px-4 text-xs font-semibold text-zinc-700 dark:text-zinc-300 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 rounded-xl cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="erase-confirm-delete"
                onClick={() => {
                  const target = pendingPurgeCategory;
                  const r = purgeCategory(target.id);
                  setPendingPurgeCategory(null);
                  say(r.ok, r.ok ? `"${target.name}" permanently deleted.` : r.error || 'Could not delete permanently.');
                }}
                className="min-h-10 px-4 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 active:scale-[0.98] rounded-xl inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition-all"
              >
                <Trash2 size={13} />
                <span>Confirm Delete Permanently</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  return (
    <OwnerToolShell
      toolId="categories"
      title="Categories & Subcategories"
      subtitle={
        <span className="font-mono tabular-nums">
          {visibleCount} visible · {hiddenCount} hidden · {removedCategories.length} removed
        </span>
      }
      icon={<Layers size={17} />}
      maxWidthClass="max-w-3xl"
      ariaLabel="Manage Category Titles"
      headerActions={headerActions}
      footer={footerNode}
      overlay={modalOverlays}
      disableClose={Boolean(pendingRemoveCategory || pendingPurgeCategory)}
      onClose={handleClose}
    >
      <div className="p-4 sm:p-6 space-y-4">
        {/* Quick Add Category Panel */}
        {showAddForm && (
          <form
            onSubmit={handleAddSubmit}
            className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">
                New Category Title
              </h3>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
              >
                Cancel
              </button>
            </div>

            {addError && (
              <p className="text-xs text-rose-600 dark:text-rose-400 font-medium flex items-center gap-1.5">
                <AlertCircle size={13} className="shrink-0" />
                <span>{addError}</span>
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-6">
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                  Title Name
                </label>
                <input
                  type="text"
                  required
                  value={newTitleName}
                  onChange={(e) => {
                    setNewTitleName(e.target.value);
                    setAddError('');
                  }}
                  placeholder="e.g. Hoodies, Jackets, Bags..."
                  className="w-full min-h-10 px-3 py-2 text-xs sm:text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>

              <div className="sm:col-span-6 flex items-center gap-2.5">
                <label
                  htmlFor="manage-png-upload"
                  className={`relative w-12 h-10 rounded-xl border border-dashed flex flex-col items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    pngUrl
                      ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                      : 'border-zinc-300 dark:border-zinc-700 hover:border-emerald-500 bg-white dark:bg-zinc-950'
                  }`}
                  title="Attach PNG image icon (.png only)"
                >
                  {pngUrl ? (
                    <div className="relative w-full h-full flex items-center justify-center p-1">
                      <img loading="lazy" decoding="async" src={pngUrl} alt="PNG preview" className="max-w-full max-h-full object-contain" />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          setPngUrl(null);
                        }}
                        className="absolute -top-1 -right-1 bg-rose-600 text-white rounded-full p-0.5 shadow-xs cursor-pointer"
                        title="Remove PNG"
                      >
                        <X size={8} />
                      </button>
                    </div>
                  ) : (
                    <span className="flex items-center gap-0.5 text-[11px] font-semibold text-zinc-500">
                      <Plus size={12} /> PNG
                    </span>
                  )}
                  <input
                    id="manage-png-upload"
                    type="file"
                    accept="image/png,.png"
                    onChange={handlePngUpload}
                    className="hidden"
                  />
                </label>

                <span className="flex-1 text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
                  Attach a transparent <span className="font-mono font-semibold text-zinc-700 dark:text-zinc-200">.png</span> icon.
                </span>

                <button
                  type="submit"
                  className="min-h-10 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold cursor-pointer shrink-0 transition-colors"
                >
                  Save
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Search + Filter Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search categories or subcategories..."
              aria-label="Search categories"
              className="w-full min-h-10 pl-9 pr-9 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Filter categories by visibility"
            className="inline-flex items-center p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 gap-0.5 shrink-0 overflow-x-auto"
          >
            {(
              [
                { id: 'all', label: `All (${activeCategories.length})` },
                { id: 'visible', label: `Visible (${visibleCount})` },
                { id: 'hidden', label: `Hidden (${hiddenCount})` },
                { id: 'removed', label: `Removed (${removedCategories.length})` }
              ] as const
            ).map((tab) => {
              const active = filterMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilterMode(tab.id)}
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

        {/* Status Toast */}
        {notice && (
          <div
            role="status"
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
              notice.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900'
                : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900'
            }`}
          >
            {notice.ok ? <CheckCircle2 size={14} className="shrink-0" /> : <AlertCircle size={14} className="shrink-0" />}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Active Categories List */}
        {displayedActive.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 tabular-nums">
                Active Titles ({displayedActive.length})
              </h3>
              {isFiltered && (
                <span className="text-[11px] text-zinc-400">Clear search/filter to reorder</span>
              )}
            </div>

            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
              {displayedActive.map((cat) => {
                const fullIndex = activeCategories.findIndex((c) => c.id === cat.id);
                const count = getProductCountForCategory(cat.id);
                const open = editingId === cat.id;
                return (
                  <div
                    key={cat.id}
                    data-category-id={cat.id}
                    className={`transition-colors ${cat.hidden ? 'bg-zinc-50/50 dark:bg-zinc-900/30' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2.5 px-3.5 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={`w-10 h-10 shrink-0 p-1 bg-zinc-50 dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 flex items-center justify-center ${cat.hidden ? 'opacity-50' : ''}`}>
                          <CategoryArt category={cat} alt="" className="w-full h-full object-contain" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`text-sm font-semibold truncate ${
                                cat.hidden ? 'text-zinc-500 dark:text-zinc-400' : 'text-zinc-900 dark:text-zinc-50'
                              }`}
                              data-role="category-name"
                            >
                              {cat.name}
                            </span>
                            {cat.hidden && (
                              <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 shrink-0">
                                · Hidden
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums mt-0.5">
                            {count} {count === 1 ? 'item' : 'items'} · {cat.subs.length} {cat.subs.length === 1 ? 'subcategory' : 'subcategories'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          className={ICON_BTN}
                          disabled={isFiltered || fullIndex <= 0}
                          onClick={() => {
                            const r = moveCategory(cat.id, 'up');
                            if (!r.ok) say(false, r.error || 'Could not move.');
                          }}
                          title="Move up"
                          aria-label={`Move ${cat.name} up`}
                        >
                          <ChevronUp size={14} />
                        </button>
                        <button
                          type="button"
                          className={ICON_BTN}
                          disabled={isFiltered || fullIndex === activeCategories.length - 1}
                          onClick={() => {
                            const r = moveCategory(cat.id, 'down');
                            if (!r.ok) say(false, r.error || 'Could not move.');
                          }}
                          title="Move down"
                          aria-label={`Move ${cat.name} down`}
                        >
                          <ChevronDown size={14} />
                        </button>
                        <button
                          type="button"
                          className={ICON_BTN}
                          onClick={() => {
                            const r = updateCategory(cat.id, { hidden: !cat.hidden });
                            if (!r.ok) say(false, r.error || 'Could not change.');
                          }}
                          title={cat.hidden ? 'Show to customers' : 'Hide from customers'}
                          aria-label={cat.hidden ? `Show ${cat.name}` : `Hide ${cat.name}`}
                        >
                          {cat.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                        <button
                          type="button"
                          className={`${ICON_BTN} ${
                            open ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400' : ''
                          }`}
                          onClick={() => setEditingId(open ? null : cat.id)}
                          title="Edit name, picture and subcategories"
                          aria-label={`Edit ${cat.name}`}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleInitiateRemove(cat)}
                          className="h-8 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-900/70 rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                          title={`Remove ${cat.name} title`}
                        >
                          <Trash2 size={12} />
                          <span className="hidden sm:inline">Remove</span>
                        </button>
                      </div>
                    </div>

                    {open && <CategoryEditor cat={cat} say={say} />}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Removed Categories List */}
        {displayedRemoved.length > 0 && (
          <section className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 tabular-nums">
                Removed Titles ({displayedRemoved.length})
              </h3>
              <button
                type="button"
                onClick={resetAllCategoryTitles}
                className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                Restore All
              </button>
            </div>

            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50/50 dark:bg-zinc-900/40 overflow-hidden">
              {displayedRemoved.map((cat) => {
                const count = getProductCountForCategory(cat.id);
                return (
                  <div
                    key={cat.id}
                    data-removed-id={cat.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 shrink-0 grayscale opacity-60 flex items-center justify-center">
                        <CategoryArt category={cat} alt="" className="w-full h-full object-contain" />
                      </span>
                      <span className="text-xs sm:text-sm font-medium text-zinc-500 dark:text-zinc-400 line-through truncate">
                        {cat.name}
                      </span>
                      <span className="text-xs text-zinc-400 font-mono tabular-nums shrink-0">
                        {count} {count === 1 ? 'item' : 'items'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          const r = restoreCategory(cat.id);
                          say(r.ok, r.ok ? `"${cat.name}" is back in the shop.` : r.error || 'Could not restore.');
                        }}
                        className="h-8 px-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <RotateCcw size={12} />
                        <span>Restore</span>
                      </button>
                      {cat.custom && count === 0 && (
                        <button
                          type="button"
                          data-testid={`erase-category-${cat.id}`}
                          onClick={() => setPendingPurgeCategory(cat)}
                          className="h-8 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-600 hover:text-white border border-rose-200 dark:border-rose-900 rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <Trash2 size={12} />
                          <span>Erase</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Empty State */}
        {displayedActive.length === 0 && displayedRemoved.length === 0 && (
          <div className="py-10 px-4 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 space-y-2.5">
            <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              {q ? `No categories matching "${searchQuery.trim()}"` : `No ${filterMode} categories`}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {q ? 'Try another name or clear your search filter.' : 'Switch filters to view other categories.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setFilterMode('all');
              }}
              className="min-h-9 px-3.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        )}
      </div>
    </OwnerToolShell>
  );
};
