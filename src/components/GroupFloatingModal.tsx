import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useStore } from '../context/StoreContext';
import { X, ZoomIn, ShoppingBag, Check, Trash2, ImagePlus, Loader2, Plus, AlertTriangle } from 'lucide-react';
import { ProductGroup, ProductItem } from '../types/store';
import { CompressingReader } from '../utils/image';
import { NoChangesNotice } from './NoChangesNotice';
import { withoutAnglesAt, withoutBackAt } from '../utils/sides';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { useLongPress } from '../hooks/useLongPress';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';
import { savePendingGuestOrder } from '../utils/viewState';

const cloneGroup = (group: ProductGroup): ProductGroup => ({
  ...group,
  items: (group.items || []).map((it) => ({
    ...it,
    images: Array.isArray(it.images) ? [...it.images] : undefined,
    backImages: Array.isArray(it.backImages) ? [...it.backImages] : undefined,
    extraAngles: Array.isArray(it.extraAngles)
      ? it.extraAngles.map((arr) => (Array.isArray(arr) ? [...arr] : []))
      : undefined,
    availableSizes: Array.isArray(it.availableSizes) ? [...it.availableSizes] : undefined
  }))
});

export const GroupFloatingModal: React.FC = () => {
  const {
    floatingGroup,
    setFloatingGroup,
    setOrderTargetItem,
    setIsCustomerAuthOpen,
    setZoomedImage,
    currentScreen,
    activePortal,
    isCustomerAuthenticated,
    isOwnerLoggedIn,
    isServiceLoggedIn,
    settings,
    getPriceInfo,
    addImagesToGroup,
    deleteChoiceFromGroup
  } = useStore();

  const isOwner = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;
  const isCustomerView = !isOwner && !(currentScreen === 'store' && activePortal === 'service' && isServiceLoggedIn);
  const [selectedChoiceId, setSelectedChoiceId] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<boolean>(false);
  const [draftGroup, setDraftGroup] = useState<ProductGroup | null>(null);
  const [pendingAddedEntries, setPendingAddedEntries] = useState<Array<{ tempItemId?: string; url: string }>>([]);
  const [pendingDeletes, setPendingDeletes] = useState<Array<{ itemId: string; imageUrl: string }>>([]);
  const [confirmDeleteChoice, setConfirmDeleteChoice] = useState<{
    id: string;
    item: ProductItem;
    imageUrl: string;
    name: string;
    price: number;
    availableSizes?: string[];
    isGroupCover: boolean;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastGroupIdRef = useRef<string | null>(null);

  // Sync draft state when opening a group or when upstream updates while no unsaved edits exist
  React.useEffect(() => {
    if (!floatingGroup) {
      lastGroupIdRef.current = null;
      setDraftGroup(null);
      setHasUnsavedChanges(false);
      setSaveSuccess(false);
      setPendingAddedEntries([]);
      setPendingDeletes([]);
      setConfirmDeleteChoice(null);
      setSelectedChoiceId(null);
      return;
    }

    const groupSwitched = lastGroupIdRef.current !== floatingGroup.id;
    if (groupSwitched) {
      lastGroupIdRef.current = floatingGroup.id;
      setDraftGroup(cloneGroup(floatingGroup));
      setHasUnsavedChanges(false);
      setSaveSuccess(false);
      setPendingAddedEntries([]);
      setPendingDeletes([]);
      setConfirmDeleteChoice(null);
      setSelectedChoiceId(null);
    } else if (!hasUnsavedChanges) {
      setDraftGroup(cloneGroup(floatingGroup));
    }
  }, [floatingGroup, hasUnsavedChanges]);

  const activeGroup = isOwner ? (draftGroup || floatingGroup) : floatingGroup;

  // Flatten all distinct clothes choices in this group (whether stored as multiple items or multiple gallery images)
  const allClothingChoices = useMemo(() => {
    if (!activeGroup) return [];
    const choices: {
      id: string;
      item: ProductItem;
      imageUrl: string;
      name: string;
      price: number;
      availableSizes?: string[];
      isGroupCover: boolean;
    }[] = [];

    const items = activeGroup.items || [];
    items.forEach((it, itIdx) => {
      const itImages = Array.isArray(it.images) && it.images.length > 0
        ? it.images.filter(Boolean)
        : it.imageUrl ? [it.imageUrl] : [];

      if (itImages.length > 1) {
        itImages.forEach((img, imgIdx) => {
          choices.push({
            id: `${it.id}-choice-${imgIdx}`,
            item: it,
            imageUrl: img,
            name: itImages.length > 1 ? `${it.name} (Option ${imgIdx + 1})` : it.name,
            price: it.price,
            availableSizes: it.availableSizes,
            isGroupCover: itIdx === 0 && imgIdx === 0
          });
        });
      } else {
        choices.push({
          id: it.id,
          item: it,
          imageUrl: it.imageUrl,
          name: it.name,
          price: it.price,
          availableSizes: it.availableSizes,
          isGroupCover: itIdx === 0
        });
      }
    });

    return choices;
  }, [activeGroup]);

  const {
    holdingKey: holdingChoiceId,
    getHandlers: getChoiceLongPressHandlers
  } = useLongPress<string>(
    (choiceId) => {
      if (!isCustomerView) return;
      const choice = allClothingChoices.find((c) => c.id === choiceId);
      if (!choice) return;
      const itImages =
        Array.isArray(choice.item.images) && choice.item.images.length > 0
          ? choice.item.images.filter(Boolean)
          : choice.item.imageUrl
          ? [choice.item.imageUrl]
          : [];
      const idx = itImages.indexOf(choice.imageUrl);
      setFloatingGroup(null);
      window.dispatchEvent(
        new CustomEvent('np-open-full-view', {
          detail: {
            productId: choice.item.id,
            initialImageIndex: idx >= 0 ? idx : 0,
            skipDelay: true
          }
        })
      );
    },
    {
      delayMs: 420,
      moveTolerancePx: 10,
      ignoreInteractiveChildren: true,
      enabled: Boolean(floatingGroup) && isCustomerView
    }
  );

  const sheet = useSheetSwipeGesture({
    onClose: () => {
      setDraftGroup(null);
      setPendingAddedEntries([]);
      setPendingDeletes([]);
      setConfirmDeleteChoice(null);
      setHasUnsavedChanges(false);
      setSaveSuccess(false);
      setFloatingGroup(null);
      setSelectedChoiceId(null);
    },
    isOpen: Boolean(floatingGroup && activeGroup)
  });

  useEffect(() => {
    if (!floatingGroup || !activeGroup) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmDeleteChoice(null);
        setPendingAddedEntries([]);
        setPendingDeletes([]);
        setHasUnsavedChanges(false);
        setSaveSuccess(false);
        setDraftGroup(null);
        setSelectedChoiceId(null);
        setFloatingGroup(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [floatingGroup, activeGroup, setFloatingGroup]);

  if (!floatingGroup || !activeGroup) return null;

  const currentChoice =
    allClothingChoices.find((c) => c.id === selectedChoiceId) ||
    allClothingChoices[0];

  const handleCloseWithoutSaving = () => {
    setConfirmDeleteChoice(null);
    setPendingAddedEntries([]);
    setPendingDeletes([]);
    setHasUnsavedChanges(false);
    setSaveSuccess(false);
    setDraftGroup(null);
    setSelectedChoiceId(null);
    setFloatingGroup(null);
  };

  const handleOrderChoice = (choice: typeof allClothingChoices[0]) => {
    if (choice?.item?.isOutOfStock) return;
    const designatedImage = choice.imageUrl;
    if (!isCustomerAuthenticated || currentScreen !== 'store' || activePortal !== 'customer') {
      savePendingGuestOrder({
        productId: choice.item.id,
        productName: choice.name,
        selectedImageUrl: designatedImage
      });
      setFloatingGroup(null);
      setIsCustomerAuthOpen(true);
      return;
    }
    setFloatingGroup(null);
    setOrderTargetItem({
      ...choice.item,
      name: choice.name,
      imageUrl: designatedImage,
      selectedImageUrl: designatedImage
    });
  };

  const handleAddPhotos = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !activeGroup) return;

    const fileList = Array.from(files);
    setIsUploading(true);

    let loadedCount = 0;
    const loadedUrls: string[] = [];

    fileList.forEach((file, index) => {
      const reader = new CompressingReader();
      reader.onloadend = () => {
        if (reader.result) {
          loadedUrls[index] = reader.result as string;
        }
        loadedCount++;
        if (loadedCount === fileList.length) {
          const finalUrls = loadedUrls.filter(Boolean);
          if (finalUrls.length > 0) {
            const newEntries: Array<{ tempItemId?: string; url: string }> = [];
            setDraftGroup((prev) => {
              const base = prev ? cloneGroup(prev) : cloneGroup(activeGroup);
              if (base.items.length === 1) {
                const item = base.items[0];
                const existingImages = Array.isArray(item.images) && item.images.length > 0
                  ? item.images
                  : item.imageUrl ? [item.imageUrl] : [];
                const combined = [...existingImages, ...finalUrls];
                base.items = [{
                  ...item,
                  images: combined,
                  imageUrl: item.imageUrl || combined[0]
                }];
                finalUrls.forEach((url) => newEntries.push({ url }));
              } else {
                const createdItems: ProductItem[] = finalUrls.map((imgUrl, idx) => {
                  const tempId = `temp-item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}-${idx}`;
                  newEntries.push({ tempItemId: tempId, url: imgUrl });
                  return {
                    id: tempId,
                    groupId: base.id,
                    name: `${base.name} (Option ${(base.items.length || 0) + idx + 1})`,
                    price: base.defaultPrice || base.items[0]?.price || 0,
                    imageUrl: imgUrl,
                    images: [imgUrl],
                    category: base.category,
                    gender: base.gender,
                    availableSizes: base.items[0]?.availableSizes || ['S', 'M', 'L', 'XL'],
                    createdAt: new Date().toISOString()
                  };
                });
                base.items = [...base.items, ...createdItems];
              }
              return base;
            });
            setPendingAddedEntries((prev) => [...prev, ...newEntries]);
            setHasUnsavedChanges(true);
            setSaveSuccess(false);
          }
          setIsUploading(false);
        }
      };
      reader.readAsDataURL(file);
    });

    e.target.value = '';
  };

  // Stage choice deletion locally inside draftGroup (committed only when owner clicks Save)
  const handleDeleteChoice = (choice: typeof allClothingChoices[0]) => {
    if (!activeGroup) return;
    const wasSelected = currentChoice?.id === choice.id;

    setDraftGroup((prev) => {
      const base = prev ? cloneGroup(prev) : cloneGroup(activeGroup);
      const nextItems: ProductItem[] = [];

      for (const item of base.items) {
        if (item.id === choice.item.id) {
          const itemImages = Array.isArray(item.images) && item.images.length > 0
            ? item.images
            : item.imageUrl ? [item.imageUrl] : [];

          if (choice.imageUrl && itemImages.length > 1 && itemImages.includes(choice.imageUrl)) {
            const remainingImages = itemImages.filter((img) => img !== choice.imageUrl);
            const removedIdx = itemImages.indexOf(choice.imageUrl);
            nextItems.push({
              ...item,
              images: remainingImages,
              backImages: withoutBackAt(item.backImages, removedIdx),
              extraAngles: withoutAnglesAt(item.extraAngles, removedIdx),
              imageUrl: item.imageUrl === choice.imageUrl ? remainingImages[0] : item.imageUrl
            });
          }
        } else {
          nextItems.push(item);
        }
      }

      return { ...base, items: nextItems };
    });

    // If this choice came from an unsaved addition in this modal session, drop it from pendingAddedEntries;
    // otherwise queue it in pendingDeletes for commit on Save.
    const addedIdx = pendingAddedEntries.findIndex(
      (entry) =>
        (entry.tempItemId && entry.tempItemId === choice.item.id) ||
        (!entry.tempItemId && entry.url === choice.imageUrl)
    );
    if (addedIdx !== -1) {
      setPendingAddedEntries((prev) => prev.filter((_, idx) => idx !== addedIdx));
    } else {
      setPendingDeletes((prev) => [...prev, { itemId: choice.item.id, imageUrl: choice.imageUrl }]);
    }

    setConfirmDeleteChoice(null);
    setHasUnsavedChanges(true);
    setSaveSuccess(false);
    if (wasSelected) {
      setSelectedChoiceId(null);
    }
  };

  const handleSaveChanges = () => {
    if (!hasUnsavedChanges || !floatingGroup) return;

    const urlsToAdd = pendingAddedEntries.map((e) => e.url).filter(Boolean);
    if (urlsToAdd.length > 0) {
      addImagesToGroup(floatingGroup.id, urlsToAdd);
    }

    let closedGroup = false;
    for (const del of pendingDeletes) {
      const res = deleteChoiceFromGroup(floatingGroup.id, del.itemId, del.imageUrl);
      if (res.closedGroup) closedGroup = true;
    }

    setPendingAddedEntries([]);
    setPendingDeletes([]);
    setConfirmDeleteChoice(null);
    setHasUnsavedChanges(false);

    if (closedGroup || (activeGroup.items || []).length === 0) {
      setFloatingGroup(null);
      setSelectedChoiceId(null);
      return;
    }

    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeGroup.name || 'Product Group'}
      onClick={handleCloseWithoutSaving}
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto ${sheet.backdropFullScreenClass}`}
    >
      <div
        ref={sheet.sheetRef}
        style={sheet.sheetStyle}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 px-4 sm:px-6 pb-4 sm:pb-6 pt-1 overflow-hidden max-h-[90vh] flex flex-col cursor-default ${sheet.dialogFullScreenClass}`}
      >
        <SheetGrabHandle
          isFullScreen={sheet.isFullScreen}
          onToggleFullScreen={sheet.toggleFullScreen}
          gestureHint={sheet.gestureHint}
        />

        {/* Top-right Window Controls */}
        <div className="absolute top-3 right-3.5 flex items-center gap-1.5 z-10">
          <SheetFullScreenButton isFullScreen={sheet.isFullScreen} onToggle={sheet.toggleFullScreen} />
          <button
            type="button"
            onClick={handleCloseWithoutSaving}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1.5 rounded-lg cursor-pointer transition-colors"
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        {/* Floating Box Header */}
        <div data-sheet-drag-zone="true" className="border-b border-slate-200 dark:border-slate-800 pt-1 pb-3 mb-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-20">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white uppercase tracking-tight">
                {activeGroup.name}
              </h2>
              <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300">
                {activeGroup.gender} · {activeGroup.category}
              </span>
              {isOwner && (
                <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/80 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                  Owner Mode
                </span>
              )}
            </div>

            {/* In Owner section: Add Photo button and Save button */}
            {isOwner && (
              <div className="flex items-center gap-2 shrink-0">
                <label className="cursor-pointer px-3 py-1.5 bg-[#009b86] hover:bg-[#008270] active:scale-95 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-xs transition-all shrink-0">
                  {isUploading ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />}
                  <span>{isUploading ? 'Adding...' : 'Add Photo'}</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*"
                    onChange={handleAddPhotos}
                    className="hidden"
                    disabled={isUploading}
                  />
                </label>

                {/* Save button: gray and unworkable before changes, vibrant sign green and workable when changed */}
                <button
                  type="button"
                  disabled={!hasUnsavedChanges}
                  onClick={handleSaveChanges}
                  data-testid="group-modal-save-btn"
                  className={`px-3.5 py-1.5 text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-xs transition-all ${
                    hasUnsavedChanges
                      ? 'bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white cursor-pointer ring-2 ring-emerald-500/40'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed border border-slate-300 dark:border-slate-700'
                  }`}
                  title={hasUnsavedChanges ? 'Click to save your changes' : 'No changes to save'}
                >
                  <Check size={14} className={hasUnsavedChanges ? 'text-white' : 'text-slate-400'} />
                  <span>{saveSuccess ? 'Saved!' : 'Save'}</span>
                </button>
              </div>
            )}
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {isOwner
              ? 'Owner Hub: Select any product, click Delete This Item and Confirm, then click Save to apply (× cancels).'
              : 'Browse and order any clothes of your choice below. The 1st image is for group reference only.'}
          </p>

          {/* Pricing Tag */}
          <div className="mt-1 flex items-center gap-2">
            <span className="text-base sm:text-lg font-mono font-black text-emerald-600 dark:text-emerald-400">
              RS. {activeGroup.defaultPrice || currentChoice?.price || 0}|-
            </span>
            <span className="text-[11px] font-semibold text-slate-400 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
              {allClothingChoices.length} clothing {allClothingChoices.length === 1 ? 'choice' : 'choices'} available
            </span>
          </div>
        </div>

        {/* Inline Confirmation Prompt before staging deletion */}
        {isOwner && confirmDeleteChoice && (
          <div className="mb-3 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border-2 border-rose-300 dark:border-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in zoom-in-95 duration-150 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 overflow-hidden shrink-0 flex items-center justify-center p-0.5">
                <img loading="lazy" decoding="async" src={confirmDeleteChoice.imageUrl} alt={confirmDeleteChoice.name} className="max-w-full max-h-full object-contain" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>Confirm deleting &ldquo;{confirmDeleteChoice.name}&rdquo;?</span>
                </p>
                <p className="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5">
                  After confirming, click <span className="font-bold">Save</span> to apply deletion or <span className="font-bold">×</span> to discard.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 justify-end">
              <button
                type="button"
                onClick={() => setConfirmDeleteChoice(null)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="group-delete-confirm-btn"
                onClick={() => handleDeleteChoice(confirmDeleteChoice)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-xs cursor-pointer flex items-center gap-1"
              >
                <Check size={13} />
                <span>Confirm</span>
              </button>
            </div>
          </div>
        )}

        {/* Unsaved Deletions Banner */}
        {isOwner && hasUnsavedChanges && (
          <div className="mb-3 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[11px] font-bold text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2 shrink-0">
            <span>
              Unsaved changes pending ({pendingDeletes.length} deletion{pendingDeletes.length === 1 ? '' : 's'}). Click Save to apply, or × to cancel without saving.
            </span>
          </div>
        )}

        {/* Gallery Content */}
        <div className="flex-1 overflow-y-auto pr-1 space-y-4">
          {allClothingChoices.length === 0 ? (
            <div className="p-6 rounded-xl border-2 border-dashed border-rose-300 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/20 text-center space-y-2">
              <Trash2 size={24} className="mx-auto text-rose-500" />
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                All items in this group are marked for deletion
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Click <span className="font-bold text-emerald-600 dark:text-emerald-400">Save</span> above to permanently remove them, or click <span className="font-bold">×</span> to cancel and keep everything.
              </p>
            </div>
          ) : (
            <>
              {/* Main preview of selected clothes */}
              {currentChoice && (
                <div
                  data-long-press-card="true"
                  {...getChoiceLongPressHandlers(currentChoice.id)}
                  className={`flex flex-col sm:flex-row gap-4 p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border items-center transition-[transform,border-color,box-shadow] duration-200 ${
                    holdingChoiceId === currentChoice.id
                      ? 'scale-[0.99] border-[#1d6eed] ring-2 ring-[#1d6eed]/40 shadow-md'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="relative w-36 h-44 sm:w-44 sm:h-52 bg-white dark:bg-slate-800 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 flex items-center justify-center p-2">
                    <img loading="lazy" decoding="async"
                      draggable={false}
                      src={currentChoice.imageUrl}
                      alt={currentChoice.name}
                      className="max-h-full max-w-full object-contain select-none"
                    />
                    <button
                      onClick={() => {
                        setZoomedImage({
                          url: currentChoice.imageUrl,
                          title: currentChoice.name,
                          images: allClothingChoices.map((c) => c.imageUrl),
                          currentIndex: allClothingChoices.findIndex((c) => c.id === currentChoice.id),
                          product: currentChoice.item,
                          isGroup: true
                        });
                      }}
                      className="absolute top-1.5 right-1.5 p-1 bg-black/60 hover:bg-black text-white rounded-full cursor-pointer shadow-xs"
                      title="Zoom In"
                    >
                      <ZoomIn size={14} />
                    </button>
                  </div>

                  <div className="flex-1 text-center sm:text-left space-y-2">
                    <div>
                      <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                        {currentChoice.name}
                      </p>
                      {currentChoice.isGroupCover && (
                        <span className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold block">
                          (Group Reference Thumbnail)
                        </span>
                      )}
                    </div>

                    {getPriceInfo(currentChoice).onSale ? (
                      <div className="flex flex-col items-center sm:items-start">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-base font-mono font-black text-red-600 dark:text-red-400">
                            RS: {getPriceInfo(currentChoice).price}/-
                          </span>
                          <span className="bg-red-600 text-white font-black text-[11px] sm:text-[11px] px-1.5 py-0.5 rounded shadow-xs font-mono">
                            {getPriceInfo(currentChoice).percentOff}%° OFF
                          </span>
                        </div>
                        <span className="text-xs font-mono line-through text-slate-400 dark:text-slate-500">
                          RS: {currentChoice.price}/-
                        </span>
                      </div>
                    ) : (
                      <p className="text-sm font-mono font-bold text-slate-900 dark:text-white">
                        RS: {currentChoice.price}/-
                      </p>
                    )}

                    {currentChoice.availableSizes && currentChoice.availableSizes.length > 0 && (
                      <div className="space-y-1">
                        <span className="text-[11px] text-slate-400 uppercase font-bold block">
                          Available Sizes:
                        </span>
                        <div className="flex flex-wrap gap-1 justify-center sm:justify-start">
                          {currentChoice.availableSizes.map((s) => (
                            <span
                              key={s}
                              className="px-2 py-0.5 bg-white dark:bg-slate-800 text-[11px] font-mono font-semibold rounded border border-slate-300 dark:border-slate-700"
                            >
                              {s}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Customer: Order this choice */}
                    {isCustomerView && (
                      currentChoice?.item?.isOutOfStock ? (
                        <div className="mt-2 py-2 px-4 bg-slate-200 dark:bg-slate-800 text-rose-600 dark:text-rose-400 font-extrabold text-xs uppercase tracking-wider rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center gap-1.5 mx-auto sm:mx-0">
                          <span>Out of Stock</span>
                        </div>
                      ) : (
                        <button
                          onClick={() => handleOrderChoice(currentChoice)}
                          style={{
                            backgroundColor: settings.cardOrderButtonColor || '#ef4444'
                          }}
                          className="mt-2 py-2 px-5 text-white font-extrabold text-xs uppercase tracking-wider rounded-lg shadow-sm hover:opacity-90 active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1.5 mx-auto sm:mx-0"
                        >
                          <ShoppingBag size={14} />
                          <span>{settings.cardOrderButtonText || 'ORDER THIS CHOICE'}</span>
                        </button>
                      )
                    )}

                    {/* Owner: Add Photo (unlimited) & Delete This Item (requires Confirm + Save) */}
                    {isOwner && (
                      <div className="flex flex-wrap items-center gap-2 mt-2 justify-center sm:justify-start">
                        <label className="py-2 px-3.5 bg-[#009b86] hover:bg-[#008270] active:scale-95 text-white font-bold text-xs uppercase tracking-wider rounded-lg shadow-sm transition-all cursor-pointer flex items-center gap-1.5">
                          {isUploading ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />}
                          <span>{isUploading ? 'Adding Photos...' : 'Add Photo'}</span>
                          <input
                            type="file"
                            multiple
                            accept="image/*"
                            onChange={handleAddPhotos}
                            className="hidden"
                            disabled={isUploading}
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => setConfirmDeleteChoice(currentChoice)}
                          className="py-2 px-3.5 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-bold text-xs uppercase tracking-wider rounded-lg shadow-sm transition-all cursor-pointer flex items-center gap-1.5"
                          title="Delete this selected product from group"
                        >
                          <Trash2 size={14} />
                          <span>Delete This Item</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* All related items in this group */}
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-2">
                  All Clothes in this Group ({allClothingChoices.length}) · {isOwner ? 'Manage or delete individually:' : 'Tap to choose:'}
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {allClothingChoices.map((choice) => {
                    const isSelected = currentChoice?.id === choice.id;
                    const isHoldingChoice = holdingChoiceId === choice.id;
                    return (
                      <div
                        key={choice.id}
                        data-long-press-card="true"
                        {...getChoiceLongPressHandlers(choice.id)}
                        onClick={() => setSelectedChoiceId(choice.id)}
                        className={`relative rounded-xl overflow-hidden bg-white dark:bg-slate-800/90 border-2 transition-all cursor-pointer p-2 flex flex-col justify-between ${
                          isHoldingChoice
                            ? 'scale-[0.98] border-[#1d6eed] ring-2 ring-[#1d6eed]/45 shadow-md'
                            : isSelected
                            ? 'border-emerald-500 shadow-md ring-2 ring-emerald-500/30'
                            : 'border-slate-200 dark:border-slate-700 hover:border-slate-400'
                        }`}
                      >
                        <div className="relative w-full aspect-square overflow-hidden rounded-lg bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-1">
                          <img loading="lazy" decoding="async"
                            draggable={false}
                            src={choice.imageUrl}
                            alt={choice.name}
                            className="max-h-full max-w-full object-contain select-none"
                          />
                          {isSelected && (
                            <span className="absolute top-1 right-1 p-1 bg-emerald-600 text-white rounded-full shadow-xs">
                              <Check size={11} strokeWidth={3} />
                            </span>
                          )}
                          {choice.isGroupCover && (
                            <span className="absolute top-1 left-1 px-1 py-0.5 rounded text-[11px] font-black uppercase bg-slate-900/80 text-white">
                              Ref
                            </span>
                          )}
                        </div>

                        <div className="pt-1.5 text-center">
                          <p className="text-[11px] font-bold text-slate-800 dark:text-slate-200 truncate">
                            {choice.name}
                          </p>
                          <span className="text-[11px] font-mono font-extrabold text-emerald-600 dark:text-emerald-400 block">
                            Rs. {choice.price}
                          </span>
                        </div>

                        {/* Customer: Order choice button */}
                        {isCustomerView && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOrderChoice(choice);
                            }}
                            className="mt-1.5 w-full py-1 bg-[#1d6eed] hover:bg-[#1558c7] text-white text-[11px] font-bold rounded-lg transition-colors flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                          >
                            <ShoppingBag size={11} />
                            <span>Order</span>
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {/* Owner only: '+' card at the end of all products inside the group to add more images */}
                  {isOwner && (
                    <label
                      className="relative rounded-xl border-2 border-dashed border-[#009b86]/70 hover:border-[#009b86] bg-teal-50/40 dark:bg-teal-950/20 hover:bg-teal-50 dark:hover:bg-teal-950/40 transition-all cursor-pointer p-3 flex flex-col items-center justify-center text-center min-h-[140px] group shadow-2xs select-none"
                      title="Add more images to this group"
                    >
                      <input
                        type="file"
                        multiple
                        accept="image/*"
                        onChange={handleAddPhotos}
                        className="hidden"
                        disabled={isUploading}
                      />
                      <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-[#009b86] text-white flex items-center justify-center shadow-xs group-hover:scale-110 active:scale-95 transition-transform mb-2">
                        {isUploading ? <Loader2 size={20} className="animate-spin" /> : <Plus size={24} strokeWidth={2.8} />}
                      </div>
                      <span className="text-xs font-black text-teal-800 dark:text-teal-200">
                        {isUploading ? 'Adding...' : 'Add Images'}
                      </span>
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 font-medium">
                        + Add More
                      </span>
                    </label>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {isOwner && !hasUnsavedChanges && !saveSuccess && (
          <div className="pt-3 mt-2 border-t border-slate-200 dark:border-slate-800 shrink-0">
            <NoChangesNotice show={true} />
          </div>
        )}
      </div>
    </div>
  );
};
