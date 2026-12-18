import React, { useState, useEffect } from 'react';
import { useStore } from '../context/StoreContext';
import {
  Palette,
  Check,
  Download,
  Mail,
  Database,
  RotateCcw,
  SlidersHorizontal,
  ArrowUpRight,
  CheckCircle2,
  AlertCircle,
  Sun,
  Moon
} from 'lucide-react';
import { NoChangesNotice } from './NoChangesNotice';
import { ShirtOverlay } from './ShirtOverlay';
import { splitShopName } from './ShopName';
import { OwnerToolShell } from './OwnerToolShell';

const DEFAULT_SHOP_COLOR = '#ffffff';
const DEFAULT_BUTTON_COLOR = '#1d6eed';
const DEFAULT_BUTTON_TEXT = 'Order';

const BUTTON_COLOR_SWATCHES: Array<{ hex: string; label: string }> = [
  { hex: '#1d6eed', label: 'Royal Blue (Default)' },
  { hex: '#dc2626', label: 'Crimson Red' },
  { hex: '#059669', label: 'Emerald Green' },
  { hex: '#d97706', label: 'Amber Gold' },
  { hex: '#7c3aed', label: 'Royal Purple' },
  { hex: '#e11d48', label: 'Rose Pink' },
  { hex: '#0d9488', label: 'Teal' },
  { hex: '#0f172a', label: 'Obsidian Black' }
];

const PRESET_SWATCHES: Array<{ hex: string; label: string }> = [
  { hex: '#ffffff', label: 'Default (Golden Accent)' },
  { hex: '#f8fafc', label: 'Crisp White' },
  { hex: '#c59b27', label: 'Royal Gold' },
  { hex: '#d97706', label: 'Warm Amber' },
  { hex: '#dc2626', label: 'Crimson' },
  { hex: '#e11d48', label: 'Rose' },
  { hex: '#ea580c', label: 'Terracotta' },
  { hex: '#059669', label: 'Emerald' },
  { hex: '#0d9488', label: 'Teal' },
  { hex: '#2563eb', label: 'Cobalt' },
  { hex: '#4f46e5', label: 'Indigo' },
  { hex: '#7c3aed', label: 'Plum' },
  { hex: '#334155', label: 'Slate' },
  { hex: '#0f172a', label: 'Obsidian' }
];

const formatSize = (bytes: number) =>
  `${(bytes / (1024 * 1024)).toFixed(bytes > 10 * 1024 * 1024 ? 0 : 1)} MB`;

const isLightColor = (hex: string) => {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 185;
};

export const StoreCustomizerModal: React.FC = () => {
  const {
    isStoreCustomizerOpen,
    setIsStoreCustomizerOpen,
    settings,
    saveSettingsNow,
    exportShopDataBackup,
    getShopDataResetPreview,
    setIsDataResetModalOpen
  } = useStore();

  const resolveInitialBtnColor = (raw?: string) => {
    const c = (raw || '').trim().toLowerCase();
    return !c || c === '#ef4444' ? DEFAULT_BUTTON_COLOR : raw!;
  };
  const resolveInitialBtnText = (raw?: string) => {
    const t = (raw || '').trim();
    return !t || t === 'ORDER' ? DEFAULT_BUTTON_TEXT : t;
  };

  const [activeTab, setActiveTab] = useState<'appearance' | 'backup'>('appearance');
  const [shopNameColor, setShopNameColor] = useState(settings.shopNameColor || DEFAULT_SHOP_COLOR);
  const [cardOrderButtonColor, setCardOrderButtonColor] = useState(() =>
    resolveInitialBtnColor(settings.cardOrderButtonColor)
  );
  const [cardOrderButtonText, setCardOrderButtonText] = useState(() =>
    resolveInitialBtnText(settings.cardOrderButtonText)
  );
  const [previewSurface, setPreviewSurface] = useState<'dark' | 'light'>(
    settings.theme === 'dark' ? 'dark' : 'light'
  );
  const [savePhase, setSavePhase] = useState<'idle' | 'sending' | 'done'>('idle');
  const [saveError, setSaveError] = useState('');

  // Backup section state
  const [exportBusy, setExportBusy] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ done: number; total: number } | null>(null);
  const [exportResult, setExportResult] = useState<{
    ok: boolean;
    products?: number;
    photos?: number;
    missing?: number;
    bytes?: number;
    url?: string;
    fileName?: string;
  } | null>(null);
  const [emailBackupBusy, setEmailBackupBusy] = useState(false);
  const [emailBackupMsg, setEmailBackupMsg] = useState('');

  const handleEmailBackup = async () => {
    setEmailBackupBusy(true);
    setEmailBackupMsg('Sending backup copy…');
    try {
      const headers: Record<string, string> = {};
      try {
        const t = sessionStorage.getItem('np_session_token');
        if (t) headers['Authorization'] = `Bearer ${t}`;
      } catch { /* ignore */ }
      const r = await fetch('/api/owner/backup/email', { method: 'POST', headers, credentials: 'include' });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j?.ok) {
        setEmailBackupMsg(`Backup emailed to ${j.to || 'your owner email'}.`);
      } else {
        setEmailBackupMsg(j?.error || 'Could not email backup. Check SMTP settings.');
      }
    } catch {
      setEmailBackupMsg('Could not email backup right now.');
    } finally {
      setEmailBackupBusy(false);
    }
  };

  useEffect(() => {
    if (isStoreCustomizerOpen) {
      setActiveTab('appearance');
      setShopNameColor(settings.shopNameColor || DEFAULT_SHOP_COLOR);
      setCardOrderButtonColor(resolveInitialBtnColor(settings.cardOrderButtonColor));
      setCardOrderButtonText(resolveInitialBtnText(settings.cardOrderButtonText));
      setPreviewSurface(settings.theme === 'dark' ? 'dark' : 'light');
      setSavePhase('idle');
      setSaveError('');
      setExportBusy(false);
      setExportProgress(null);
      setExportResult(null);
    }
  }, [
    isStoreCustomizerOpen,
    settings.shopNameColor,
    settings.cardOrderButtonColor,
    settings.cardOrderButtonText,
    settings.theme
  ]);

  if (!isStoreCustomizerOpen) return null;

  const initialColor = (settings.shopNameColor || DEFAULT_SHOP_COLOR).toLowerCase();
  const currentColor = (shopNameColor || DEFAULT_SHOP_COLOR).toLowerCase();
  const isDefaultColor = currentColor === DEFAULT_SHOP_COLOR;

  const initialBtnColor = resolveInitialBtnColor(settings.cardOrderButtonColor).toLowerCase();
  const currentBtnColor = (cardOrderButtonColor || DEFAULT_BUTTON_COLOR).toLowerCase();
  const initialBtnText = resolveInitialBtnText(settings.cardOrderButtonText);
  const currentBtnText = (cardOrderButtonText.trim() || DEFAULT_BUTTON_TEXT).slice(0, 18);
  const isDefaultButton =
    currentBtnColor === DEFAULT_BUTTON_COLOR.toLowerCase() && currentBtnText === DEFAULT_BUTTON_TEXT;

  const hasChanges =
    currentColor !== initialColor ||
    currentBtnColor !== initialBtnColor ||
    currentBtnText !== initialBtnText;
  const busy = savePhase !== 'idle';

  const { first, last } = splitShopName(settings.shopName);
  const preview = getShopDataResetPreview();
  const selectedPreset = PRESET_SWATCHES.find((s) => s.hex.toLowerCase() === currentColor);
  const normalizedHexInput = /^#[0-9a-f]{6}$/i.test(shopNameColor) ? shopNameColor : DEFAULT_SHOP_COLOR;
  const normalizedBtnHexInput = /^#[0-9a-f]{6}$/i.test(cardOrderButtonColor)
    ? cardOrderButtonColor
    : DEFAULT_BUTTON_COLOR;

  const handleClose = () => {
    if (busy) return;
    setSaveError('');
    setIsStoreCustomizerOpen(false);
  };

  const handleResetDefault = () => {
    setShopNameColor(DEFAULT_SHOP_COLOR);
    setSaveError('');
  };

  const handleResetButtonDefault = () => {
    setCardOrderButtonColor(DEFAULT_BUTTON_COLOR);
    setCardOrderButtonText(DEFAULT_BUTTON_TEXT);
    setSaveError('');
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!hasChanges || busy) return;
    setSaveError('');
    setSavePhase('sending');

    const ok = await saveSettingsNow(
      {
        shopNameColor: shopNameColor || DEFAULT_SHOP_COLOR,
        cardOrderButtonColor: cardOrderButtonColor || DEFAULT_BUTTON_COLOR,
        cardOrderButtonText: currentBtnText
      },
      { deferBeforeMs: 1300 }
    );

    if (!ok) {
      setSavePhase('idle');
      setSaveError('Could not reach the server. Nothing was changed—check your connection and press Save again.');
      return;
    }

    setSavePhase('done');
    setTimeout(() => {
      setSavePhase('idle');
      setIsStoreCustomizerOpen(false);
    }, 900);
  };

  const handleExportBackup = async () => {
    if (exportBusy) return;
    setExportBusy(true);
    setExportResult(null);
    setExportProgress({ done: 0, total: preview.productItemsCount });
    const stats = await exportShopDataBackup((done, total) => setExportProgress({ done, total }));
    setExportBusy(false);
    setExportProgress(null);
    setExportResult(
      stats
        ? {
            ok: true,
            products: stats.products,
            photos: stats.photosEmbedded,
            missing: stats.photosMissing,
            bytes: stats.bytes,
            url: stats.url,
            fileName: stats.fileName
          }
        : { ok: false }
    );
  };

  const exportPct =
    exportProgress && exportProgress.total > 0
      ? Math.min(99, Math.round((exportProgress.done / exportProgress.total) * 100))
      : 0;

  const footerNode = (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div className="min-w-0">
        {activeTab === 'appearance' ? (
          hasChanges ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Unsaved color or button updates ready to publish.
            </p>
          ) : (
            <NoChangesNotice show={!hasChanges} />
          )
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            {preview.productItemsCount} products · {preview.productGroupsCount} groups · {preview.ordersCount} orders
          </p>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 shrink-0">
        <button
          type="button"
          onClick={handleClose}
          disabled={busy}
          className="min-h-10 px-4 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 text-xs font-semibold rounded-xl cursor-pointer transition-colors disabled:opacity-40 whitespace-nowrap"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={!hasChanges || busy}
          className={`min-h-10 px-5 text-xs sm:text-sm font-semibold rounded-xl transition-all whitespace-nowrap ${
            hasChanges && !busy
              ? 'bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white shadow-xs cursor-pointer'
              : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-400 dark:text-zinc-500 border border-zinc-200 dark:border-zinc-800 cursor-not-allowed'
          }`}
        >
          Save Color
        </button>
      </div>
    </div>
  );

  return (
    <OwnerToolShell
      toolId="colour_backup"
      title="Store Colour & Data Backup"
      subtitle={
        <span className="font-mono tabular-nums">
          {isDefaultColor ? 'Default Gold' : normalizedHexInput.toUpperCase()} · Button {normalizedBtnHexInput.toUpperCase()} · {preview.productItemsCount} products
        </span>
      }
      icon={<Palette size={17} />}
      maxWidthClass="max-w-3xl"
      ariaLabel="Store Color and Data Backup"
      hiddenContent={busy}
      disableClose={busy}
      footer={footerNode}
      onClose={handleClose}
      portalOverlay={
        busy ? (
          <ShirtOverlay
            done={savePhase === 'done'}
            title={savePhase === 'done' ? 'Saved!' : 'Saving to server…'}
            sub={savePhase === 'done' ? 'Your shop appearance is live on every device.' : 'Please wait a moment'}
          />
        ) : null
      }
    >
      <div className="p-4 sm:p-6 space-y-5">
        {/* Segmented Sub-Navigation */}
        <div
          role="tablist"
          aria-label="Colour and Backup sections"
          className="inline-flex items-center p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'appearance'}
            onClick={() => setActiveTab('appearance')}
            className={`min-h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              activeTab === 'appearance'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-2xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            <Palette size={13} />
            <span>Store Appearance</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'backup'}
            onClick={() => setActiveTab('backup')}
            className={`min-h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              activeTab === 'backup'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-2xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            <Database size={13} />
            <span>Backup &amp; Recovery</span>
          </button>
        </div>

        {saveError && (
          <div
            role="alert"
            className="text-xs font-medium px-3.5 py-2.5 rounded-xl border bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900 flex items-center gap-2"
          >
            <AlertCircle size={15} className="shrink-0" />
            <span>{saveError}</span>
          </div>
        )}

        {/* TAB 1: STORE APPEARANCE */}
        {activeTab === 'appearance' && (
          <form onSubmit={handleSave} className="space-y-6">
            {/* Combined Live Storefront Preview */}
            <div
              data-testid="shop-color-live-preview"
              className={`rounded-xl border transition-colors duration-200 overflow-hidden ${
                previewSurface === 'dark'
                  ? 'bg-zinc-900 border-zinc-800'
                  : 'bg-[#fcf9f4] border-zinc-200'
              }`}
            >
              <div
                className={`px-4 py-2.5 border-b flex items-center justify-between gap-2 ${
                  previewSurface === 'dark'
                    ? 'border-zinc-800 bg-zinc-950/60'
                    : 'border-zinc-200/80 bg-white/80'
                }`}
              >
                <span
                  className={`text-xs font-medium flex items-center gap-1.5 min-w-0 truncate ${
                    previewSurface === 'dark' ? 'text-zinc-300' : 'text-zinc-600'
                  }`}
                >
                  <span>Live Storefront Preview</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate font-mono text-[11px]">
                    {isDefaultColor ? 'Gold Accent' : selectedPreset ? selectedPreset.label : normalizedHexInput.toUpperCase()}
                  </span>
                </span>

                <div
                  role="group"
                  aria-label="Preview background surface"
                  className={`flex items-center gap-0.5 p-0.5 rounded-lg border shrink-0 ${
                    previewSurface === 'dark'
                      ? 'bg-zinc-900 border-zinc-700'
                      : 'bg-zinc-100 border-zinc-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setPreviewSurface('light')}
                    aria-pressed={previewSurface === 'light'}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                      previewSurface === 'light'
                        ? 'bg-white text-zinc-900 shadow-2xs'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Sun size={11} /> Light
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewSurface('dark')}
                    aria-pressed={previewSurface === 'dark'}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                      previewSurface === 'dark'
                        ? 'bg-zinc-800 text-white shadow-2xs'
                        : 'text-zinc-500 hover:text-zinc-900'
                    }`}
                  >
                    <Moon size={11} /> Dark
                  </button>
                </div>
              </div>

              <div className="px-5 py-5 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="text-center sm:text-left">
                  <span className="font-luxury font-extrabold uppercase tracking-[0.08em] text-xl sm:text-2xl leading-tight inline-flex items-baseline justify-center sm:justify-start flex-wrap gap-x-[0.35em]">
                    <span
                      className={`transition-colors duration-150 ${
                        isDefaultColor ? 'text-transparent bg-clip-text np-gold-text' : ''
                      }`}
                      style={isDefaultColor ? undefined : { color: shopNameColor }}
                    >
                      {first}
                    </span>
                    {last && (
                      <span className="text-transparent bg-clip-text np-gold-text">
                        {last}
                      </span>
                    )}
                  </span>
                  <p className={`text-[11px] mt-1 ${previewSurface === 'dark' ? 'text-zinc-400' : 'text-zinc-500'}`}>
                    Header title &amp; card call-to-action preview
                  </p>
                </div>

                {/* Mini Product Card Button Preview */}
                <div
                  className={`px-3.5 py-2.5 rounded-xl border flex items-center gap-3 shrink-0 ${
                    previewSurface === 'dark'
                      ? 'bg-zinc-950 border-zinc-800'
                      : 'bg-white border-zinc-200'
                  }`}
                >
                  <div className="text-left">
                    <p className={`text-[11px] font-semibold ${previewSurface === 'dark' ? 'text-zinc-200' : 'text-zinc-800'}`}>
                      Sample Product
                    </p>
                    <p className={`text-[11px] font-mono tabular-nums ${previewSurface === 'dark' ? 'text-zinc-400' : 'text-zinc-500'}`}>
                      Rs. 1,450
                    </p>
                  </div>
                  <span
                    className="px-3.5 py-1.5 rounded-lg text-xs font-bold text-white shadow-2xs inline-flex items-center justify-center whitespace-nowrap"
                    style={{ backgroundColor: normalizedBtnHexInput }}
                  >
                    {currentBtnText}
                  </span>
                </div>
              </div>
            </div>

            {/* Section 1: Shop Name Text Color */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">
                    Shop Name Color
                  </h4>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Default uses the golden gradient accent. Choose a preset or pick a custom hex value.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleResetDefault}
                  data-testid="shop-color-default-btn"
                  aria-pressed={isDefaultColor}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer border ${
                    isDefaultColor
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                      : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-400'
                  }`}
                  title="Reset shop name color to default golden accent"
                >
                  <RotateCcw size={12} className="shrink-0" />
                  <span>{isDefaultColor ? 'Default (Gold)' : 'Default'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {PRESET_SWATCHES.map((swatch) => {
                  const isSelected = currentColor === swatch.hex.toLowerCase();
                  const isWhite = swatch.hex.toLowerCase() === '#ffffff';
                  const darkCheck = isLightColor(swatch.hex);

                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      onClick={() => {
                        setShopNameColor(swatch.hex);
                        setSaveError('');
                      }}
                      title={swatch.label}
                      aria-label={swatch.label}
                      aria-pressed={isSelected}
                      className={`relative w-8 h-8 rounded-full transition-transform active:scale-90 cursor-pointer flex items-center justify-center ${
                        isSelected
                          ? 'ring-2 ring-emerald-600 dark:ring-emerald-400 ring-offset-2 ring-offset-white dark:ring-offset-zinc-950 scale-105'
                          : 'hover:scale-105'
                      } ${
                        isWhite
                          ? 'border-2 border-zinc-300 dark:border-zinc-500'
                          : isLightColor(swatch.hex)
                          ? 'border border-zinc-300 dark:border-zinc-600'
                          : 'border border-black/15 dark:border-white/15'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    >
                      {isSelected && (
                        <Check
                          size={14}
                          className={darkCheck ? 'text-zinc-900' : 'text-white'}
                          strokeWidth={3}
                        />
                      )}
                    </button>
                  );
                })}

                <label
                  className="relative w-8 h-8 rounded-full overflow-hidden border border-zinc-300 dark:border-zinc-600 shadow-2xs cursor-pointer hover:scale-105 transition-transform flex items-center justify-center bg-gradient-to-tr from-rose-500 via-amber-400 to-indigo-500"
                  title="Choose custom color"
                  aria-label="Choose custom color"
                >
                  <input
                    type="color"
                    value={normalizedHexInput}
                    onChange={(e) => {
                      setShopNameColor(e.target.value);
                      setSaveError('');
                    }}
                    className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                  />
                </label>

                <span className="ml-auto text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  {isDefaultColor ? 'GOLD' : normalizedHexInput.toUpperCase()}
                </span>
              </div>

              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Store name, location, and contact links are managed in Owner Profile → Store Identity.
              </p>
            </section>

            <hr className="border-zinc-200 dark:border-zinc-800" />

            {/* Section 2: Product Card Order Button Color & Text */}
            <section className="space-y-3.5" data-testid="card-button-customizer-section">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">
                    Product Card Order Button
                  </h4>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Customize the Order button color and label across all product cards.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleResetButtonDefault}
                  data-testid="card-button-default-btn"
                  aria-pressed={isDefaultButton}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer border ${
                    isDefaultButton
                      ? 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400'
                      : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-400'
                  }`}
                  title="Reset Order button color and text to default"
                >
                  <RotateCcw size={12} className="shrink-0" />
                  <span>Default</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                    Button Label
                  </label>
                  <input
                    type="text"
                    maxLength={18}
                    value={cardOrderButtonText}
                    onChange={(e) => {
                      setCardOrderButtonText(e.target.value);
                      setSaveError('');
                    }}
                    placeholder="Order"
                    className="w-full min-h-10 px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                </div>

                <div>
                  <span className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                    Active Button Color
                  </span>
                  <div className="min-h-10 px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                      <span
                        className="w-4 h-4 rounded-full border border-black/15 shrink-0"
                        style={{ backgroundColor: normalizedBtnHexInput }}
                      />
                      {normalizedBtnHexInput.toUpperCase()}
                    </span>
                    <span
                      className="px-3 py-1 rounded-md text-[11px] font-bold text-white"
                      style={{ backgroundColor: normalizedBtnHexInput }}
                    >
                      {currentBtnText}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                {BUTTON_COLOR_SWATCHES.map((swatch) => {
                  const isSelected = currentBtnColor === swatch.hex.toLowerCase();
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      onClick={() => {
                        setCardOrderButtonColor(swatch.hex);
                        setSaveError('');
                      }}
                      title={swatch.label}
                      aria-label={swatch.label}
                      aria-pressed={isSelected}
                      className={`relative w-8 h-8 rounded-full transition-transform active:scale-90 cursor-pointer flex items-center justify-center border border-black/15 dark:border-white/15 ${
                        isSelected
                          ? 'ring-2 ring-emerald-600 dark:ring-emerald-400 ring-offset-2 ring-offset-white dark:ring-offset-zinc-950 scale-105'
                          : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    >
                      {isSelected && <Check size={14} className="text-white" strokeWidth={3} />}
                    </button>
                  );
                })}

                <label
                  className="relative w-8 h-8 rounded-full overflow-hidden border border-zinc-300 dark:border-zinc-600 shadow-2xs cursor-pointer hover:scale-105 transition-transform flex items-center justify-center bg-gradient-to-tr from-rose-500 via-amber-400 to-indigo-500"
                  title="Choose custom button color"
                  aria-label="Choose custom button color"
                >
                  <input
                    type="color"
                    value={normalizedBtnHexInput}
                    onChange={(e) => {
                      setCardOrderButtonColor(e.target.value);
                      setSaveError('');
                    }}
                    className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                  />
                </label>
              </div>
            </section>
          </form>
        )}

        {/* TAB 2: BACKUP & RECOVERY */}
        {activeTab === 'backup' && (
          <section className="space-y-5">
            {/* Store Data Snapshot Metrics */}
            <div className="grid grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Products
                </p>
                <p className="font-display text-xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 mt-1">
                  {preview.productItemsCount.toLocaleString('en-IN')}
                </p>
              </div>
              <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Groups
                </p>
                <p className="font-display text-xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 mt-1">
                  {preview.productGroupsCount.toLocaleString('en-IN')}
                </p>
              </div>
              <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Orders
                </p>
                <p className="font-display text-xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 mt-1">
                  {preview.ordersCount.toLocaleString('en-IN')}
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 space-y-4">
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">
                  Full Store Snapshot (.json)
                </h4>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  Download a complete backup containing your catalog, embedded product photos, categories, appearance settings, and order records. Or open recovery tools to restore a previous snapshot, shrink image storage, or reset store data.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={handleExportBackup}
                  disabled={exportBusy}
                  className="min-h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <Download size={15} className="shrink-0" />
                  <span>{exportBusy ? 'Preparing…' : 'Export (.json)'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleEmailBackup}
                  disabled={emailBackupBusy}
                  className="min-h-10 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200/80 dark:bg-zinc-900 dark:hover:bg-zinc-800 disabled:opacity-60 border border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-100 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <Mail size={14} className="text-zinc-500 shrink-0" />
                  <span>{emailBackupBusy ? 'Sending…' : 'Email Copy'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsStoreCustomizerOpen(false);
                    setIsDataResetModalOpen(true);
                  }}
                  className="min-h-10 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200/80 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-100 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <SlidersHorizontal size={14} className="text-zinc-500 shrink-0" />
                  <span>Restore &amp; Reset</span>
                  <ArrowUpRight size={14} className="text-zinc-400 shrink-0" />
                </button>
              </div>
              {emailBackupMsg && (
                <p role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {emailBackupMsg}
                </p>
              )}

              {exportBusy && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    <span>Building snapshot file…</span>
                    <span className="font-mono tabular-nums">
                      {exportProgress && exportProgress.total > 0 ? `${exportPct}%` : '…'}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-[width] duration-300 ease-out"
                      style={{ width: `${Math.max(exportPct, 8)}%` }}
                    />
                  </div>
                </div>
              )}

              {exportResult?.ok && (
                <div className="p-3.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 size={15} className="shrink-0" />
                    <span>
                      Backup ready: {exportResult.products} products, {exportResult.photos} photos (
                      <span className="font-mono tabular-nums">{formatSize(exportResult.bytes || 0)}</span>)
                    </span>
                  </div>
                  {Boolean(exportResult.missing) && (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      Note: {exportResult.missing} photo(s) could not be read from the server and were omitted.
                    </p>
                  )}
                  {exportResult.url && (
                    <p className="text-xs text-zinc-600 dark:text-zinc-300">
                      If the download did not start automatically,{' '}
                      <a
                        href={exportResult.url}
                        download={exportResult.fileName}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold underline text-emerald-700 dark:text-emerald-400"
                      >
                        save backup file manually
                      </a>
                      .
                    </p>
                  )}
                </div>
              )}

              {exportResult && !exportResult.ok && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex items-center gap-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                  <AlertCircle size={15} className="shrink-0" />
                  <span>Could not create the backup file. Please try again.</span>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </OwnerToolShell>
  );
};
