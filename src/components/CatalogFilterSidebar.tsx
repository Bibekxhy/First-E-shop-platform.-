import React from 'react';
import { SlidersHorizontal, X, RotateCcw, Check, Tag } from 'lucide-react';

export type AvailabilityFilter = 'all' | 'in_stock' | 'out_of_stock';

export interface PricePreset {
  id: string;
  label: string;
  min: string;
  max: string;
}

const PRICE_PRESETS: PricePreset[] = [
  { id: 'under_1000', label: 'Under Rs. 1,000', min: '', max: '1000' },
  { id: '1000_2500', label: 'Rs. 1,000 – 2,500', min: '1000', max: '2500' },
  { id: '2500_5000', label: 'Rs. 2,500 – 5,000', min: '2500', max: '5000' },
  { id: 'above_5000', label: 'Rs. 5,000+', min: '5000', max: '' },
];

export interface CatalogFilterSidebarProps {
  minPrice: string;
  maxPrice: string;
  onMinPriceChange: (val: string) => void;
  onMaxPriceChange: (val: string) => void;
  priceBounds: { min: number; max: number };
  availableSizes: string[];
  selectedSizes: string[];
  onToggleSize: (size: string) => void;
  onClearSizes: () => void;
  availability: AvailabilityFilter;
  onAvailabilityChange: (val: AvailabilityFilter) => void;
  availabilityCounts: { all: number; inStock: number; outOfStock: number };
  matchingCount: number;
  activeFilterCount: number;
  onSaleOnly?: boolean;
  onSaleCount?: number;
  onToggleOnSaleOnly?: () => void;
  onResetAll: () => void;
  onCloseMobile?: () => void;
  compact?: boolean;
}

const sanitizePriceInput = (raw: string): string => {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return '';
  return String(parseInt(digits, 10));
};

export const CatalogFilterSidebar: React.FC<CatalogFilterSidebarProps> = ({
  minPrice,
  maxPrice,
  onMinPriceChange,
  onMaxPriceChange,
  priceBounds,
  availableSizes,
  selectedSizes,
  onToggleSize,
  onClearSizes,
  availability,
  onAvailabilityChange,
  availabilityCounts,
  matchingCount,
  activeFilterCount,
  onSaleOnly = false,
  onSaleCount = 0,
  onToggleOnSaleOnly,
  onResetAll,
  onCloseMobile,
  compact = false,
}) => {
  const sliderMin = Math.max(0, Math.floor(priceBounds.min));
  const sliderMax = Math.max(sliderMin + 500, Math.ceil(priceBounds.max / 100) * 100);
  const currentMaxNum = maxPrice !== '' ? Math.min(sliderMax, Math.max(sliderMin, Number(maxPrice) || 0)) : sliderMax;

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Header */}
      <div className={`flex items-center justify-between gap-2 ${compact ? 'pb-2' : 'pb-3'} border-b border-slate-200/80 dark:border-slate-800 shrink-0`}>
        <div className="flex items-center gap-2 min-w-0">
          <span className={`${compact ? 'w-6 h-6' : 'w-7 h-7'} rounded-lg bg-blue-50 dark:bg-blue-950/60 text-[#1d6eed] dark:text-blue-400 flex items-center justify-center shrink-0`}>
            <SlidersHorizontal size={compact ? 13 : 15} />
          </span>
          <h3 className={`${compact ? 'text-xs' : 'text-sm'} font-black text-slate-900 dark:text-white tracking-tight`}>
            Filters
          </h3>
          {activeFilterCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[#1d6eed] text-white text-[11px] font-bold font-mono">
              {activeFilterCount}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={onResetAll}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer transition-colors"
              data-testid="filter-reset-all"
            >
              <RotateCcw size={11} />
              <span>Reset</span>
            </button>
          )}
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close filters"
              className="p-1 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Filter Sections */}
      <div className={`flex-1 min-h-0 overflow-y-auto ${compact ? 'py-2.5 space-y-3' : 'py-3.5 space-y-4'} pr-0.5`}>
        {/* 0. On Sale Filter (shown whenever discounted items exist) */}
        {onToggleOnSaleOnly && onSaleCount > 0 && (
          <section aria-labelledby="filter-heading-sale" className={compact ? 'space-y-1.5' : 'space-y-2'}>
            <h4
              id="filter-heading-sale"
              className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400"
            >
              Offers
            </h4>
            <button
              type="button"
              role="switch"
              aria-checked={onSaleOnly}
              data-testid="filter-on-sale-toggle"
              onClick={onToggleOnSaleOnly}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                onSaleOnly
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-500 text-rose-700 dark:text-rose-300 shadow-2xs'
                  : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-rose-300 dark:hover:border-rose-700'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Tag size={13} className={onSaleOnly ? 'text-rose-600 dark:text-rose-400 shrink-0' : 'text-slate-400 shrink-0'} />
                <span className="truncate">On Sale Only</span>
              </span>
              <span className={`text-[11px] font-mono tabular-nums ${onSaleOnly ? 'text-rose-700 dark:text-rose-300 font-bold' : 'text-slate-400 dark:text-slate-500'}`}>
                {onSaleCount}
              </span>
            </button>
          </section>
        )}

        {/* 1. Availability */}
        <section aria-labelledby="filter-heading-availability" className={`${onToggleOnSaleOnly && onSaleCount > 0 ? (compact ? 'pt-2.5 border-t border-slate-100 dark:border-slate-800 ' : 'pt-3 border-t border-slate-100 dark:border-slate-800 ') : ''}${compact ? 'space-y-1.5' : 'space-y-2'}`}>
          <h4
            id="filter-heading-availability"
            className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400"
          >
            Availability
          </h4>
          {compact ? (
            <div className="grid grid-cols-3 gap-1.5">
              {([
                { id: 'all' as const, label: 'All', count: availabilityCounts.all },
                { id: 'in_stock' as const, label: 'In Stock', count: availabilityCounts.inStock },
                { id: 'out_of_stock' as const, label: 'Out', count: availabilityCounts.outOfStock },
              ]).map((opt) => {
                const active = availability === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`filter-availability-${opt.id}`}
                    onClick={() => onAvailabilityChange(opt.id)}
                    className={`flex flex-col items-center justify-center px-1.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-950/40 border-[#1d6eed] text-[#1d6eed] dark:text-blue-300 shadow-2xs'
                        : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span className="truncate leading-tight">{opt.label}</span>
                    <span className="text-[9.5px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                      {opt.count}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-1.5">
              {([
                { id: 'all' as const, label: 'All Products', count: availabilityCounts.all },
                { id: 'in_stock' as const, label: 'In Stock Only', count: availabilityCounts.inStock },
                { id: 'out_of_stock' as const, label: 'Out of Stock', count: availabilityCounts.outOfStock },
              ]).map((opt) => {
                const active = availability === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`filter-availability-${opt.id}`}
                    onClick={() => onAvailabilityChange(opt.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-950/40 border-[#1d6eed] text-[#1d6eed] dark:text-blue-300 shadow-2xs'
                        : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          active
                            ? 'border-[#1d6eed] bg-[#1d6eed] text-white'
                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                        }`}
                      >
                        {active && <Check size={10} strokeWidth={3} />}
                      </span>
                      <span className="truncate">{opt.label}</span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                      {opt.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 2. Price Range */}
        <section aria-labelledby="filter-heading-price" className={`${compact ? 'space-y-2 pt-2.5' : 'space-y-2.5 pt-3'} border-t border-slate-100 dark:border-slate-800`}>
          <div className="flex items-center justify-between gap-2">
            <h4
              id="filter-heading-price"
              className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400"
            >
              Price Range (Rs.)
            </h4>
            {(minPrice !== '' || maxPrice !== '') && (
              <button
                type="button"
                onClick={() => {
                  onMinPriceChange('');
                  onMaxPriceChange('');
                }}
                className="text-[11px] font-bold text-[#1d6eed] hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {/* Min / Max Inputs */}
          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label htmlFor={compact ? 'filter-price-min-mobile' : 'filter-price-min'} className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-0.5">
                Min (Rs.)
              </label>
              <input
                id={compact ? 'filter-price-min-mobile' : 'filter-price-min'}
                type="text"
                inputMode="numeric"
                placeholder={String(sliderMin)}
                value={minPrice}
                onChange={(e) => onMinPriceChange(sanitizePriceInput(e.target.value))}
                data-testid="filter-min-price"
                className={`w-full px-2 ${compact ? 'py-1' : 'py-1.5'} rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1d6eed]`}
              />
            </div>
            <div>
              <label htmlFor={compact ? 'filter-price-max-mobile' : 'filter-price-max'} className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-0.5">
                Max (Rs.)
              </label>
              <input
                id={compact ? 'filter-price-max-mobile' : 'filter-price-max'}
                type="text"
                inputMode="numeric"
                placeholder={String(sliderMax)}
                value={maxPrice}
                onChange={(e) => onMaxPriceChange(sanitizePriceInput(e.target.value))}
                data-testid="filter-max-price"
                className={`w-full px-2 ${compact ? 'py-1' : 'py-1.5'} rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1d6eed]`}
              />
            </div>
          </div>

          {/* Quick Slider for Max Price */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
              <span>Rs. {sliderMin.toLocaleString()}</span>
              <span className="font-bold text-slate-600 dark:text-slate-300">
                Up to Rs. {currentMaxNum.toLocaleString()}
              </span>
            </div>
            <input
              type="range"
              aria-label="Maximum price slider"
              min={sliderMin}
              max={sliderMax}
              step={50}
              value={currentMaxNum}
              onChange={(e) => {
                const v = Number(e.target.value);
                onMaxPriceChange(v >= sliderMax ? '' : String(v));
              }}
              className="w-full accent-[#1d6eed] cursor-pointer h-1.5 rounded-lg bg-slate-200 dark:bg-slate-700"
            />
          </div>

          {/* Quick Price Presets */}
          <div className="grid grid-cols-2 gap-1.5">
            {PRICE_PRESETS.map((preset) => {
              const active = minPrice === preset.min && maxPrice === preset.max;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    if (active) {
                      onMinPriceChange('');
                      onMaxPriceChange('');
                    } else {
                      onMinPriceChange(preset.min);
                      onMaxPriceChange(preset.max);
                    }
                  }}
                  className={`px-2 ${compact ? 'py-1 text-[11px]' : 'py-1.5 text-[10.5px]'} rounded-lg font-bold border text-center transition-all cursor-pointer truncate ${
                    active
                      ? 'bg-[#1d6eed] text-white border-[#1d6eed] shadow-2xs'
                      : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* 3. Size */}
        <section aria-labelledby="filter-heading-size" className={`${compact ? 'space-y-1.5 pt-2.5' : 'space-y-2.5 pt-3'} border-t border-slate-100 dark:border-slate-800`}>
          <div className="flex items-center justify-between gap-2">
            <h4
              id="filter-heading-size"
              className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400"
            >
              Size {selectedSizes.length > 0 ? `(${selectedSizes.length})` : ''}
            </h4>
            {selectedSizes.length > 0 && (
              <button
                type="button"
                onClick={onClearSizes}
                className="text-[11px] font-bold text-[#1d6eed] hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {availableSizes.length === 0 ? (
            <p className="text-[11px] text-slate-400">No size options for current items.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {availableSizes.map((size) => {
                const active = selectedSizes.includes(size);
                return (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={active}
                    data-testid={`filter-size-${size}`}
                    onClick={() => onToggleSize(size)}
                    className={`${compact ? 'min-w-[30px] px-2 py-1 text-[10.5px]' : 'min-w-[36px] px-2.5 py-1.5 text-[11px]'} rounded-lg font-bold border transition-all cursor-pointer ${
                      active
                        ? 'bg-[#1d6eed] text-white border-[#1d6eed] shadow-xs'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                    }`}
                  >
                    {size}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Footer / Mobile Apply Button */}
      <div className={`${compact ? 'pt-2 flex items-center justify-between gap-2' : 'pt-3 space-y-2'} border-t border-slate-200/80 dark:border-slate-800 shrink-0`}>
        <p className={`${compact ? 'text-[11px] text-left' : 'text-[11px] text-center'} font-semibold text-slate-500 dark:text-slate-400`}>
          <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{matchingCount}</span>{' '}
          {matchingCount === 1 ? 'match' : 'matches'}
        </p>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className={`${compact ? 'py-1.5 px-3.5 text-[11px]' : 'w-full py-2.5 px-4 text-xs'} rounded-xl bg-[#1d6eed] hover:bg-[#1558c7] text-white font-extrabold shadow-xs cursor-pointer transition-colors shrink-0`}
          >
            Done
          </button>
        )}
      </div>
    </div>
  );
};
