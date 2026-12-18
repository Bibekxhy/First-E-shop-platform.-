import React, { useMemo, useState } from 'react';
import {
  Check,
  RotateCcw,
  Calendar,
  Eye,
  Menu,
  LogIn,
  Moon,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  DEFAULT_PAGE_DECOR,
  FESTIVAL_DECOR_THEMES,
  OFFER_DECOR_THEMES,
  PAGE_DECOR_THEMES,
  formatHangingBarTitle,
  getDefaultHangingBarSublabel,
  getDefaultHangingBarTitle,
  isNewYearDecorId,
  pageDecorById,
  type PageDecorActivationMode,
  type PageDecorEffectLevel,
  type PageDecorSettings,
  type PageDecorTheme,
} from '../data/pageDecorThemes';
import {
  HeaderDecorTrim,
  HeaderFestiveParticles,
  PageDecorAtmosphere,
} from './PageDecorAtmosphere';

interface CategorySaleDecorateTabProps {
  value: PageDecorSettings;
  onChange: (next: PageDecorSettings) => void;
  shopName: string;
  isSaleLive: boolean;
  offerSummaryLabel: string;
}

type ThemeFilter = 'all' | 'festivals' | 'offers';

const ThemePresetCard: React.FC<{
  theme: PageDecorTheme;
  selected: boolean;
  onSelect: () => void;
}> = ({ theme, selected, onSelect }) => {
  const [c1, c2, c3] = theme.swatches;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`group relative flex flex-col justify-between text-left rounded-xl border p-3 transition-colors cursor-pointer min-h-[96px] ${
        selected
          ? 'border-emerald-600 ring-2 ring-emerald-500/20 bg-emerald-50/50 dark:bg-emerald-950/25'
          : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:border-zinc-300 dark:hover:border-zinc-700'
      }`}
    >
      <div>
        {/* 3-tone palette swatch bar */}
        <div className="h-2 w-full rounded-full overflow-hidden flex mb-2.5 border border-black/5 dark:border-white/10">
          <span className="flex-1" style={{ backgroundColor: c1 }} />
          <span className="flex-1" style={{ backgroundColor: c2 }} />
          <span className="flex-1" style={{ backgroundColor: c3 }} />
        </div>

        <div className="flex items-start justify-between gap-2">
          <p className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-50 leading-snug truncate">
            {theme.name}
          </p>
          {selected && (
            <span className="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
              <Check size={11} strokeWidth={3} />
            </span>
          )}
        </div>

        <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-snug mt-0.5 line-clamp-1">
          {theme.tagline}
        </p>
      </div>

      {(theme.supportsCustomYear || theme.forceDarkSurface) && (
        <div className="mt-2 pt-1.5 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
          {theme.supportsCustomYear && (
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 whitespace-nowrap">
              <Calendar size={11} />
              Custom Year
            </span>
          )}
          {theme.forceDarkSurface && (
            <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-300 whitespace-nowrap">
              <Moon size={11} />
              Night Glow
            </span>
          )}
        </div>
      )}
    </button>
  );
};

export const CategorySaleDecorateTab: React.FC<CategorySaleDecorateTabProps> = ({
  value,
  onChange,
  shopName,
  isSaleLive,
  offerSummaryLabel,
}) => {
  const [themeFilter, setThemeFilter] = useState<ThemeFilter>('all');
  const [showMobilePreview, setShowMobilePreview] = useState(false);

  const selectedTheme = pageDecorById(value.themeId);
  const isDefault = selectedTheme.id === 'default';
  const showCustomYearBar = isNewYearDecorId(selectedTheme.id);

  const rawName = (shopName || 'Shop').trim();
  const nameParts = rawName.split(/\s+/).filter(Boolean);
  const firstName = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : rawName;
  const lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : '';

  const defaultBarTitle = getDefaultHangingBarTitle(selectedTheme);
  const previewBarTitle = isDefault
    ? isSaleLive
      ? 'General Shopping / Sale'
      : 'Normal Storefront'
    : formatHangingBarTitle(selectedTheme, value.customTitle, value.customYear);

  const previewSublabel = offerSummaryLabel || getDefaultHangingBarSublabel(selectedTheme);
  const hasCustomTitleOverride = Boolean((value.customTitle || '').trim());
  const willShowNow = !isDefault && (value.activationMode === 'always' || isSaleLive);
  const previewDark = !isDefault && Boolean(selectedTheme.forceDarkSurface);

  const update = (patch: Partial<PageDecorSettings>) => {
    onChange({ ...value, ...patch });
  };

  const particleSummary = useMemo(() => {
    if (isDefault) return 'Header particles activate only when a discount is live.';
    if (value.effectLevel === 'off') return 'Particles paused · theme colors and bars remain active.';
    return `Moving ${selectedTheme.particleStyle} effect active in headers and backdrop.`;
  }, [isDefault, value.effectLevel, selectedTheme.particleStyle]);

  const selectTheme = (theme: PageDecorTheme) => {
    const switchingTheme = theme.id !== value.themeId;
    update({
      themeId: theme.id,
      customYear: theme.supportsCustomYear ? value.customYear || '' : '',
      ...(switchingTheme ? { customTitle: '' } : {}),
    });
  };

  const livePreviewCard = (compactMobile: boolean) => (
    <div
      className={`relative rounded-xl border overflow-hidden transition-colors ${
        previewDark
          ? 'bg-[#09090f] border-zinc-800 text-white'
          : 'bg-white dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-50'
      }`}
    >
      {!isDefault && (
        <>
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              backgroundImage: previewDark ? selectedTheme.pageBgDark : selectedTheme.pageBgLight,
            }}
          />
          <PageDecorAtmosphere
            theme={selectedTheme}
            active={true}
            effectLevel={value.effectLevel}
            variant="contained"
          />
        </>
      )}

      {/* Mini Store Header with Custom Header BG & Live Moving Particles */}
      {(() => {
        const showCustomHeader = !isDefault || isSaleLive;
        const headerLight = showCustomHeader && Boolean(selectedTheme.headerIsLight);
        return (
          <>
            <div
              className={`relative z-10 overflow-hidden px-3 py-2.5 border-b ${
                showCustomHeader ? '' : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800'
              }`}
              style={
                showCustomHeader
                  ? {
                      background: selectedTheme.headerBg,
                      color: selectedTheme.headerText,
                      borderColor: selectedTheme.headerBorder,
                    }
                  : undefined
              }
            >
              <HeaderFestiveParticles
                theme={selectedTheme}
                active={!isDefault}
                isDiscountLive={isSaleLive}
                effectLevel={value.effectLevel}
                compact
              />

              <div className="relative z-10 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                      !showCustomHeader
                        ? 'bg-zinc-100 dark:bg-zinc-800'
                        : headerLight
                        ? 'bg-white/70 border border-black/10'
                        : 'bg-black/25 border border-white/20'
                    }`}
                  >
                    <Menu size={12} />
                  </span>
                  <span
                    className="text-xs font-extrabold tracking-wide uppercase truncate flex items-baseline gap-1"
                    style={
                      showCustomHeader
                        ? {
                            textShadow: headerLight
                              ? '0 1px 8px rgba(255,255,255,0.88)'
                              : '0 1px 6px rgba(0,0,0,0.45)',
                          }
                        : undefined
                    }
                  >
                    <span>{firstName}</span>
                    {lastName && (
                      <span
                        style={
                          showCustomHeader
                            ? {
                                color: selectedTheme.headerAccentText,
                              }
                            : undefined
                        }
                        className={!showCustomHeader ? 'text-amber-600 dark:text-amber-400' : ''}
                      >
                        {lastName}
                      </span>
                    )}
                  </span>
                </div>
                <span
                  className="px-2 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap shadow-2xs"
                  style={
                    showCustomHeader
                      ? {
                          backgroundColor: selectedTheme.accentBg,
                          color: selectedTheme.accentText,
                        }
                      : { backgroundColor: '#10b981', color: '#ffffff' }
                  }
                >
                  <LogIn size={11} />
                  Sign In
                </span>
              </div>
            </div>

            {/* 3px Festive Header Trim */}
            <div className="relative z-10">
              <HeaderDecorTrim theme={selectedTheme} active={showCustomHeader} heightClass="h-[3px]" />
            </div>
          </>
        );
      })()}

      {/* Hanging Bar + Storefront Snapshot */}
      <div className={`relative z-10 px-3 pt-0 ${compactMobile ? 'pb-2.5' : 'pb-3.5 space-y-3'}`}>
        {(() => {
          const barLight = Boolean(selectedTheme.headerIsLight);
          const barTextShadow = barLight
            ? '0 1px 6px rgba(255,255,255,0.9)'
            : '0 1px 5px rgba(0,0,0,0.55)';
          const barBoxShadow = barLight
            ? '0 6px 14px -4px rgba(15,23,42,0.20), inset 0 1px 0 rgba(255,255,255,0.75)'
            : `0 6px 14px -4px ${selectedTheme.barGlow}, inset 0 1px 0 rgba(255,255,255,0.2)`;
          return (
            <div className="flex items-start justify-between gap-2">
              <div
                className="relative overflow-hidden px-2.5 py-1.5 rounded-b-xl border border-t-0 max-w-[68%]"
                style={{
                  background: selectedTheme.headerBg,
                  borderColor: selectedTheme.headerBorder,
                  color: selectedTheme.headerText,
                  boxShadow: barBoxShadow,
                }}
              >
                <p
                  className="relative z-10 text-[11px] font-bold tracking-wide leading-tight truncate"
                  style={{ textShadow: barTextShadow }}
                >
                  {previewBarTitle}
                </p>
                <p
                  className="relative z-10 text-[11px] font-semibold leading-tight mt-0.5 truncate"
                  style={{
                    color: selectedTheme.headerAccentText,
                    textShadow: barTextShadow,
                  }}
                >
                  {previewSublabel}
                </p>
              </div>

              <div
                className="relative overflow-hidden px-2.5 py-1.5 rounded-b-xl border border-t-0 text-right shrink-0"
                style={{
                  background: selectedTheme.headerBg,
                  borderColor: selectedTheme.headerBorder,
                  color: selectedTheme.headerText,
                  boxShadow: barBoxShadow,
                }}
              >
                <p
                  className="relative z-10 text-[11px] font-bold leading-tight whitespace-nowrap"
                  style={{ textShadow: barTextShadow }}
                >
                  Sign In
                </p>
                <p
                  className="relative z-10 text-[11px] font-semibold leading-tight whitespace-nowrap"
                  style={{
                    color: selectedTheme.headerAccentText,
                    textShadow: barTextShadow,
                  }}
                >
                  Tap to Shop
                </p>
              </div>
            </div>
          );
        })()}

        {!compactMobile && (
          <div className="grid grid-cols-2 gap-2.5 items-stretch">
            <div
              className={`rounded-xl border p-2.5 ${
                previewDark
                  ? 'bg-zinc-900/90 border-zinc-800'
                  : 'bg-white/95 dark:bg-zinc-900/90 border-zinc-200 dark:border-zinc-800'
              }`}
            >
              <div
                className={`aspect-[4/3] rounded-lg mb-2 flex items-center justify-center text-xs font-medium ${
                  previewDark ? 'bg-zinc-800 text-zinc-400' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400'
                }`}
              >
                Product Photo
              </div>
              <p className="text-xs font-semibold truncate">Classic Hoodie</p>
              <div className="flex items-baseline gap-1.5 mt-0.5 flex-wrap font-mono tabular-nums">
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                  Rs. 1,199
                </span>
                <span className="text-[11px] line-through text-zinc-400">1,599</span>
              </div>
            </div>

            <div
              className={`rounded-xl border p-2.5 flex flex-col justify-between ${
                previewDark
                  ? 'bg-zinc-900/90 border-zinc-800'
                  : 'bg-white/95 dark:bg-zinc-900/90 border-zinc-200 dark:border-zinc-800'
              }`}
            >
              <div>
                <p className="text-xs font-semibold">Synced Everywhere</p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
                  Homepage, Customer Hub, Side Sliders &amp; Login match automatically.
                </p>
              </div>
              <div
                className="mt-2.5 py-1.5 px-2 rounded-lg text-center text-[11px] font-semibold truncate"
                style={{
                  backgroundColor: selectedTheme.accentBg,
                  color: selectedTheme.accentText,
                }}
              >
                Button &amp; Slider Accent
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
      {/* Mobile / Tablet Compact Collapsible Preview Bar (maximizes scroll room while keeping 1-tap live preview) */}
      <div
        data-testid="decorate-static-preview-mobile"
        className="lg:hidden shrink-0 px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-zinc-900/60 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Eye size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {isDefault ? 'Default Storefront' : selectedTheme.name}
            </span>
            {!isDefault && (
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400 hidden min-[380px]:inline truncate">
                · {value.activationMode === 'always' ? 'Always on' : 'During sale'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!isDefault && (
              <button
                type="button"
                onClick={() => onChange({ ...DEFAULT_PAGE_DECOR })}
                className="min-h-8 px-2 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
              >
                <RotateCcw size={12} />
                <span>Reset</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowMobilePreview((v) => !v)}
              aria-expanded={showMobilePreview}
              className="min-h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
            >
              <span>{showMobilePreview ? 'Hide' : 'Preview'}</span>
              {showMobilePreview ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>
        </div>
        {showMobilePreview && livePreviewCard(true)}
      </div>

      {/* ========================================================================
          LEFT COLUMN: INDEPENDENTLY SCROLLABLE DECORATION CONTROLS & GALLERY
          (Consistent left-controls / right-static-preview layout matching Setup)
         ======================================================================== */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6 sm:py-5 space-y-6">
        {/* Section 1: Display Behavior & Particle Intensity */}
        <section className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                Display Settings
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                {isDefault
                  ? 'Select a festival or event theme below to style the storefront headers, hanging bar, drawers, and login.'
                  : willShowNow
                  ? `${selectedTheme.name} will be visible across all storefront pages once saved.`
                  : `${selectedTheme.name} is ready and will activate automatically when your sale goes live.`}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Activation Mode */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 block">
                Activation Mode
              </label>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                {([
                  { id: 'with_sale', label: 'During sale' },
                  { id: 'always', label: 'Always on' },
                ] as Array<{ id: PageDecorActivationMode; label: string }>).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => update({ activationMode: opt.id })}
                    className={`min-h-9 px-2.5 rounded-lg text-[13px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      value.activationMode === opt.id
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 font-semibold shadow-2xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {value.activationMode === 'with_sale'
                  ? 'Activates automatically while a sale or discount is live.'
                  : 'Stays active even when no discount is running.'}
              </p>
            </div>

            {/* Moving Particles */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 block">
                Moving Header Particles
              </label>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                {([
                  { id: 'off', label: 'Off' },
                  { id: 'subtle', label: 'Subtle' },
                  { id: 'festive', label: 'Festive' },
                ] as Array<{ id: PageDecorEffectLevel; label: string }>).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => update({ effectLevel: opt.id })}
                    className={`min-h-9 px-2 rounded-lg text-[13px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      value.effectLevel === opt.id
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 font-semibold shadow-2xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Controls animated particles inside headers and page backdrops.
              </p>
            </div>
          </div>

          {/* Custom New Year Year Input (shown only for New Year themes) */}
          {showCustomYearBar && (
            <div className="rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/20 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="decor-custom-year"
                  className="text-[13px] font-semibold text-amber-950 dark:text-amber-200 inline-flex items-center gap-1.5"
                >
                  <Calendar size={14} className="text-amber-600 dark:text-amber-400" />
                  Custom New Year
                </label>
                <span className="text-xs text-amber-700 dark:text-amber-300">
                  Shown on hanging bar
                </span>
              </div>
              <input
                id="decor-custom-year"
                type="text"
                value={value.customYear || ''}
                maxLength={12}
                placeholder={`e.g. ${selectedTheme.defaultYearHint || '2083'}`}
                onChange={(e) =>
                  update({
                    customYear: e.target.value.replace(/[^\dA-Za-z\s/-]/g, '').slice(0, 12),
                  })
                }
                className="w-full min-h-10 px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-50 text-sm font-semibold font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>
          )}

          {/* Custom Hanging Bar Name */}
          {!isDefault && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <label
                    htmlFor="decor-custom-title"
                    className="text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                  >
                    Custom Hanging Bar Name (Optional)
                  </label>
                  <span
                    className={`text-[11px] font-medium ${
                      hasCustomTitleOverride
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    · {hasCustomTitleOverride ? 'Custom override' : 'Theme default'}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {hasCustomTitleOverride && (
                    <button
                      type="button"
                      onClick={() => update({ customTitle: '' })}
                      className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw size={11} />
                      Reset to theme default
                    </button>
                  )}
                  <span className="text-xs font-mono tabular-nums text-zinc-400">
                    {(value.customTitle || '').length}/40
                  </span>
                </div>
              </div>
              <input
                id="decor-custom-title"
                type="text"
                value={value.customTitle || ''}
                maxLength={40}
                placeholder={`Default: ${defaultBarTitle}`}
                onChange={(e) => update({ customTitle: e.target.value.slice(0, 40) })}
                className="w-full min-h-10 px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-50 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
              />
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Leave blank to automatically display{' '}
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">{defaultBarTitle}</span>.
                Switching themes automatically resets any custom name.
              </p>
            </div>
          )}
        </section>

        <hr className="border-zinc-200 dark:border-zinc-800" />

        {/* Section 2: Theme Presets Gallery with Clean Filter Tabs */}
        <section className="space-y-4 pb-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                Theme Presets
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                {FESTIVAL_DECOR_THEMES.length} festivals · {OFFER_DECOR_THEMES.length} shopping events
              </p>
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 self-start sm:self-auto">
              {([
                { id: 'all', label: 'All' },
                { id: 'festivals', label: 'Festivals' },
                { id: 'offers', label: 'Offers' },
              ] as Array<{ id: ThemeFilter; label: string }>).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setThemeFilter(tab.id)}
                  className={`min-h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    themeFilter === tab.id
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 font-semibold shadow-2xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {themeFilter === 'all' && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">Standard</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <ThemePresetCard
                  theme={PAGE_DECOR_THEMES[0]}
                  selected={value.themeId === 'default'}
                  onSelect={() => update({ themeId: 'default', customYear: '', customTitle: '' })}
                />
              </div>
            </div>
          )}

          {(themeFilter === 'all' || themeFilter === 'festivals') && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 tabular-nums">
                Nepali Festivals ({FESTIVAL_DECOR_THEMES.length})
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {FESTIVAL_DECOR_THEMES.map((theme) => (
                  <ThemePresetCard
                    key={theme.id}
                    theme={theme}
                    selected={value.themeId === theme.id}
                    onSelect={() => selectTheme(theme)}
                  />
                ))}
              </div>
            </div>
          )}

          {(themeFilter === 'all' || themeFilter === 'offers') && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 tabular-nums">
                Shopping &amp; Offer Events ({OFFER_DECOR_THEMES.length})
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {OFFER_DECOR_THEMES.map((theme) => (
                  <ThemePresetCard
                    key={theme.id}
                    theme={theme}
                    selected={value.themeId === theme.id}
                    onSelect={() => selectTheme(theme)}
                  />
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* ========================================================================
          RIGHT COLUMN: 100% STATIC LIVE PREVIEW PANE (DESKTOP — 0px SHIFT)
         ======================================================================== */}
      <aside
        data-testid="decorate-static-preview"
        className="hidden lg:flex lg:flex-col lg:w-[376px] xl:w-[404px] shrink-0 border-l border-zinc-200 dark:border-zinc-800 bg-zinc-50/75 dark:bg-zinc-900/40 p-5 gap-3.5 overflow-y-auto overscroll-contain"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50 flex items-center gap-1.5">
              <Eye size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              Live Preview
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
              {isDefault
                ? 'Standard storefront look'
                : `${selectedTheme.name} · ${previewDark ? 'Night contrast' : 'Light & dark balanced'}`}
            </p>
          </div>
          {!isDefault && (
            <button
              type="button"
              onClick={() => onChange({ ...DEFAULT_PAGE_DECOR })}
              className="min-h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0 whitespace-nowrap"
            >
              <RotateCcw size={12} />
              Reset
            </button>
          )}
        </div>

        {livePreviewCard(false)}

        <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
          {particleSummary}
        </p>
      </aside>
    </div>
  );
};
