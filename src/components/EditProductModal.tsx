import React, { useState, useEffect, useRef } from 'react';
import '../styles/ownerEditModal.css';
import { generateSmartSizeChart, MAX_CHART_TEXT } from '../utils/sizeChart';
import { SmartSizeChartField } from './SmartSizeChartField';
import { useStore } from '../context/StoreContext';
import { ApparelCategory, ComboPart, GenderMode } from '../types/store';
import { defaultSizesFor, getItemSubcategory, itemCategoryId, getCategoryById, genderForCategory } from '../data/categories';
import { sizeProfileFor, profileKeepingSizes } from '../data/sizes';
import { SizePicker } from './SizePicker';
import { CategoryFields } from './CategoryFields';
import { normalizeGender } from '../utils/gender';
import {
  X,
  Camera,
  Trash2,
  Plus,
  Sparkles,
  AlertTriangle,
  Check
} from 'lucide-react';
import { CompressingReader } from '../utils/image';
import { SidePhotoSlot } from './SidePhotoSlot';
import { comboTotal, isCombo, MAX_COMBO_PARTS } from '../utils/combo';
import { ProductDescriptionField } from './ProductDescriptionField';
import { sanitizeExtraAngles } from '../utils/sides';
import { NoChangesNotice } from './NoChangesNotice';
import { MorphActionButton } from './CraftMotionPrimitives';
import {
  consumeModalOriginStyle,
  dispatchCardCollapse,
  pushCraftToast
} from '../utils/craftMotion';

interface ComboPartDraft {
  id: string;
  imageUrl: string;
  priceText: string;
  partName: string;
}

export const EditProductModal: React.FC = () => {
  const {
    editingItem,
    setEditingItem,
    updateItem,
    deleteItem
  } = useStore();

  const isComboItem = isCombo(editingItem);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('999');
  const [imageUrl, setImageUrl] = useState('');
  const [backUrl, setBackUrl] = useState('');
  const [extraAngles, setExtraAngles] = useState<string[]>([]);
  const [comboPartsDraft, setComboPartsDraft] = useState<ComboPartDraft[]>([]);
  // A card with several photos (group upload): one entry per front/back + extra angles set
  const [sets, setSets] = useState<Array<{ front: string; back: string; mustBack: boolean; angles: string[] }>>([]);
  const [category, setCategory] = useState<ApparelCategory>('men');
  const [subcategory, setSubcategory] = useState('');
  const [gender, setGender] = useState<GenderMode>('men');
  const [selectedSizes, setSelectedSizes] = useState<string[]>([]);
  const [description, setDescription] = useState('');
  const [sizeChart, setSizeChart] = useState('');
  const [stockQty, setStockQty] = useState('');
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [markedForDelete, setMarkedForDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmRemoveSetIdx, setConfirmRemoveSetIdx] = useState<number | null>(null);
  const [springDone, setSpringDone] = useState(false);
  const [deleteErrorShakeTick, setDeleteErrorShakeTick] = useState(0);
  const lastSmartChartRef = useRef<string>('');
  const saveTimerRef = useRef<number | null>(null);
  const originStyle = React.useMemo(
    () => (editingItem ? consumeModalOriginStyle() : undefined),
    [editingItem?.id]
  );
  useEffect(() => () => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
  }, []);

  useEffect(() => {
    if (editingItem) {
      setName(editingItem.name || '');
      setPrice(editingItem.price.toString());
      setImageUrl(editingItem.imageUrl || editingItem.images?.[0] || '');
      setBackUrl(editingItem.backImages?.[0] || '');
      setExtraAngles(
        Array.isArray(editingItem.extraAngles?.[0])
          ? editingItem.extraAngles[0].filter(Boolean)
          : []
      );
      setComboPartsDraft(
        Array.isArray(editingItem.comboParts)
          ? editingItem.comboParts.map((p, idx) => ({
              id: p.id || `part-${Date.now()}-${idx}`,
              imageUrl: p.imageUrl || '',
              priceText: p.price > 0 ? String(p.price) : '',
              partName: p.name || ''
            }))
          : []
      );
      const fronts = (Array.isArray(editingItem.images) ? editingItem.images : []).filter(Boolean);
      setSets(fronts.map((f, i) => {
        const b = editingItem.backImages?.[i] || '';
        const ang = Array.isArray(editingItem.extraAngles?.[i]) ? editingItem.extraAngles[i].filter(Boolean) : [];
        return { front: f, back: b, mustBack: Boolean(b), angles: ang };
      }));
      const cat = itemCategoryId(editingItem);
      const sub = getItemSubcategory({ ...editingItem, category: cat }) || '';
      const gen = normalizeGender(editingItem.gender) || 'men';
      const sizes = editingItem.availableSizes || defaultSizesFor(cat);
      setCategory(cat);
      setSubcategory(sub);
      setGender(gen);
      setSelectedSizes(sizes);
      setDescription(editingItem.description || '');
      setSizeChart(editingItem.sizeChart || '');
      setStockQty(
        typeof editingItem.stockQty === 'number' && Number.isFinite(editingItem.stockQty) && editingItem.stockQty > 0
          ? String(Math.floor(editingItem.stockQty))
          : ''
      );
      lastSmartChartRef.current = generateSmartSizeChart({
        category: cat,
        categoryName: getCategoryById(cat)?.name,
        subcategory: sub,
        gender: gen,
        name: editingItem.name || '',
        availableSizes: sizes
      }).chart;
      setSaveSuccess(false);
      setShowDeleteConfirm(false);
      setMarkedForDelete(false);
      setIsDeleting(false);
      setDeleteError(null);
      setConfirmRemoveSetIdx(null);
      setSpringDone(false);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    }
  }, [editingItem]);

  useEffect(() => {
    if (!editingItem || springDone) return;
    const t = window.setTimeout(() => setSpringDone(true), 360);
    return () => window.clearTimeout(t);
  }, [editingItem, springDone]);

  useEffect(() => {
    if (!editingItem || isComboItem) return;
    const nextSmart = generateSmartSizeChart({
      category,
      categoryName: getCategoryById(category)?.name,
      subcategory,
      gender,
      name,
      availableSizes: selectedSizes
    }).chart;
    if (nextSmart !== lastSmartChartRef.current) {
      if (sizeChart.trim() && sizeChart.trim() === lastSmartChartRef.current.trim()) {
        setSizeChart(nextSmart);
      }
      lastSmartChartRef.current = nextSmart;
    }
  }, [editingItem, isComboItem, category, subcategory, gender, name, selectedSizes, sizeChart]);

  useEffect(() => {
    if (!editingItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEditingItem(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingItem, setEditingItem]);

  if (!editingItem) return null;

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new CompressingReader();
    reader.onload = (loadEvt) => {
      if (loadEvt.target?.result) {
        setImageUrl(loadEvt.target.result as string);
      }
    };
    reader.readAsDataURL(file);
  };

  // Both regular one-photo products AND combo main photos support Front + Back + Plus Angles
  const oldImgCount = Array.isArray(editingItem.images) ? editingItem.images.filter(Boolean).length : 1;
  const sidesMode = oldImgCount <= 1;
  const backRequired = Boolean(editingItem.backImages?.[0]);
  const multiMode = !isComboItem && oldImgCount >= 2;
  const groupUsesBacks = sets.some((x) => x.mustBack);
  const setsBad = multiMode && sets.some((x) => !x.front || (x.mustBack && !x.back));
  const comboPartsBad = isComboItem && (
    comboPartsDraft.length === 0 ||
    comboPartsDraft.some((p) => !p.imageUrl || (Number(p.priceText) || 0) <= 0)
  );
  const priceInvalid = !isComboItem && (!price.trim() || (parseFloat(price) || 0) <= 0);
  const editBlocked = !markedForDelete && (priceInvalid || (sidesMode && (!imageUrl || (backRequired && !backUrl))) || setsBad || comboPartsBad);
  const patchSet = (i: number, patch: Partial<{ front: string; back: string; angles: string[] }>) =>
    setSets((prev) => prev.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  const readSquareFiles = (files: FileList | null, onDone: (urls: string[]) => void) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    const out: string[] = [];
    let done = 0;
    const finishOne = () => {
      done++;
      if (done === list.length) {
        const valid = out.filter(Boolean);
        if (valid.length > 0) onDone(valid);
      }
    };
    list.forEach((file, idx) => {
      const reader = new CompressingReader();
      reader.onload = (ev) => {
        if (typeof ev.target?.result === 'string' && ev.target.result) {
          out[idx] = ev.target.result;
        }
        finishOne();
      };
      reader.onerror = finishOne;
      reader.readAsDataURL(file);
    });
  };

  const nextComboParts: ComboPart[] | undefined = isComboItem
    ? comboPartsDraft.map((p) => ({
        id: p.id,
        imageUrl: p.imageUrl,
        price: Math.max(1, Math.floor(Number(p.priceText) || 0)),
        ...(p.partName.trim() ? { name: p.partName.trim().slice(0, 60) } : {})
      }))
    : undefined;

  const sizeProfile = profileKeepingSizes(sizeProfileFor(category, subcategory, getCategoryById(category)?.name), selectedSizes);

  // Detect if anything actually changed compared to the original product
  const initialCat = itemCategoryId(editingItem);
  const initialSubcat = getItemSubcategory({ ...editingItem, category: initialCat }) || '';
  const initialGender = normalizeGender(editingItem.gender) || 'men';
  const initialSizes = editingItem.availableSizes || defaultSizesFor(initialCat);
  const initialFront = editingItem.imageUrl || editingItem.images?.[0] || '';
  const initialBack = editingItem.backImages?.[0] || '';
  const initialAngles = Array.isArray(editingItem.extraAngles?.[0]) ? editingItem.extraAngles[0].filter(Boolean) : [];
  const initFronts = (Array.isArray(editingItem.images) ? editingItem.images : []).filter(Boolean);

  const setsChanged =
    multiMode &&
    (sets.length !== initFronts.length ||
      sets.some((s, i) => {
        const origAngles = Array.isArray(editingItem.extraAngles?.[i]) ? editingItem.extraAngles[i].filter(Boolean) : [];
        const curAngles = s.angles.filter(Boolean);
        return (
          s.front !== (initFronts[i] || '') ||
          s.back !== (editingItem.backImages?.[i] || '') ||
          curAngles.length !== origAngles.length ||
          curAngles.some((a, aIdx) => a !== origAngles[aIdx])
        );
      }));

  const cleanSidesAnglesNow = extraAngles.filter(Boolean);
  const singlePhotosChanged =
    !multiMode &&
    (imageUrl !== initialFront ||
      backUrl !== initialBack ||
      cleanSidesAnglesNow.length !== initialAngles.length ||
      cleanSidesAnglesNow.some((a, aIdx) => a !== initialAngles[aIdx]));

  const initComboParts = Array.isArray(editingItem.comboParts) ? editingItem.comboParts : [];
  const comboPartsChanged =
    isComboItem &&
    (comboPartsDraft.length !== initComboParts.length ||
      comboPartsDraft.some((p, i) => {
        const orig = initComboParts[i];
        if (!orig) return true;
        return (
          p.imageUrl !== (orig.imageUrl || '') ||
          Math.floor(Number(p.priceText) || 0) !== Math.floor(Number(orig.price) || 0) ||
          p.partName.trim().slice(0, 60) !== (orig.name || '').trim().slice(0, 60)
        );
      }));

  const sizesChanged =
    !isComboItem &&
    sizeProfile.needed &&
    [...selectedSizes].sort().join('\u0000') !== [...initialSizes].sort().join('\u0000');

  const initialStockQty =
    typeof editingItem.stockQty === 'number' && Number.isFinite(editingItem.stockQty) && editingItem.stockQty > 0
      ? Math.floor(editingItem.stockQty)
      : undefined;
  const parsedStockQty = stockQty.trim() ? Math.max(1, Math.min(9999, Math.floor(Number(stockQty) || 0))) : undefined;

  const metaChanged =
    name.trim() !== (editingItem.name || '').trim() ||
    (!isComboItem && (parseFloat(price) || 0) !== (Number(editingItem.price) || 0)) ||
    category !== initialCat ||
    (subcategory || '') !== initialSubcat ||
    gender !== initialGender ||
    description.trim() !== (editingItem.description || '').trim() ||
    parsedStockQty !== initialStockQty ||
    (!isComboItem && sizeChart.trim().slice(0, MAX_CHART_TEXT) !== (editingItem.sizeChart || '').trim().slice(0, MAX_CHART_TEXT));

  const hasChanges = Boolean(markedForDelete || metaChanged || sizesChanged || comboPartsChanged || setsChanged || singlePhotosChanged);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (markedForDelete) {
      if (isDeleting) return;
      setIsDeleting(true);
      setDeleteError(null);
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        try {
          const tok = sessionStorage.getItem('np_session_token');
          if (tok) headers['Authorization'] = `Bearer ${tok}`;
        } catch { /* ignore */ }
        const response = await fetch('/api/products/verify-delete', {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify({ productId: editingItem.id })
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.success) {
          throw new Error(data?.error || 'Server validation failed for product deletion.');
        }
        dispatchCardCollapse(editingItem.id);
        await new Promise((r) => window.setTimeout(r, 180));
        const res = deleteItem(editingItem.id);
        if (!res.success) {
          throw new Error(res.error || 'Failed to remove product from inventory database.');
        }
        pushCraftToast({
          title: 'Product deleted',
          message: editingItem.name,
          tone: 'success'
        });
        setEditingItem(null);
      } catch (err: any) {
        setDeleteError(err?.message || 'Could not delete product. Please try again.');
        setDeleteErrorShakeTick((n) => n + 1);
        setIsDeleting(false);
      }
      return;
    }

    if (!name.trim()) return;
    if (editBlocked || !hasChanges) return;

    const numericPrice = isComboItem ? comboTotal(nextComboParts) : (parseFloat(price) || 0);
    const existingImages = Array.isArray(editingItem.images) && editingItem.images.length > 0
      ? [...editingItem.images]
      : [editingItem.imageUrl || imageUrl];

    if (imageUrl && !existingImages.includes(imageUrl)) {
      existingImages[0] = imageUrl;
    }

    const twoSides = sidesMode && Boolean(imageUrl && backUrl);
    const setFronts = sets.map((x) => x.front);
    const setBacks = sets.map((x) => x.back);
    const cleanSidesAngles = extraAngles.filter(Boolean);
    const nextExtraAngles = multiMode
      ? sanitizeExtraAngles(sets.map((x) => x.angles))
      : sidesMode
      ? (cleanSidesAngles.length > 0 ? [cleanSidesAngles] : undefined)
      : editingItem.extraAngles;

    updateItem(editingItem.id, {
      name: name.trim(),
      price: numericPrice,
      imageUrl: multiMode ? setFronts[0] : imageUrl,
      images: multiMode ? setFronts : twoSides ? [imageUrl] : existingImages,
      backImages: multiMode
        ? (setBacks.some(Boolean) ? setBacks : undefined)
        : sidesMode ? (backUrl ? [backUrl] : undefined) : editingItem.backImages,
      extraAngles: nextExtraAngles,
      ...(isComboItem ? { comboParts: nextComboParts } : {}),
      category,
      subcategory: subcategory || undefined,
      gender,
      needsGenderReview: false,
      availableSizes: !isComboItem && sizeProfile.needed && selectedSizes.length > 0 ? selectedSizes : ['Free Size'],
      description: description.trim(),
      stockQty: parsedStockQty,
      sizeChart: !isComboItem && sizeChart.trim() ? sizeChart.trim().slice(0, MAX_CHART_TEXT) : undefined
    });

    setSaveSuccess(true);
    const savedId = editingItem.id;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      setSaveSuccess(false);
      setEditingItem(null);
      window.dispatchEvent(new CustomEvent('np-product-edited', { detail: { id: savedId } }));
    }, 1050);
  };

  const handleDelete = () => {
    setDeleteError(null);
    setShowDeleteConfirm(true);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit Product"
      onClick={() => setEditingItem(null)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={originStyle}
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget && e.animationName === 'editModalSpringIn') {
            setSpringDone(true);
          }
        }}
        className={`${springDone ? '' : 'edit-modal-spring-in '}relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col max-h-[90vh] overflow-y-auto cursor-default`}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
            Edit Product
          </h3>
          <button
            type="button"
            onClick={() => setEditingItem(null)}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer"
            aria-label="Close Edit Modal"
          >
            <X size={20} />
          </button>
        </div>

        {saveSuccess ? (
          <div
            className="py-10 px-4 flex flex-col items-center justify-center text-center space-y-5 overflow-hidden"
            data-testid="edit-save-animation"
            onAnimationEnd={(e) => {
              const el = e.target;
              if (!(el instanceof HTMLElement)) return;
              if (e.animationName === 'editSaveRingExpand') {
                el.style.opacity = '0';
                el.classList.remove('edit-save-ring-1', 'edit-save-ring-2');
              } else if (e.animationName === 'editSaveSparklePop') {
                el.style.opacity = '0';
                el.classList.remove('edit-save-sparkle');
              } else if (e.animationName === 'editSaveOrbPop') {
                el.classList.remove('edit-save-orb');
              } else if (e.animationName === 'editSaveChipUp') {
                el.classList.remove('edit-save-chip');
              } else if (e.animationName === 'editSaveSweepFill') {
                el.classList.remove('edit-save-sweep');
              }
            }}
          >
            {/* Expanding Halo Rings + Animated Gradient Badge + Floating Sparkles */}
            <div className="relative w-24 h-24 flex items-center justify-center">
              <span
                className="edit-save-ring-1 absolute inset-2 rounded-full border-2 border-emerald-400/70 dark:border-emerald-300/60 pointer-events-none"
                aria-hidden="true"
              />
              <span
                className="edit-save-ring-2 absolute inset-2 rounded-full border-2 border-[#00c4aa]/60 pointer-events-none"
                aria-hidden="true"
              />

              {/* Crisp corner sparkles */}
              <Sparkles
                size={15}
                className="edit-save-sparkle absolute -top-1 -left-1 text-amber-400 pointer-events-none"
                style={{ '--tx': '-10px', '--ty': '-10px', animationDelay: '160ms' } as React.CSSProperties}
              />
              <Sparkles
                size={14}
                className="edit-save-sparkle absolute -top-2 right-0 text-emerald-400 pointer-events-none"
                style={{ '--tx': '10px', '--ty': '-12px', animationDelay: '220ms' } as React.CSSProperties}
              />
              <Sparkles
                size={13}
                className="edit-save-sparkle absolute bottom-0 -right-1 text-sky-400 pointer-events-none"
                style={{ '--tx': '12px', '--ty': '8px', animationDelay: '280ms' } as React.CSSProperties}
              />

              <div className="edit-save-orb relative w-16 h-16 rounded-full bg-gradient-to-br from-emerald-500 via-[#009b86] to-teal-600 text-white shadow-xl shadow-emerald-500/35 flex items-center justify-center">
                <svg viewBox="0 0 28 28" className="w-8 h-8" fill="none" aria-hidden="true">
                  <path
                    d="M6.5 14.5L11.5 19.5L21.5 9.5"
                    stroke="currentColor"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="edit-save-check"
                  />
                </svg>
              </div>
            </div>

            <div className="edit-save-chip space-y-2.5 w-full max-w-xs">
              <p className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
                Saved
              </p>

              {/* Updated Product Preview Pill */}
              <div className="flex items-center gap-2.5 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-emerald-200/80 dark:border-emerald-800/60 shadow-2xs">
                <img loading="lazy" decoding="async"
                  src={multiMode ? (sets[0]?.front || imageUrl) : imageUrl}
                  alt={name.trim()}
                  className="w-10 h-10 rounded-lg object-contain bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shrink-0"
                />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate flex-1 text-left">
                  {name.trim()}
                </span>
              </div>

              {/* Animated progress sweep bar */}
              <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div className="edit-save-sweep w-full h-full rounded-full bg-gradient-to-r from-emerald-500 via-[#00c4aa] to-teal-500" />
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-4 pt-3">
            {multiMode ? (
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3" data-testid="edit-sets">
                {sets.map((x, i) => (
                  <div key={i} className="space-y-1.5" data-testid={`edit-set-${i}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-500">Set {i + 1}</span>
                      {sets.length > 1 && (
                        confirmRemoveSetIdx === i ? (
                          <span className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSets((prev) => prev.filter((_, k) => k !== i));
                                setConfirmRemoveSetIdx(null);
                              }}
                              className="text-[11px] font-bold text-white bg-red-600 hover:bg-red-700 px-2 py-0.5 rounded cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveSetIdx(null)}
                              className="text-[11px] font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            data-testid={`edit-set-remove-${i}`}
                            onClick={() => setConfirmRemoveSetIdx(i)}
                            className="text-[11px] font-bold text-red-600 cursor-pointer"
                          >
                            Remove
                          </button>
                        )
                      )}
                    </div>
                    <div className="flex gap-3">
                      <SidePhotoSlot side="Front" value={x.front} onChange={(u) => patchSet(i, { front: u })} testId={`es-front-${i}`} />
                      <SidePhotoSlot side="Back" value={x.back} onChange={(u) => patchSet(i, { back: u })} testId={`es-back-${i}`} required={x.mustBack} />
                    </div>
                    <div className="pt-1 flex items-center gap-2 flex-wrap">
                      {x.angles.map((angUrl, aIdx) => (
                        <div key={aIdx} className="relative w-14 h-14 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 overflow-hidden shrink-0">
                          <img loading="lazy" decoding="async" src={angUrl} alt={`Set ${i + 1} angle ${aIdx + 1}`} className="w-full h-full object-contain" />
                          <button
                            type="button"
                            onClick={() => patchSet(i, { angles: x.angles.filter((_, k) => k !== aIdx) })}
                            aria-label={`Remove set ${i + 1} angle ${aIdx + 1}`}
                            className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center text-[11px] font-bold cursor-pointer shadow-xs"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                      <label
                        data-testid={`es-add-angle-${i}`}
                        className="h-14 px-2.5 rounded-lg border-2 border-dashed border-sky-400 dark:border-sky-700 bg-sky-50/70 dark:bg-sky-950/30 hover:bg-sky-100/80 dark:hover:bg-sky-900/40 text-sky-700 dark:text-sky-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Plus size={14} />
                        <span>Plus Angle</span>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={(ev) => {
                            readSquareFiles(ev.target.files, (urls) => {
                              patchSet(i, { angles: [...x.angles, ...urls] });
                            });
                            ev.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  data-testid="edit-set-add"
                  onClick={() => setSets((prev) => [...prev, { front: '', back: '', mustBack: groupUsesBacks, angles: [] }])}
                  className="w-full py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border-2 border-dashed border-indigo-500 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer"
                >
                  + Add another {groupUsesBacks ? 'front + back' : 'photo'}
                </button>
                {setsBad && (
                  <p className="text-[11px] font-semibold text-red-600" role="status">Every set needs its front{groupUsesBacks ? ' and back' : ''} photo.</p>
                )}
              </div>
            ) : sidesMode ? (
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3" data-testid="edit-sides">
                <div>
                  <div className="flex items-baseline justify-between gap-2 mb-2">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {isComboItem ? 'Main Set Photos' : 'Photos'}
                    </span>
                    {isComboItem && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Shown first in catalog &amp; combo details
                      </span>
                    )}
                  </div>
                  <div className="flex gap-3">
                    <SidePhotoSlot side="Front" value={imageUrl} onChange={setImageUrl} testId="ep-front" />
                    <SidePhotoSlot side="Back" value={backUrl} onChange={setBackUrl} testId="ep-back" required={backRequired} />
                  </div>
                  {(!imageUrl || (backRequired && !backUrl)) && (
                    <p className="text-[11px] font-semibold text-red-600 mt-1.5" role="status">Both front and back photos are needed.</p>
                  )}
                </div>

                {/* Plus Angles Section */}
                <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/80 space-y-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                    Plus Angles ({extraAngles.length})
                  </span>

                  <div className="flex items-center gap-2.5 flex-wrap">
                    {extraAngles.map((angUrl, idx) => (
                      <div
                        key={`ang-${idx}`}
                        style={{ '--thumb-idx': idx } as React.CSSProperties}
                        className="np-thumb-settle relative w-16 h-16 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 overflow-hidden shrink-0 shadow-2xs"
                        data-testid={`ep-angle-${idx}`}
                      >
                        <label className="block w-full h-full cursor-pointer" title="Replace photo">
                          <img loading="lazy" decoding="async" src={angUrl} alt={`Angle ${idx + 1}`} className="w-full h-full object-contain" />
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(ev) => {
                              readSquareFiles(ev.target.files, (urls) => {
                                if (urls[0]) {
                                  setExtraAngles((prev) => prev.map((u, k) => (k === idx ? urls[0] : u)));
                                }
                              });
                              ev.target.value = '';
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => setExtraAngles((prev) => prev.filter((_, k) => k !== idx))}
                          aria-label={`Remove angle ${idx + 1}`}
                          data-testid={`ep-angle-remove-${idx}`}
                          className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center text-[11px] font-bold cursor-pointer shadow-xs"
                        >
                          ×
                        </button>
                      </div>
                    ))}

                    <label
                      data-testid="ep-add-angle"
                      className="h-16 px-3.5 rounded-xl border-2 border-dashed border-sky-400 dark:border-sky-600 bg-sky-50/70 dark:bg-sky-950/30 hover:bg-sky-100/80 dark:hover:bg-sky-900/40 text-sky-700 dark:text-sky-300 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Plus size={16} strokeWidth={2.5} />
                      <span>Plus Angle</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(ev) => {
                          readSquareFiles(ev.target.files, (urls) => {
                            setExtraAngles((prev) => [...prev, ...urls]);
                          });
                          ev.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex gap-4 items-center p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700">
                <div className="relative w-24 h-28 bg-slate-200 dark:bg-slate-700 rounded-lg overflow-hidden flex items-center justify-center shrink-0 border border-slate-300 dark:border-slate-600">
                  <img loading="lazy" decoding="async"
                    src={imageUrl && imageUrl.trim() ? imageUrl : 'https://images.unsplash.com/photo-1523381210434-271e8be1f52b?auto=format&fit=crop&w=400&q=80'}
                    alt={name || 'Item'}
                    className="w-full h-full object-contain p-1"
                  />
                </div>
                <div className="flex-1 space-y-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">Photo</span>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 text-white rounded-md text-xs font-semibold cursor-pointer transition-colors shadow-xs">
                    <Camera size={14} />
                    <span>Replace Photo</span>
                    <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                  </label>
                </div>
              </div>
            )}

            {/* Combo Pieces Editor (individual pieces sold inside this set) */}
            {isComboItem && (() => {
              const missingPriceCount = comboPartsDraft.filter((p) => (Number(p.priceText) || 0) <= 0).length;
              return (
                <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3" data-testid="edit-combo-parts">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        Combo Pieces ({comboPartsDraft.length})
                      </span>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Each piece can be ordered individually by customers
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        Set Total: Rs. {comboTotal(nextComboParts).toLocaleString()}
                      </span>
                      {missingPriceCount > 0 && (
                        <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
                          {missingPriceCount} missing price
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    {comboPartsDraft.map((part, pIdx) => {
                      const missingPrice = (Number(part.priceText) || 0) <= 0;
                      const missingPhoto = !part.imageUrl;
                      return (
                        <div
                          key={part.id}
                          className={`rounded-xl border bg-white dark:bg-slate-900 p-2.5 space-y-2 transition-colors ${
                            missingPrice || missingPhoto
                              ? 'border-rose-300 dark:border-rose-800/80'
                              : 'border-slate-200 dark:border-slate-700/90'
                          }`}
                          data-testid={`edit-combo-part-${pIdx}`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                              Piece {pIdx + 1}
                            </span>
                            {comboPartsDraft.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setComboPartsDraft((prev) => prev.filter((_, k) => k !== pIdx))}
                                aria-label={`Remove part ${pIdx + 1}`}
                                className="w-5 h-5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 flex items-center justify-center text-sm font-bold cursor-pointer transition-colors"
                              >
                                ×
                              </button>
                            )}
                          </div>

                          <label className="relative block aspect-square rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 overflow-hidden cursor-pointer group">
                            {part.imageUrl ? (
                              <img loading="lazy" decoding="async"
                                src={part.imageUrl}
                                alt={part.partName || `Piece ${pIdx + 1}`}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-contain p-1.5"
                              />
                            ) : (
                              <div className="w-full h-full flex flex-col items-center justify-center text-[11px] font-medium text-slate-400 gap-1">
                                <Camera size={18} />
                                <span>Add photo</span>
                              </div>
                            )}
                            <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-slate-900/80 hover:bg-slate-900 text-white text-[11px] font-semibold flex items-center gap-1 shadow-xs backdrop-blur-xs">
                              <Camera size={11} />
                              <span>Change</span>
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(ev) => {
                                readSquareFiles(ev.target.files, (urls) => {
                                  if (urls[0]) {
                                    setComboPartsDraft((prev) => prev.map((x, k) => (k === pIdx ? { ...x, imageUrl: urls[0] } : x)));
                                  }
                                });
                                ev.target.value = '';
                              }}
                            />
                          </label>

                          <div className="space-y-1.5">
                            <input
                              type="text"
                              maxLength={40}
                              value={part.partName}
                              onChange={(e) => setComboPartsDraft((prev) => prev.map((x, k) => (k === pIdx ? { ...x, partName: e.target.value } : x)))}
                              placeholder="e.g. Shirt, Trousers"
                              aria-label={`Piece ${pIdx + 1} name`}
                              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                            />
                            <div>
                              <div className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border bg-slate-50 dark:bg-slate-800 ${
                                missingPrice
                                  ? 'border-rose-400 dark:border-rose-600'
                                  : 'border-slate-200 dark:border-slate-700'
                              }`}>
                                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">Rs.</span>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={part.priceText}
                                  onChange={(e) => {
                                    const clean = e.target.value.replace(/[^\d]/g, '').slice(0, 7);
                                    setComboPartsDraft((prev) => prev.map((x, k) => (k === pIdx ? { ...x, priceText: clean } : x)));
                                  }}
                                  placeholder="Price *"
                                  aria-label={`Piece ${pIdx + 1} price`}
                                  className="w-full py-0.5 text-xs font-mono font-bold tabular-nums bg-transparent text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
                                />
                              </div>
                              {missingPrice && (
                                <span className="block mt-0.5 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                                  Enter price
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {comboPartsDraft.length < MAX_COMBO_PARTS && (
                      <label className="min-h-[180px] rounded-xl border-2 border-dashed border-emerald-500/50 dark:border-emerald-600/50 bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-50 dark:hover:bg-emerald-950/35 flex flex-col items-center justify-center gap-1.5 cursor-pointer text-emerald-800 dark:text-emerald-200 transition-colors p-3 text-center">
                        <Plus size={20} strokeWidth={2.5} />
                        <span className="text-xs font-bold">Add Piece</span>
                        <span className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                          Up to {MAX_COMBO_PARTS} total
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={(ev) => {
                            const room = Math.max(0, MAX_COMBO_PARTS - comboPartsDraft.length);
                            readSquareFiles(ev.target.files, (urls) => {
                              const added: ComboPartDraft[] = urls.slice(0, room).map((url, idx) => ({
                                id: `part-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${idx}`,
                                imageUrl: url,
                                priceText: '',
                                partName: ''
                              }));
                              setComboPartsDraft((prev) => [...prev, ...added]);
                            });
                            ev.target.value = '';
                          }}
                        />
                      </label>
                    )}
                  </div>

                  {comboPartsBad && (
                    <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400" role="status">
                      Every piece needs a photo and a valid price.
                    </p>
                  )}
                </div>
              );
            })()}

            {/* Title & Price */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {isComboItem ? 'Combo Set Name *' : 'Product Name *'}
                </label>
                <input
                  type="text"
                  required
                  placeholder={isComboItem ? 'Combo set name' : 'Product name'}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {isComboItem ? 'Set Total (Rs.)' : 'Price in Rs. *'}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required={!isComboItem}
                  placeholder="999"
                  readOnly={isComboItem}
                  value={isComboItem ? String(comboTotal(nextComboParts)) : (price === '0' || price === '' ? '' : price)}
                  onChange={(e) => {
                    const val = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                    setPrice(val);
                  }}
                  className={
                    isComboItem
                      ? 'w-full px-3 py-1.5 text-sm bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-lg text-emerald-700 dark:text-emerald-400 font-mono font-bold tabular-nums cursor-default focus:outline-none'
                      : 'w-full px-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white font-mono tabular-nums focus:ring-2 focus:ring-emerald-500'
                  }
                />
                {priceInvalid && !markedForDelete && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    Enter a price greater than 0.
                  </p>
                )}
                {isComboItem && (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Auto-sum of {comboPartsDraft.length} {comboPartsDraft.length === 1 ? 'piece' : 'pieces'}
                  </p>
                )}
              </div>
            </div>

            {/* Category & Gender */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className={isComboItem ? '' : 'sm:col-span-2'}>
                <CategoryFields
                  category={category}
                  subcategory={subcategory}
                  hideCategory={isComboItem}
                  onChange={(c, sub) => {
                    if (c === 'combo') {
                      if (sub === "Men's Combo") setGender('men');
                      else if (sub === "Women's Combo") setGender('women');
                    } else if (c !== category) {
                      setGender((g) => genderForCategory(c, g));
                    }
                    setCategory(c);
                    setSubcategory(sub);
                  }}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Department
                </label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as GenderMode)}
                  className="w-full px-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                >
                  {category === 'men' ? (
                    <>
                      <option value="men">Men</option>
                      <option value="unisex">Unisex</option>
                    </>
                  ) : category === 'women' ? (
                    <>
                      <option value="women">Women</option>
                      <option value="unisex">Unisex</option>
                    </>
                  ) : category === 'combo' || category === 'new_arrivals' ? (
                    <>
                      <option value="men">Men</option>
                      <option value="women">Women</option>
                      <option value="unisex">Unisex</option>
                    </>
                  ) : (
                    <option value="unisex">Unisex</option>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Pieces Left (Optional)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="e.g. 2 (1–3 shows urgency on sale)"
                  value={stockQty}
                  onChange={(e) => {
                    const v = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '').slice(0, 4);
                    setStockQty(v === '0' ? '' : v);
                  }}
                  className="w-full px-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white font-mono tabular-nums focus:ring-2 focus:ring-emerald-500"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Leave blank if unlimited. 1–3 pieces triggers “Sale · Only N left”.
                </p>
              </div>
            </div>

            {/* Sizing & Smart Size Chart (hidden for combos) */}
            {!isComboItem && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Sizes
                  </label>
                  <SizePicker profile={sizeProfile} selected={selectedSizes} onChange={setSelectedSizes} autoDefaults={false} />
                </div>

                <SmartSizeChartField
                  value={sizeChart}
                  onChange={setSizeChart}
                  productTitle={name.trim() || editingItem.name}
                  context={{
                    category,
                    categoryName: getCategoryById(category)?.name,
                    subcategory,
                    gender,
                    name,
                    availableSizes: selectedSizes
                  }}
                />
              </>
            )}

            {/* Description */}
            <ProductDescriptionField
              value={description}
              onChange={setDescription}
              labelClassName="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              placeholder="Optional notes..."
              testId="edit-description"
            />

            {/* Inline Delete Confirmation Step (Delete -> Confirm -> Save Changes) */}
            {showDeleteConfirm && !markedForDelete && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border-2 border-rose-300 dark:border-rose-800 space-y-2.5 animate-in fade-in">
                <div className="flex items-start gap-2 text-xs text-rose-900 dark:text-rose-200">
                  <AlertTriangle size={15} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <p className="leading-relaxed font-semibold">
                    Are you sure you want to delete this product? Click <span className="font-bold">Confirm</span>, then click <span className="font-bold">Save Changes</span> to apply (or click <span className="font-bold">×</span> to cancel).
                  </p>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirm(false)}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="edit-delete-confirm-btn"
                    onClick={() => {
                      setMarkedForDelete(true);
                      setShowDeleteConfirm(false);
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-xs cursor-pointer flex items-center gap-1"
                  >
                    <Check size={13} />
                    <span>Confirm</span>
                  </button>
                </div>
              </div>
            )}

            {/* Marked For Deletion Pending Save Banner */}
            {markedForDelete && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200 animate-in fade-in">
                <span className="font-semibold">
                  Deletion confirmed — click <span className="font-black text-emerald-700 dark:text-emerald-300">Save Changes</span> to delete, or <span className="font-bold">×</span> / <span className="font-bold">Cancel</span> to keep it.
                </span>
                <button
                  type="button"
                  onClick={() => setMarkedForDelete(false)}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-[11px] font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100 cursor-pointer shrink-0"
                >
                  Undo
                </button>
              </div>
            )}

            {deleteError && (
              <div
                key={`edit-del-err-${deleteErrorShakeTick}`}
                className="np-owner-error-shake p-2.5 rounded-xl bg-red-100 dark:bg-red-950 border border-red-300 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300"
              >
                {deleteError}
              </div>
            )}

            {/* Bottom No-Change Indicator */}
            <NoChangesNotice show={!hasChanges} />

            {/* Action Buttons */}
            <div className="pt-2 flex items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={handleDelete}
                disabled={markedForDelete || isDeleting}
                className="px-3 py-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40"
              >
                <Trash2 size={15} /> Delete
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  disabled={isDeleting}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <MorphActionButton
                  type="submit"
                  phase={isDeleting ? 'loading' : saveSuccess ? 'success' : 'idle'}
                  idleLabel="Save Changes"
                  loadingLabel="Saving…"
                  successLabel="Saved"
                  disabled={editBlocked || !hasChanges || isDeleting}
                  className={`px-5 py-2 text-xs rounded-lg ${
                    !editBlocked && hasChanges && !isDeleting
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700'
                  }`}
                />
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
