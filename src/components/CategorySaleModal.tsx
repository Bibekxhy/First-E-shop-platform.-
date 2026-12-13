import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Timer,
  Tag,
  AlertCircle,
  CheckCircle2,
  CalendarClock,
  SlidersHorizontal,
  Package,
  BarChart3,
  Bell,
  Download,
  Copy,
  Search,
  Ban,
  AlertTriangle,
  Link2,
  Sparkles,
  Palette
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { SHOP } from '../shopConfig';
import {
  categorySaleLive,
  categorySaleScheduled,
  categorySaleEndingSoon,
  categorySaleCovers,
  computePrice,
  formatSaleCountdown,
  timerMs
} from '../utils/pricing';
import { SALE_THEMES, saleThemeById, DEFAULT_SALE_THEME } from '../data/saleThemes';
import { itemCategoryId, getItemSubcategory } from '../data/categories';
import { SaleBoard, SaleBoardStyles } from './SaleBoard';
import { NoChangesNotice } from './NoChangesNotice';
import { OwnerToolShell } from './OwnerToolShell';
import { pickCategory, pickAll } from '../utils/categorySaleForm';
import { copyText } from '../utils/clipboard';
import {
  buildSalePromoCaption,
  downloadSalePoster,
  renderSalePosterDataUrl,
  type SalePosterFormat,
  type SalePosterInput
} from '../utils/salePoster';
import type { CategorySale, SaleTimerUnit } from '../utils/pricing';
import type { ProductItem } from '../types/store';
import { sanitizePageDecor, type PageDecorSettings } from '../data/pageDecorThemes';
import { CategorySaleDecorateTab } from './CategorySaleDecorateTab';

type ModalTab = 'setup' | 'decorate' | 'products' | 'promote';

const UNITS: Array<{ id: SaleTimerUnit; label: string }> = [
  { id: 'minutes', label: 'Minutes' },
  { id: 'hours', label: 'Hours' },
  { id: 'days', label: 'Days' },
  { id: 'weeks', label: 'Weeks' },
  { id: 'months', label: 'Months' },
  { id: 'years', label: 'Years' },
];

const QUICK_TIMERS: Array<{ label: string; value: string; unit: SaleTimerUnit }> = [
  { label: '6h', value: '6', unit: 'hours' },
  { label: '24h', value: '24', unit: 'hours' },
  { label: '3d', value: '3', unit: 'days' },
  { label: '7d', value: '7', unit: 'days' },
  { label: 'No limit', value: '', unit: 'days' },
];

const digits = (v: string, max: number) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, max);

// Keyboard: numbers only (letters, +, -, . and e are blocked)
const onlyNumberKeys = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.ctrlKey || e.metaKey || e.key.length > 1) return;
  if (!/^\d$/.test(e.key)) e.preventDefault();
};

const toLocalDatetimeInput = (ms: number | null | undefined): string => {
  if (!ms || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const fromLocalDatetimeInput = (s: string): number | null => {
  if (!s.trim()) return null;
  const ms = new Date(s).getTime();
  return Number.isFinite(ms) ? ms : null;
};

const normalizeSubMap = (map: Record<string, string[]> | undefined): Record<string, string[]> => {
  if (!map || typeof map !== 'object') return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(map)) {
    if (!Array.isArray(v)) continue;
    const clean = Array.from(new Set(v.map((x) => x.trim()).filter(Boolean))).sort();
    if (clean.length > 0) out[k] = clean;
  }
  return out;
};

const normalizeLowStockMap = (map: Record<string, number> | undefined): Record<string, number> => {
  if (!map || typeof map !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(map)) {
    const n = Math.floor(Number(v) || 0);
    if (n >= 1 && n <= 3) out[k] = n;
  }
  return out;
};

const ownerAuthHeaders = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const tok = sessionStorage.getItem('np_session_token');
    if (tok) h['Authorization'] = `Bearer ${tok}`;
  } catch { /* ignore */ }
  return h;
};

// Price tag that swings and fills with sale colour; sparkles pop when it is saved
export const TagOverlay: React.FC<{ done: boolean; title: string }> = ({ done, title }) =>
  createPortal(
    <div role="status" className="fixed inset-0 z-[300] flex flex-col items-center justify-center gap-2 text-center px-6 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150">
      <div style={{ position: 'relative', width: 'clamp(40px, 13vw, 56px)', aspectRatio: '120 / 110', animation: done ? 'tag-pop .5s ease-out' : 'tag-swing 1.2s ease-in-out infinite', transformOrigin: '30% 50%' }}>
        <img loading="lazy" decoding="async" src="/assets/tag-empty.png" alt="" draggable={false} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
        <img loading="lazy" decoding="async" src={done ? '/assets/tag-done.png' : '/assets/tag-fill.png'} alt="" draggable={false} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', animation: done ? 'none' : 'tag-fill 1.5s ease-in-out infinite' }} />
        {done && [0, 1, 2, 3, 4, 5].map((i) => (
          <span key={i} aria-hidden="true" style={{ position: 'absolute', left: '60%', top: '50%', width: 6, height: 6, borderRadius: 9999, background: i % 2 ? '#fde047' : '#fff', animation: `tag-spark .7s ease-out forwards`, ['--a' as string]: `${i * 60}deg` }} />
        ))}
      </div>
      <p className="text-sm font-bold text-white drop-shadow">{done ? 'Sale saved!' : title}</p>
      <p className="text-xs text-white/75">{done ? 'Every phone sees the new prices now.' : 'Please wait a moment'}</p>
      <style>{`
        @keyframes tag-fill { 0% { clip-path: inset(0 100% 0 0); } 70%,100% { clip-path: inset(0 0 0 0); } }
        @keyframes tag-swing { 0%,100% { transform: rotate(-9deg); } 50% { transform: rotate(9deg); } }
        @keyframes tag-pop { 0% { transform: scale(.7); } 60% { transform: scale(1.18); } 100% { transform: scale(1); } }
        @keyframes tag-spark { 0% { transform: rotate(var(--a)) translateX(0); opacity: 1; } 100% { transform: rotate(var(--a)) translateX(46px); opacity: 0; } }
      `}</style>
    </div>,
    document.body
  );

export const CategorySaleModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { settings, saveSettingsNow, categories, groups, orders } = useStore();
  const [activeTab, setActiveTab] = useState<ModalTab>('setup');
  const [phase, setPhase] = useState<'idle' | 'sending' | 'done'>('idle');
  const [phaseText, setPhaseText] = useState('');
  const saved: CategorySale = settings.categorySale || {};
  const choices = useMemo(() => categories.filter((c) => c.id !== 'new_arrivals'), [categories]);

  const [all, setAll] = useState<boolean>(Boolean(saved.allCategories));
  const [ids, setIds] = useState<string[]>(Array.isArray(saved.categoryIds) ? saved.categoryIds : []);
  const [subcategoryMap, setSubcategoryMap] = useState<Record<string, string[]>>(() => normalizeSubMap(saved.subcategoryMap));
  const [excludedIds, setExcludedIds] = useState<string[]>(() =>
    Array.isArray(saved.excludedProductIds) ? Array.from(new Set(saved.excludedProductIds)) : []
  );
  const [lowStockMap, setLowStockMap] = useState<Record<string, number>>(() => normalizeLowStockMap(saved.lowStockMap));
  const [mode, setMode] = useState<'price' | 'percent'>(saved.salePrice ? 'price' : saved.discountPercent ? 'percent' : 'price');
  const [salePrice, setSalePrice] = useState<string>(saved.salePrice ? String(saved.salePrice) : '');
  const [percent, setPercent] = useState<string>(saved.discountPercent ? String(saved.discountPercent) : '');
  const [timerValue, setTimerValue] = useState<string>(saved.timerValue ? String(saved.timerValue) : '');
  const [unit, setUnit] = useState<SaleTimerUnit>(saved.timerUnit || 'days');
  const [startMode, setStartMode] = useState<'now' | 'schedule'>(() =>
    saved.startsAt && saved.startsAt > Date.now() ? 'schedule' : 'now'
  );
  const [startsAtInput, setStartsAtInput] = useState<string>(() =>
    saved.startsAt && saved.startsAt > Date.now() ? toLocalDatetimeInput(saved.startsAt) : ''
  );
  const [notifyOnStart, setNotifyOnStart] = useState<boolean>(Boolean(saved.notifyOnStart));
  const [themeId, setThemeId] = useState<string>(saleThemeById(saved.themeId).id);
  const [pageDecor, setPageDecor] = useState<PageDecorSettings>(() => sanitizePageDecor(settings.pageDecor));
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [now, setNow] = useState(Date.now());

  // Tab 2: Product search
  const [productSearch, setProductSearch] = useState('');

  // Tab 3: Push stats, blast status & Promo poster
  const [pushStats, setPushStats] = useState<{ customerCount: number; deviceCount: number } | null>(null);
  const [pushBusy, setPushBusy] = useState<'launch' | 'ending_soon' | null>(null);
  const [pushFeedback, setPushFeedback] = useState<{ text: string; bad: boolean } | null>(null);
  const [posterFormat, setPosterFormat] = useState<SalePosterFormat>('square');
  const [posterPreview, setPosterPreview] = useState<string>('');
  const [posterBusy, setPosterBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'caption' | 'link' | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const live = categorySaleLive(saved, now);
  const scheduled = categorySaleScheduled(saved, now);
  const endingSoon = categorySaleEndingSoon(saved, now);
  const timedOut = Boolean(saved.active && saved.endsAt && now >= saved.endsAt);

  // Fetch push subscriber stats whenever Promote tab is opened
  useEffect(() => {
    if (activeTab !== 'promote') return;
    let cancelled = false;
    fetch('/api/owner/push/stats', { headers: ownerAuthHeaders(), credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && typeof d.deviceCount === 'number') {
          setPushStats({ customerCount: Number(d.customerCount) || 0, deviceCount: Number(d.deviceCount) || 0 });
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [activeTab]);

  // Initial snapshot comparison for hasChanges
  const initAll = Boolean(saved.allCategories);
  const initIds = Array.isArray(saved.categoryIds) ? saved.categoryIds : [];
  const initSubMap = useMemo(() => normalizeSubMap(saved.subcategoryMap), [saved.subcategoryMap]);
  const initExcluded = useMemo(
    () => (Array.isArray(saved.excludedProductIds) ? [...saved.excludedProductIds].sort() : []),
    [saved.excludedProductIds]
  );
  const initLowStock = useMemo(() => normalizeLowStockMap(saved.lowStockMap), [saved.lowStockMap]);
  const initMode = saved.salePrice ? 'price' : saved.discountPercent ? 'percent' : 'price';
  const initPriceNum = saved.salePrice || 0;
  const initPctNum = saved.discountPercent || 0;
  const initTimerNum = saved.timerValue || 0;
  const initUnit = saved.timerUnit || 'days';
  const initThemeId = saleThemeById(saved.themeId).id;
  const initStartsAt = saved.startsAt && saved.startsAt > Date.now() ? saved.startsAt : null;
  const initNotify = Boolean(saved.notifyOnStart);

  const curPriceNum = parseInt(salePrice, 10) || 0;
  const curPctNum = Math.min(90, parseInt(percent, 10) || 0);
  const curTimerNum = parseInt(timerValue, 10) || 0;
  const curStartsAt = startMode === 'schedule' ? fromLocalDatetimeInput(startsAtInput) : null;
  const idsSame = ids.length === initIds.length && ids.every((id) => initIds.includes(id));
  const subMapSame = JSON.stringify(normalizeSubMap(subcategoryMap)) === JSON.stringify(initSubMap);
  const excludedSame = JSON.stringify([...excludedIds].sort()) === JSON.stringify(initExcluded);
  const lowStockSame = JSON.stringify(normalizeLowStockMap(lowStockMap)) === JSON.stringify(initLowStock);
  const startsAtSame = (curStartsAt || null) === initStartsAt || (
    Boolean(curStartsAt && initStartsAt) && Math.abs((curStartsAt || 0) - (initStartsAt || 0)) < 60_000
  );

  const initPageDecor = useMemo(() => sanitizePageDecor(settings.pageDecor), [settings.pageDecor]);
  const cleanPageDecor = useMemo(() => sanitizePageDecor(pageDecor), [pageDecor]);
  const pageDecorSame = JSON.stringify(cleanPageDecor) === JSON.stringify(initPageDecor);

  const hasChanges =
    all !== initAll ||
    (!all && !idsSame) ||
    !subMapSame ||
    !excludedSame ||
    !lowStockSame ||
    mode !== initMode ||
    (mode === 'price' ? curPriceNum !== initPriceNum : curPctNum !== initPctNum) ||
    curTimerNum !== initTimerNum ||
    unit !== initUnit ||
    !startsAtSame ||
    notifyOnStart !== initNotify ||
    themeId !== initThemeId ||
    !pageDecorSame;

  const canSave = hasChanges || saveFailed;

  // All catalog products + category counts
  const { allProducts, categoryCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    const list: Array<{ item: ProductItem; catId: string; catName: string; subName: string }> = [];
    const catNameById = new Map(choices.map((c) => [c.id, c.name]));
    for (const g of groups) {
      for (const it of g.items || []) {
        const cid = itemCategoryId(it, g);
        counts.set(cid, (counts.get(cid) || 0) + 1);
        list.push({
          item: it,
          catId: cid,
          catName: catNameById.get(cid) || cid,
          subName: getItemSubcategory(it, g) || ''
        });
      }
    }
    return { allProducts: list, categoryCounts: { counts, total: list.length } };
  }, [groups, choices]);

  // Draft CategorySale object (active=true) used to evaluate live affected items & product preview prices
  const draftPreviewSale: CategorySale = useMemo(() => ({
    active: true,
    allCategories: all,
    categoryIds: all ? [] : ids,
    subcategoryMap: normalizeSubMap(subcategoryMap),
    excludedProductIds: excludedIds,
    lowStockMap: normalizeLowStockMap(lowStockMap),
    salePrice: mode === 'price' ? curPriceNum : 0,
    discountPercent: mode === 'percent' ? curPctNum : 0,
    timerValue: curTimerNum,
    timerUnit: unit,
    themeId
  }), [all, ids, subcategoryMap, excludedIds, lowStockMap, mode, curPriceNum, curPctNum, curTimerNum, unit, themeId]);

  // Products falling into the selected categories + subcategories (before exclusion toggle)
  const scopedProducts = useMemo(() => {
    const saleNoExclusions: CategorySale = { ...draftPreviewSale, excludedProductIds: [] };
    return allProducts.filter(({ item, catId, subName }) =>
      categorySaleCovers(saleNoExclusions, catId, { productId: item.id, subcategory: subName })
    );
  }, [allProducts, draftPreviewSale]);

  const affectedItemsCount = useMemo(() => {
    const excludedSet = new Set(excludedIds);
    return scopedProducts.filter(({ item }) => !excludedSet.has(item.id)).length;
  }, [scopedProducts, excludedIds]);

  const filteredScopedProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return scopedProducts;
    return scopedProducts.filter(({ item, catName, subName }) =>
      item.name.toLowerCase().includes(q) ||
      catName.toLowerCase().includes(q) ||
      subName.toLowerCase().includes(q) ||
      (item.code || '').toLowerCase().includes(q)
    );
  }, [scopedProducts, productSearch]);

  // Selected categories that have subcategories (for subcategory targeting controls)
  const selectedCatsWithSubs = useMemo(() => {
    const activeCatList = all ? choices : choices.filter((c) => ids.includes(c.id));
    return activeCatList.filter((c) => (c.subs || []).filter((s) => !s.hidden).length > 0);
  }, [all, choices, ids]);

  const choiceIds = useMemo(() => choices.map((c) => c.id), [choices]);
  const toggleCategory = (id: string) => {
    const next = pickCategory({ all, ids }, id, choiceIds);
    setAll(next.all);
    setIds(next.ids);
  };
  const toggleAll = () => {
    const next = pickAll({ all, ids });
    setAll(next.all);
    setIds(next.ids);
  };
  const clearCategories = () => {
    setAll(false);
    setIds([]);
    setSubcategoryMap({});
  };

  const toggleSubcategory = (catId: string, subName: string) => {
    setSubcategoryMap((prev) => {
      const current = prev[catId] || [];
      const exists = current.some((x) => x.toLowerCase() === subName.toLowerCase());
      const nextList = exists
        ? current.filter((x) => x.toLowerCase() !== subName.toLowerCase())
        : [...current, subName];
      const next = { ...prev };
      if (nextList.length === 0) delete next[catId];
      else next[catId] = nextList;
      return next;
    });
  };

  const toggleExcludedProduct = (productId: string) => {
    setExcludedIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };

  const setProductLowStock = (productId: string, qty: number | null) => {
    setLowStockMap((prev) => {
      const next = { ...prev };
      if (!qty || qty < 1 || qty > 3) delete next[productId];
      else next[productId] = qty;
      return next;
    });
  };

  // Live Sale Performance Counter (computed from real store orders during this sale window)
  const salePerformance = useMemo(() => {
    const productById = new Map<string, { item: ProductItem; catId: string; subName: string }>();
    for (const p of allProducts) productById.set(p.item.id, p);

    const activeSale = saved.active ? saved : draftPreviewSale;
    const windowStart = saved.startedAt || saved.startsAt || 0;
    const invalidStatuses = new Set(['cancelled', 'rejected', 'returned']);

    let saleOrders = 0;
    let itemsSold = 0;
    let revenue = 0;
    let discountGiven = 0;

    for (const ord of orders || []) {
      if (!ord || invalidStatuses.has(ord.status)) continue;
      const createdMs = Date.parse(ord.createdAt || '');
      if (windowStart > 0 && Number.isFinite(createdMs) && createdMs < windowStart) continue;

      let orderHadSaleItem = false;
      for (const it of ord.items || []) {
        if (!it || it.outOfStock) continue;
        const qty = Math.max(1, Number(it.quantity) || 1);
        const paidUnit = Math.max(0, Number(it.price) || 0);
        const catalogRef = productById.get(it.productId);
        const origUnit = catalogRef ? Math.max(0, Number(catalogRef.item.price) || 0) : paidUnit;
        const catId = catalogRef ? catalogRef.catId : String(it.category || '');
        const subName = catalogRef ? catalogRef.subName : '';

        const covered = categorySaleCovers({ ...activeSale, active: true, endsAt: null, startsAt: null }, catId, {
          productId: it.productId,
          subcategory: subName
        });
        const unitSaved = Math.max(0, origUnit - paidUnit);
        if (covered || unitSaved > 0) {
          orderHadSaleItem = true;
          itemsSold += qty;
          revenue += paidUnit * qty;
          discountGiven += unitSaved * qty;
        }
      }
      if (orderHadSaleItem) saleOrders += 1;
    }

    return { saleOrders, itemsSold, revenue, discountGiven, hasWindow: windowStart > 0 };
  }, [orders, allProducts, saved, draftPreviewSale]);

  const build = (active: boolean): CategorySale | string => {
    const price = mode === 'price' ? parseInt(salePrice, 10) || 0 : 0;
    const pct = mode === 'percent' ? Math.min(90, parseInt(percent, 10) || 0) : 0;
    const tv = parseInt(timerValue, 10) || 0;
    if (active) {
      if (!all && ids.length === 0) return 'Choose All or at least one category first.';
      if (price <= 0 && pct <= 0) return mode === 'price' ? 'Type a Sale price first.' : 'Type a Discount % first.';
    }

    let startsAt: number | null = null;
    if (active && startMode === 'schedule') {
      const parsed = fromLocalDatetimeInput(startsAtInput);
      if (!parsed) return 'Pick a start date and time for your scheduled sale.';
      if (parsed <= Date.now() - 60_000 && (!saved.startsAt || Math.abs(parsed - saved.startsAt) > 60_000)) {
        return 'Scheduled start time must be in the future.';
      }
      startsAt = parsed;
    }

    const baseStart = startsAt && startsAt > Date.now() ? startsAt : Date.now();
    const sameTimer = saved.timerValue === tv && saved.timerUnit === unit && (saved.startsAt || null) === (startsAt || null);
    let endsAt: number | null = null;
    if (active && tv > 0) {
      endsAt = saved.active && saved.endsAt && sameTimer && !timedOut
        ? saved.endsAt
        : baseStart + timerMs(tv, unit);
    }

    const startedAt = active
      ? (startsAt && startsAt > Date.now()
          ? startsAt
          : live && saved.startedAt
          ? saved.startedAt
          : Date.now())
      : (saved.startedAt || null);

    // Keep subcategoryMap only for currently selected categories
    const cleanSubs = normalizeSubMap(subcategoryMap);
    const activeCatSet = new Set(all ? choiceIds : ids);
    const scopedSubs: Record<string, string[]> = {};
    for (const [cid, list] of Object.entries(cleanSubs)) {
      if (activeCatSet.has(cid)) scopedSubs[cid] = list;
    }

    return {
      active,
      allCategories: all,
      categoryIds: all ? [] : ids,
      subcategoryMap: scopedSubs,
      excludedProductIds: excludedIds,
      lowStockMap: normalizeLowStockMap(lowStockMap),
      salePrice: price || 0,
      discountPercent: pct || 0,
      timerValue: tv || 0,
      timerUnit: unit,
      startsAt,
      startedAt,
      endsAt,
      notifyOnStart,
      themeId
    };
  };

  const fireSaleBroadcast = async (kind: 'launch' | 'ending_soon', customMsg?: string) => {
    setPushBusy(kind);
    setPushFeedback(null);
    try {
      const res = await fetch('/api/owner/push/sale-broadcast', {
        method: 'POST',
        headers: ownerAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify({ kind, customMessage: customMsg })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setPushFeedback({ text: data?.error || 'Could not send notification right now.', bad: true });
        return null;
      }
      const total = Number(data.totalDevices) || 0;
      const sent = Number(data.sent) || 0;
      const feedbackText = total === 0
        ? 'No customers have enabled push notifications yet.'
        : `Sent to ${sent} of ${total} subscribed ${total === 1 ? 'device' : 'devices'}.`;
      setPushFeedback({ text: feedbackText, bad: false });
      setPushStats({ customerCount: Number(data.customerCount) || 0, deviceCount: total });
      return { sent, total };
    } catch {
      setPushFeedback({ text: 'Network error sending sale notification.', bad: true });
      return null;
    } finally {
      setPushBusy(null);
    }
  };

  const persist = async (next: CategorySale, okText: string, doneTitle: string, shouldBroadcast = false) => {
    setPhase('sending');
    setPhaseText(doneTitle);
    let ok = false;
    try { ok = await saveSettingsNow({ categorySale: next, pageDecor: cleanPageDecor }, { deferBeforeMs: 1300 }); } catch { ok = false; }
    if (!ok) {
      setSaveFailed(true);
      setPhase('idle');
      setMsg({ text: 'Could not reach the server. Nothing was changed—check the internet and press Save again.', bad: true });
      return;
    }
    let finalMsg = okText;
    if (shouldBroadcast && next.active && (!next.startsAt || next.startsAt <= Date.now())) {
      const r = await fireSaleBroadcast('launch');
      if (r && r.total > 0) {
        finalMsg = `${okText} Notified ${r.sent} subscribed ${r.sent === 1 ? 'device' : 'devices'}.`;
      }
    }
    setSaveFailed(false);
    setPhase('done');
    await new Promise((r) => window.setTimeout(r, 1100));
    setPhase('idle');
    setMsg({ text: finalMsg, bad: false });
    window.setTimeout(() => setMsg(null), 3500);
  };

  const commit = (active: boolean, okText: string, force = false, triggerPush = false) => {
    if (phase !== 'idle' || (!canSave && !force)) return;
    const next = build(active);
    if (typeof next === 'string') { setMsg({ text: next, bad: true }); return; }
    const isScheduledLaunch = Boolean(active && next.startsAt && next.startsAt > Date.now());
    const finalOk = isScheduledLaunch ? 'Sale scheduled. It will activate automatically on time.' : okText;
    const title = isScheduledLaunch ? 'Scheduling your sale…' : active ? 'Starting your sale…' : 'Saving your sale…';
    void persist(next, finalOk, title, triggerPush && !isScheduledLaunch);
  };

  const toggle = () => {
    if (phase !== 'idle') return;
    if (saved.active && !timedOut) {
      void persist(
        {
          ...saved,
          active: false,
          startsAt: null,
          endsAt: null,
          themeId
        },
        'Sale is OFF. Prices are back to normal.',
        'Switching sale off…'
      );
    } else {
      commit(true, 'Sale is ON for the chosen categories.', true, notifyOnStart);
    }
  };

  const previewBig = mode === 'price' ? (salePrice || '999') : `${Math.min(90, parseInt(percent, 10) || 50)}%`;
  const previewSmall = mode === 'price' ? 'ONLY' : 'OFF';
  const offerLabel = mode === 'price' ? `Rs. ${previewBig} Only` : `${previewBig} Off`;
  const scopeSummary = all
    ? 'All categories'
    : ids.length === 0
      ? 'No categories selected'
      : ids.length === 1
        ? (choices.find((c) => c.id === ids[0])?.name || '1 category')
        : ids.length === 2
          ? ids.map((id) => choices.find((c) => c.id === id)?.name || id).join(' & ')
          : `${ids.length} categories`;

  const subScopeSummary = useMemo(() => {
    const allSubs: string[] = [];
    for (const list of Object.values(normalizeSubMap(subcategoryMap))) {
      for (const s of list) allSubs.push(s);
    }
    if (allSubs.length === 0) return '';
    return allSubs.length <= 4 ? allSubs.join(', ') : `${allSubs.slice(0, 3).join(', ')} +${allSubs.length - 3} more`;
  }, [subcategoryMap]);

  const saleUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const singleCat = !all && ids.length === 1 ? `&cat=${encodeURIComponent(ids[0])}` : '';
    return `${origin}/?sale=1${singleCat}`;
  }, [all, ids]);

  const posterInput: SalePosterInput = useMemo(() => {
    let countdownText = '';
    if (scheduled && saved.startsAt) {
      countdownText = `Starts in ${formatSaleCountdown(saved.startsAt - now)}`;
    } else if (live && saved.endsAt) {
      countdownText = `Ends in ${formatSaleCountdown(saved.endsAt - now)}`;
    } else if (curTimerNum > 0) {
      countdownText = `Limited ${curTimerNum} ${unit} offer`;
    }
    return {
      shopName: settings.shopName || SHOP.appName,
      offerBig: previewBig,
      offerSmall: previewSmall,
      offerLabel,
      scopeLabel: scopeSummary,
      subScopeLabel: subScopeSummary || undefined,
      countdownText: countdownText || undefined,
      phone: settings.phone,
      whatsapp: settings.whatsapp,
      location: settings.location,
      saleUrl,
      themeId,
      scheduled
    };
  }, [
    settings.shopName,
    settings.phone,
    settings.whatsapp,
    settings.location,
    previewBig,
    previewSmall,
    offerLabel,
    scopeSummary,
    subScopeSummary,
    scheduled,
    live,
    saved.startsAt,
    saved.endsAt,
    curTimerNum,
    unit,
    saleUrl,
    themeId,
    // Deliberately refresh poster preview by minute, not every second
    Math.floor(now / 60_000)
  ]);

  const promoCaption = useMemo(() => buildSalePromoCaption(posterInput), [posterInput]);

  useEffect(() => {
    if (activeTab !== 'promote') return;
    let cancelled = false;
    void renderSalePosterDataUrl(posterInput, posterFormat).then((url) => {
      if (!cancelled) setPosterPreview(url);
    });
    return () => { cancelled = true; };
  }, [activeTab, posterInput, posterFormat]);

  // Tab 3: Products status filter
  const [productFilter, setProductFilter] = useState<'all' | 'included' | 'excluded'>('all');

  const filteredProductsByStatus = useMemo(() => {
    if (productFilter === 'all') return filteredScopedProducts;
    const excludedSet = new Set(excludedIds);
    return filteredScopedProducts.filter(({ item }) =>
      productFilter === 'excluded' ? excludedSet.has(item.id) : !excludedSet.has(item.id)
    );
  }, [filteredScopedProducts, productFilter, excludedIds]);

  const inputCls =
    'w-full min-h-10 px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-50 text-sm font-semibold font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition-colors';

  const statusLabel = live ? 'Live' : scheduled ? 'Scheduled' : timedOut ? 'Timer expired' : 'Off';
  const statusTone = live
    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
    : scheduled || timedOut
    ? 'text-amber-600 dark:text-amber-400 font-semibold'
    : 'text-zinc-500 dark:text-zinc-400 font-medium';

  const subtitleNode = (
    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
      <span className={statusTone}>{statusLabel}</span>
      <span aria-hidden="true">·</span>
      <span>
        {scheduled && saved.startsAt
          ? `Starts in ${formatSaleCountdown(saved.startsAt - now)}`
          : live && saved.endsAt
          ? `Ends in ${formatSaleCountdown(saved.endsAt - now)}`
          : scopeSummary}
      </span>
      {affectedItemsCount > 0 && (
        <>
          <span aria-hidden="true">·</span>
          <span>{affectedItemsCount} items</span>
        </>
      )}
    </span>
  );

  const overridesCount = excludedIds.length + Object.keys(normalizeLowStockMap(lowStockMap)).length;
  const lowStockCount = Object.keys(normalizeLowStockMap(lowStockMap)).length;

  const footerNode = (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div className="min-w-0">
        {!canSave ? (
          <NoChangesNotice show={!canSave} />
        ) : (
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            Unsaved changes ready to publish across all devices.
          </p>
        )}
      </div>
      <div className="flex items-center justify-end gap-2 shrink-0">
        <button
          type="button"
          onClick={onClose}
          disabled={phase !== 'idle'}
          className="min-h-10 px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[13px] font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors whitespace-nowrap"
        >
          Close
        </button>
        <button
          type="button"
          disabled={phase !== 'idle' || !canSave}
          onClick={() =>
            commit(
              Boolean(live || scheduled),
              live || scheduled
                ? 'Saved. Sale & page decoration updated.'
                : !pageDecorSame && activeTab === 'decorate'
                ? 'Page decoration saved.'
                : 'Saved. Switch the sale ON to start it.'
            )
          }
          className={`min-h-10 px-5 text-[13px] font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
            phase === 'idle' && canSave
              ? 'bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white cursor-pointer shadow-xs'
              : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-400 dark:text-zinc-500 border border-zinc-200 dark:border-zinc-800 cursor-not-allowed'
          }`}
        >
          <Check size={15} />
          <span>Save Changes</span>
        </button>
      </div>
    </div>
  );

  const bannerThemeGrid = (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
          Banner &amp; Ambience Theme
        </span>
        <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
          {saleThemeById(themeId).name}
        </span>
      </div>
      <div role="radiogroup" aria-label="Sale board theme" className="grid grid-cols-3 gap-2">
        {SALE_THEMES.map((t) => {
          const on = t.id === themeId;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={t.name}
              onClick={() => setThemeId(t.id)}
              className={`relative rounded-xl overflow-hidden border-2 cursor-pointer transition-all active:scale-95 bg-zinc-200 dark:bg-zinc-800 ${
                on
                  ? 'border-emerald-600 ring-2 ring-emerald-500/25'
                  : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600'
              }`}
              style={{ aspectRatio: '3 / 2' }}
            >
              <img src={t.thumb} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 w-full h-full object-cover" />
              <span className="absolute inset-x-0 bottom-0 px-1.5 py-1 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white text-[11px] font-semibold leading-tight text-center truncate">
                {t.name}
              </span>
              {t.id === DEFAULT_SALE_THEME && (
                <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[11px] font-medium leading-none">
                  Default
                </span>
              )}
              {on && (
                <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xs">
                  <Check size={10} strokeWidth={3.5} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <OwnerToolShell
      toolId="category_sale"
      title="Category Sale"
      subtitle={subtitleNode}
      icon={<Tag size={17} />}
      maxWidthClass="max-w-5xl"
      bodyClassName="flex-1 min-h-0 flex flex-col overflow-hidden"
      ariaLabel="Category sale"
      hiddenContent={phase !== 'idle'}
      disableClose={phase !== 'idle'}
      onClose={onClose}
      footer={footerNode}
      portalOverlay={phase !== 'idle' ? <TagOverlay done={phase === 'done'} title={phaseText} /> : null}
    >
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* ================================================================
            UNIFIED FIXED CONTROL HEADER (IDENTICAL ACROSS ALL 4 TABS — 0px JUMP)
           ================================================================ */}
        <div className="shrink-0 bg-white dark:bg-zinc-950 border-b border-zinc-200 dark:border-zinc-800">
          {/* Feedback Toast Strip */}
          {msg && (
            <div
              role="status"
              className={`px-4 sm:px-6 py-2.5 border-b text-xs font-medium flex items-center gap-2 ${
                msg.bad
                  ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900'
                  : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900'
              }`}
            >
              {msg.bad ? <AlertCircle size={15} className="shrink-0" /> : <CheckCircle2 size={15} className="shrink-0" />}
              <span>{msg.text}</span>
            </div>
          )}

          {/* Master Sale Status & Switch Row */}
          <div
            className={`px-4 sm:px-6 py-3 flex items-center justify-between gap-4 border-b border-zinc-200/80 dark:border-zinc-800/80 transition-colors ${
              live
                ? 'bg-emerald-50/50 dark:bg-emerald-950/15'
                : scheduled || timedOut
                ? 'bg-amber-50/50 dark:bg-amber-950/15'
                : 'bg-zinc-50/60 dark:bg-zinc-900/40'
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-50 leading-snug">
                  {live
                    ? endingSoon
                      ? 'Sale is Live · Ending Soon'
                      : 'Sale is Live'
                    : scheduled
                    ? 'Sale Scheduled'
                    : timedOut
                    ? 'Sale Ended (Timer Expired)'
                    : 'Sale is Off'}
                </p>
                <span className="text-xs text-zinc-400 dark:text-zinc-600 hidden sm:inline" aria-hidden="true">·</span>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 inline-flex items-center gap-1.5 tabular-nums">
                  {scheduled ? <CalendarClock size={13} className="shrink-0" /> : <Timer size={13} className="shrink-0" />}
                  <span>
                    {scheduled && saved.startsAt
                      ? `Starts in ${formatSaleCountdown(saved.startsAt - now)} · Switch off to cancel`
                      : live && saved.endsAt
                      ? `Ends in ${formatSaleCountdown(saved.endsAt - now)}`
                      : live
                      ? 'Active until switched off'
                      : startMode === 'schedule'
                      ? 'Switch on to schedule this sale'
                      : 'Switch on to publish sale prices and banner'}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <span className="hidden sm:inline text-xs font-medium text-zinc-500 dark:text-zinc-400">
                {live || scheduled ? 'On' : 'Off'}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={live || scheduled}
                onClick={toggle}
                className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer shrink-0 ${
                  live ? 'bg-emerald-600' : scheduled ? 'bg-amber-500' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow-sm transition-transform ${
                    live || scheduled ? 'translate-x-5 left-0.5' : 'translate-x-0 left-0.5'
                  }`}
                />
                <span className="sr-only">{live || scheduled ? 'Turn sale off' : 'Turn sale on'}</span>
              </button>
            </div>
          </div>

          {/* Clean Single-Row Underline Navigation Tabs */}
          <div
            role="tablist"
            aria-label="Category sale workspace"
            className="px-4 sm:px-6 flex items-center gap-1 sm:gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {([
              { id: 'setup', label: 'Setup', icon: SlidersHorizontal, meta: null },
              { id: 'decorate', label: 'Decorate Page', icon: Palette, meta: cleanPageDecor.themeId !== 'default' ? 'Active' : null },
              { id: 'products', label: 'Products & Stock', icon: Package, meta: overridesCount > 0 ? String(overridesCount) : null },
              { id: 'promote', label: 'Stats & Promote', icon: BarChart3, meta: salePerformance.saleOrders > 0 ? String(salePerformance.saleOrders) : null },
            ] as const).map(({ id, label, icon: Icon, meta }) => {
              const selected = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(id)}
                  className={`relative min-h-11 px-3 py-2.5 text-[13px] inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    selected
                      ? 'text-zinc-900 dark:text-zinc-50 font-semibold'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 font-medium'
                  }`}
                >
                  <Icon size={14} className={selected ? 'text-emerald-600 dark:text-emerald-400 shrink-0' : 'shrink-0'} />
                  <span>{label}</span>
                  {meta !== null && (
                    <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      ({meta})
                    </span>
                  )}
                  {selected && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-emerald-600 dark:bg-emerald-400"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* ================================================================
            TAB 2: DECORATE PAGE (Festive & Offer Storefront Glow-Up)
           ================================================================ */}
        {activeTab === 'decorate' && (
          <CategorySaleDecorateTab
            value={pageDecor}
            onChange={setPageDecor}
            shopName={settings.shopName || SHOP.appName}
            isSaleLive={live || Boolean(settings.isDiscountActive && (Number(settings.discountPercent) || 0) > 0)}
            offerSummaryLabel={
              mode === 'price' && curPriceNum > 0
                ? `Rs. ${curPriceNum}/- Only`
                : mode === 'percent' && curPctNum > 0
                ? `${curPctNum}% OFF`
                : settings.isDiscountActive && (Number(settings.discountPercent) || 0) > 0
                ? `${Math.round(Number(settings.discountPercent))}% OFF`
                : ''
            }
          />
        )}

        {/* ================================================================
            TAB 1: SETUP (Pricing, Scope, Schedule & Timer | Static Right Preview)
           ================================================================ */}
        {activeTab === 'setup' && (
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            {/* Mobile / Tablet Static Top Preview Bar (sits outside scroll container — 0px movement) */}
            <div
              data-testid="setup-static-preview-mobile"
              className="lg:hidden shrink-0 px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-zinc-900/50 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                  Live Preview
                </p>
                <p className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-50 tabular-nums truncate mt-0.5">
                  {offerLabel} · {scopeSummary}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                  {saleThemeById(themeId).name}
                </p>
              </div>
              <div className="w-24 shrink-0 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-1">
                <SaleBoard
                  theme={saleThemeById(themeId)}
                  big={previewBig}
                  small={previewSmall}
                  line1={mode === 'price' ? 'SALE' : 'UP TO'}
                  decorate={false}
                />
                <SaleBoardStyles />
              </div>
            </div>

            {/* Left Column: Independently Scrollable Setup Form */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6 sm:py-5 space-y-6">
              {/* 1. Discount Pricing */}
              <section className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                    Discount Pricing
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    {mode === 'price'
                      ? 'Higher-priced items drop to this flat price and replace existing product discounts.'
                      : 'Applies this percentage off selected items (up to 90%) and replaces product discounts.'}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                  <div
                    role="radiogroup"
                    aria-label="Sale type"
                    className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800"
                  >
                    {([['price', 'Flat Price'], ['percent', 'Percent Off']] as const).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={mode === id}
                        onClick={() => setMode(id)}
                        className={`min-h-9 px-2.5 rounded-lg text-[13px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          mode === id
                            ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 font-semibold shadow-2xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {mode === 'price' ? (
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-zinc-400 pointer-events-none">
                        Rs.
                      </span>
                      <input
                        id="sale-price"
                        aria-label="Sale price"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        autoComplete="off"
                        value={salePrice}
                        onKeyDown={onlyNumberKeys}
                        onChange={(e) => setSalePrice(digits(e.target.value, 7))}
                        placeholder="999"
                        className={`${inputCls} pl-10`}
                      />
                    </div>
                  ) : (
                    <div className="relative">
                      <input
                        id="sale-pct"
                        aria-label="Discount percent"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        autoComplete="off"
                        value={percent}
                        onKeyDown={onlyNumberKeys}
                        onChange={(e) => setPercent(String(Math.min(90, parseInt(digits(e.target.value, 2) || '0', 10)) || '').replace(/^0$/, ''))}
                        placeholder="20"
                        className={`${inputCls} pr-9`}
                      />
                      <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-zinc-400 pointer-events-none">
                        %
                      </span>
                    </div>
                  )}
                </div>
              </section>

              <hr className="border-zinc-200 dark:border-zinc-800" />

              {/* 2. Categories & Subcategory Scope */}
              <section className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                      Categories &amp; Scope
                    </h3>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
                      {scopeSummary} · {affectedItemsCount} {affectedItemsCount === 1 ? 'item' : 'items'}
                      {excludedIds.length > 0 ? ` · ${excludedIds.length} excluded` : ''}
                    </p>
                  </div>
                  {(all || ids.length > 0) && (
                    <button
                      type="button"
                      onClick={clearCategories}
                      className="text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                    >
                      Clear selection
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={toggleAll}
                    aria-pressed={all}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-9 rounded-xl text-[13px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      all
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    {all && <Check size={13} />}
                    <span>All Categories</span>
                    <span className={`font-mono text-xs tabular-nums ${all ? 'text-emerald-100' : 'text-zinc-400'}`}>
                      {categoryCounts.total}
                    </span>
                  </button>
                  {choices.map((c) => {
                    const on = all || ids.includes(c.id);
                    const count = categoryCounts.counts.get(c.id) || 0;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleCategory(c.id)}
                        aria-pressed={on}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-9 rounded-xl text-[13px] border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          on
                            ? 'bg-emerald-600 text-white border-emerald-600 font-semibold'
                            : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-700 font-medium'
                        }`}
                      >
                        {on && <Check size={13} />}
                        <span>{c.name}</span>
                        <span className={`font-mono text-xs tabular-nums ${on ? 'text-emerald-100' : 'text-zinc-400'}`}>
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Subcategory Targeting */}
                {selectedCatsWithSubs.length > 0 && (
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-3">
                    <div>
                      <p className="text-[13px] font-semibold text-zinc-800 dark:text-zinc-200">
                        Subcategory Targeting (Optional)
                      </p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                        Leave unselected to include the whole category, or pick specific subcategories.
                      </p>
                    </div>
                    <div className="space-y-2.5">
                      {selectedCatsWithSubs.map((cat) => {
                        const visibleSubs = (cat.subs || []).filter((s) => !s.hidden);
                        const picked = subcategoryMap[cat.id] || [];
                        return (
                          <div key={`sub-pick-${cat.id}`} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-zinc-700 dark:text-zinc-300">{cat.name}</span>
                              {picked.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => setSubcategoryMap((prev) => {
                                    const next = { ...prev };
                                    delete next[cat.id];
                                    return next;
                                  })}
                                  className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline cursor-pointer whitespace-nowrap"
                                >
                                  Reset to all {cat.name}
                                </button>
                              ) : (
                                <span className="text-zinc-400">All subcategories</span>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {visibleSubs.map((sub) => {
                                const activeSub = picked.some((x) => x.toLowerCase() === sub.name.toLowerCase());
                                return (
                                  <button
                                    key={`${cat.id}-${sub.id}`}
                                    type="button"
                                    aria-pressed={activeSub}
                                    onClick={() => toggleSubcategory(cat.id, sub.name)}
                                    className={`px-2.5 py-1 min-h-8 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                                      activeSub
                                        ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 border-zinc-900 dark:border-zinc-100 font-semibold'
                                        : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:border-zinc-400'
                                    }`}
                                  >
                                    {sub.name}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>

              <hr className="border-zinc-200 dark:border-zinc-800" />

              {/* 3. Schedule, Countdown Timer & Alerts */}
              <section className="space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                    Schedule &amp; Countdown
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Choose when the sale begins, how long it runs, and whether to notify shoppers.
                  </p>
                </div>

                {/* Start Time */}
                <div className="space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Start Time
                    </span>
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 sm:w-64">
                      {([['now', 'Start now'], ['schedule', 'Schedule later']] as const).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            setStartMode(id);
                            if (id === 'schedule' && !startsAtInput) {
                              const nextHour = Math.ceil((Date.now() + 3600_000) / 300_000) * 300_000;
                              setStartsAtInput(toLocalDatetimeInput(nextHour));
                            }
                          }}
                          className={`min-h-8 px-2.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                            startMode === id
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 font-semibold shadow-2xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {startMode === 'schedule' && (
                    <div className="space-y-1.5 pt-1">
                      <input
                        type="datetime-local"
                        aria-label="Scheduled sale start date and time"
                        value={startsAtInput}
                        min={toLocalDatetimeInput(Date.now() + 60_000)}
                        onChange={(e) => setStartsAtInput(e.target.value)}
                        className={inputCls}
                      />
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        Shoppers see a “Sale Coming Soon” teaser until this time, then discounted prices activate automatically.
                      </p>
                    </div>
                  )}
                </div>

                {/* Countdown Timer */}
                <div className="space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300" htmlFor="sale-timer">
                      Countdown Timer (Optional)
                    </label>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {QUICK_TIMERS.map((preset) => {
                        const active = timerValue === preset.value && (preset.value === '' || unit === preset.unit);
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              setTimerValue(preset.value);
                              setUnit(preset.unit);
                            }}
                            className={`min-h-8 px-2.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 font-semibold'
                                : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-[1fr_auto] gap-2">
                    <input
                      id="sale-timer"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="off"
                      value={timerValue}
                      onKeyDown={onlyNumberKeys}
                      onChange={(e) => setTimerValue(digits(e.target.value, 4))}
                      placeholder="0 (no time limit)"
                      className={inputCls}
                    />
                    <select
                      value={unit}
                      onChange={(e) => setUnit(e.target.value as SaleTimerUnit)}
                      aria-label="Timer unit"
                      className="min-h-10 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 text-[13px] font-semibold cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500/40 shrink-0"
                    >
                      {UNITS.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
                    </select>
                  </div>

                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Leave blank or 0 to stay live until turned off. Under 2 hours left activates “Ending Soon” urgency mode.
                  </p>
                </div>

                {/* Auto Push Alert on Launch */}
                <label className="flex items-start gap-3 p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifyOnStart}
                    onChange={(e) => setNotifyOnStart(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                  />
                  <span className="text-xs leading-relaxed">
                    <span className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 block">
                      Send push alert to subscribed shoppers when switched ON
                    </span>
                    <span className="text-zinc-500 dark:text-zinc-400">
                      Notifies opted-in customers immediately with the offer and countdown.
                    </span>
                  </span>
                </label>

                {/* Mobile / Tablet Banner Theme Swatches */}
                <div className="lg:hidden pt-4 border-t border-zinc-200 dark:border-zinc-800">
                  {bannerThemeGrid}
                </div>
              </section>
            </div>

            {/* Desktop Static Right Column: Live Storefront Banner Preview & Theme Swatches */}
            <aside
              data-testid="setup-static-preview-desktop"
              className="hidden lg:flex lg:flex-col lg:w-[376px] xl:w-[404px] shrink-0 border-l border-zinc-200 dark:border-zinc-800 bg-zinc-50/75 dark:bg-zinc-900/40 p-5 space-y-5 overflow-y-auto overscroll-contain"
            >
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                  Live Storefront Preview
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
                  {offerLabel} · {scopeSummary} · {affectedItemsCount} {affectedItemsCount === 1 ? 'item' : 'items'}
                </p>
              </div>

              <div className="flex justify-center py-4 px-4 rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                <div className="w-44">
                  <SaleBoard
                    theme={saleThemeById(themeId)}
                    big={previewBig}
                    small={previewSmall}
                    line1={mode === 'price' ? 'SALE' : 'UP TO'}
                    decorate={false}
                  />
                  <SaleBoardStyles />
                </div>
              </div>

              {bannerThemeGrid}
            </aside>
          </div>
        )}

        {/* ================================================================
            TAB 3: PRODUCTS & STOCK (Single-scroll workspace — no nested scroll)
           ================================================================ */}
        {activeTab === 'products' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Fixed Filter & Search Toolbar */}
            <div className="shrink-0 px-4 sm:px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                    Product Exclusions &amp; Low-Stock Urgency
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                    {affectedItemsCount} included · {excludedIds.length} excluded · {lowStockCount} low-stock tagged
                  </p>
                </div>
                {excludedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setExcludedIds([])}
                    className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer self-start sm:self-auto whitespace-nowrap"
                  >
                    Re-include all ({excludedIds.length})
                  </button>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1 min-w-0">
                  <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Search products by name, category, or code..."
                    className="w-full min-h-10 pl-10 pr-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                </div>

                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 self-start sm:self-auto shrink-0">
                  {([
                    { id: 'all', label: `All (${scopedProducts.length})` },
                    { id: 'included', label: `Included (${affectedItemsCount})` },
                    { id: 'excluded', label: `Excluded (${excludedIds.length})` },
                  ] as const).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setProductFilter(tab.id)}
                      className={`min-h-8 px-2.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap tabular-nums ${
                        productFilter === tab.id
                          ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 font-semibold shadow-2xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Independently Scrollable Product Rows */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4">
              {scopedProducts.length === 0 ? (
                <div className="py-12 px-4 text-center rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 space-y-2">
                  <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                    No categories selected yet
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Choose at least one category in Setup to manage product exclusions and low-stock tags.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('setup')}
                    className="mt-1 min-h-9 px-4 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer hover:opacity-90 transition-opacity"
                  >
                    Go to Setup
                  </button>
                </div>
              ) : filteredProductsByStatus.length === 0 ? (
                <div className="py-12 px-4 text-center rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400">
                  {productSearch.trim()
                    ? `No sale products match “${productSearch}”.`
                    : `No ${productFilter} products in this sale.`}
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 overflow-hidden">
                  {filteredProductsByStatus.map(({ item, catId, catName, subName }) => {
                    const isExcluded = excludedIds.includes(item.id);
                    const previewPrice = computePrice(
                      item.price,
                      catId,
                      { ...settings, categorySale: draftPreviewSale },
                      now,
                      { productId: item.id, subcategory: subName }
                    );
                    const overrideStock = lowStockMap[item.id] || 0;
                    const productStock = typeof item.stockQty === 'number' && item.stockQty >= 1 && item.stockQty <= 3 ? Math.floor(item.stockQty) : 0;

                    return (
                      <div
                        key={item.id}
                        className={`px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                          isExcluded
                            ? 'bg-zinc-50/90 dark:bg-zinc-950/60 opacity-75'
                            : 'hover:bg-zinc-50/60 dark:hover:bg-zinc-900/80'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <img
                            src={item.imageUrl || item.images?.[0]}
                            alt={item.name}
                            loading="lazy"
                            className="w-12 h-12 rounded-lg object-cover bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                              {item.name}
                            </p>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate tabular-nums mt-0.5">
                              <span>{catName}{subName ? ` · ${subName}` : ''}</span>
                              <span aria-hidden="true"> · </span>
                              {isExcluded ? (
                                <span className="font-mono font-medium text-zinc-600 dark:text-zinc-300">
                                  Rs. {item.price} (Excluded)
                                </span>
                              ) : previewPrice.onSale ? (
                                <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                                  Rs. {previewPrice.price}{' '}
                                  <span className="line-through text-zinc-400 font-normal">Rs. {item.price}</span>
                                </span>
                              ) : (
                                <span className="font-mono">Rs. {item.price}</span>
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 flex-wrap">
                          {/* Low-stock urgency quick selector */}
                          {!isExcluded && !item.isOutOfStock && (
                            <div className="inline-flex items-center gap-1 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 p-0.5 border border-zinc-200 dark:border-zinc-700">
                              <span className="px-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 inline-flex items-center gap-1 whitespace-nowrap">
                                <AlertTriangle size={11} className="text-amber-600 dark:text-amber-400 shrink-0" />
                                Left:
                              </span>
                              {([0, 1, 2, 3] as const).map((n) => {
                                const isPicked = overrideStock === n;
                                return (
                                  <button
                                    key={n}
                                    type="button"
                                    onClick={() => setProductLowStock(item.id, n === 0 ? null : n)}
                                    className={`min-h-7 px-2 rounded-md text-xs font-semibold font-mono tabular-nums cursor-pointer transition-colors whitespace-nowrap ${
                                      isPicked
                                        ? n === 0
                                          ? 'bg-white dark:bg-zinc-700 text-zinc-800 dark:text-zinc-100 shadow-2xs'
                                          : 'bg-amber-600 text-white shadow-2xs'
                                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                                    }`}
                                    title={n === 0 ? (productStock ? `Use product stock (${productStock})` : 'No low-stock tag') : `Show "Sale · Only ${n} left"`}
                                  >
                                    {n === 0 ? (productStock ? `Auto(${productStock})` : 'Off') : n}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {/* Include / Exclude button */}
                          <button
                            type="button"
                            onClick={() => toggleExcludedProduct(item.id)}
                            aria-pressed={isExcluded}
                            className={`inline-flex items-center gap-1.5 min-h-8 px-3 rounded-lg text-xs font-semibold border cursor-pointer transition-colors whitespace-nowrap ${
                              isExcluded
                                ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 hover:bg-rose-100'
                                : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:border-rose-300 hover:text-rose-600'
                            }`}
                          >
                            <Ban size={12} />
                            <span>{isExcluded ? 'Excluded' : 'Exclude'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================
            TAB 4: STATS & PROMOTE (Performance Strip, Push Blast, Poster Studio)
           ================================================================ */}
        {activeTab === 'promote' && (
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6 sm:py-5 space-y-6">
            {/* Live Sale Performance Strip */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                  Live Sale Performance
                </h3>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {salePerformance.hasWindow ? 'Since sale started' : 'Across matching orders'}
                </span>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { label: 'Sale Orders', value: String(salePerformance.saleOrders) },
                  { label: 'Items Sold', value: String(salePerformance.itemsSold) },
                  { label: 'Sale Revenue', value: `Rs. ${salePerformance.revenue.toLocaleString()}` },
                  { label: 'Discount Given', value: `Rs. ${salePerformance.discountGiven.toLocaleString()}` },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 px-4 py-3.5"
                  >
                    <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{kpi.label}</p>
                    <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 mt-1 tracking-tight">
                      {kpi.value}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            <hr className="border-zinc-200 dark:border-zinc-800" />

            {/* Web Push Notification Broadcast */}
            <section className="space-y-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                    Web Push Notification Blast
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                    {pushStats
                      ? `${pushStats.customerCount} ${pushStats.customerCount === 1 ? 'customer' : 'customers'} · ${pushStats.deviceCount} subscribed ${pushStats.deviceCount === 1 ? 'device' : 'devices'}`
                      : 'Checking subscribed customer devices...'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={pushBusy !== null || !saved.active}
                    onClick={() => void fireSaleBroadcast('launch')}
                    className={`min-h-10 inline-flex items-center gap-1.5 px-4 rounded-xl text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
                      saved.active
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-500'
                    }`}
                  >
                    <Bell size={14} />
                    <span>{pushBusy === 'launch' ? 'Sending alert…' : 'Send Sale Live Alert'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={pushBusy !== null || !saved.active}
                    onClick={() => void fireSaleBroadcast('ending_soon')}
                    className={`min-h-10 inline-flex items-center gap-1.5 px-4 rounded-xl text-[13px] font-semibold border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
                      saved.active
                        ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-800 hover:bg-amber-100'
                        : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-400 border-zinc-200 dark:border-zinc-800'
                    }`}
                  >
                    <Timer size={14} />
                    <span>{pushBusy === 'ending_soon' ? 'Sending reminder…' : 'Last 2 Hours Reminder'}</span>
                  </button>
                </div>
              </div>

              {!saved.active && (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Switch the sale ON above before broadcasting push alerts to customers.
                </p>
              )}
              {pushFeedback && (
                <p
                  role="status"
                  className={`text-xs font-medium ${
                    pushFeedback.bad ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {pushFeedback.text}
                </p>
              )}
            </section>

            <hr className="border-zinc-200 dark:border-zinc-800" />

            {/* Auto-Generated Promo Poster & Caption Studio */}
            <section className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                    Promo Poster &amp; Social Caption
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Ready-to-post PNG for WhatsApp Status, TikTok, Instagram, and Facebook.
                  </p>
                </div>
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 self-start sm:self-auto shrink-0">
                  {([
                    ['square', 'Square (1080×1080)'],
                    ['story', 'Story (1080×1920)'],
                  ] as const).map(([fmt, label]) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setPosterFormat(fmt)}
                      className={`min-h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                        posterFormat === fmt
                          ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 font-semibold shadow-2xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
                {/* Poster Live Preview */}
                <div className="md:col-span-5 flex flex-col items-center justify-between gap-3 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
                  <div
                    className={`w-full overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-900 flex items-center justify-center ${
                      posterFormat === 'story' ? 'max-w-[170px] aspect-[9/16]' : 'max-w-[230px] aspect-square'
                    }`}
                  >
                    {posterPreview ? (
                      <img src={posterPreview} alt="Sale promo poster preview" className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-xs text-zinc-400 inline-flex items-center gap-1.5">
                        <Sparkles size={13} /> Generating…
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={posterBusy}
                    onClick={async () => {
                      setPosterBusy(true);
                      await downloadSalePoster(posterInput, posterFormat);
                      setPosterBusy(false);
                    }}
                    className="w-full min-h-10 px-4 rounded-xl bg-zinc-900 hover:bg-black dark:bg-white dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <Download size={14} />
                    <span>{posterBusy ? 'Preparing PNG…' : `Download ${posterFormat === 'story' ? 'Story' : 'Square'} PNG`}</span>
                  </button>
                </div>

                {/* Caption & Direct Sale Link */}
                <div className="md:col-span-7 flex flex-col justify-between gap-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                      WhatsApp / TikTok Caption
                    </p>
                    <pre className="text-[13px] font-sans whitespace-pre-wrap break-words text-zinc-800 dark:text-zinc-200 leading-relaxed select-text">
                      {promoCaption}
                    </pre>
                  </div>

                  <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        if (await copyText(promoCaption)) {
                          setCopiedKey('caption');
                          window.setTimeout(() => setCopiedKey(null), 2000);
                        }
                      }}
                      className="min-h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      {copiedKey === 'caption' ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedKey === 'caption' ? 'Caption Copied' : 'Copy Caption + Link'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (await copyText(saleUrl)) {
                          setCopiedKey('link');
                          window.setTimeout(() => setCopiedKey(null), 2000);
                        }
                      }}
                      className="min-h-10 px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      {copiedKey === 'link' ? <Check size={14} className="text-emerald-600" /> : <Link2 size={14} />}
                      <span>{copiedKey === 'link' ? 'Link Copied' : 'Copy Sale Link'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </OwnerToolShell>
  );
};
