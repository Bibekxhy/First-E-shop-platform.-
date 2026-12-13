import React, { useMemo, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Ruler, Check } from 'lucide-react';
import {
  parseSizeChart,
  detectChartUnits,
  convertSizeChartUnits,
  ChartLengthUnit,
  SizeAudience,
  ChartGarmentType
} from '../utils/sizeChart';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';

export interface SizeChartModalProps {
  title?: string;
  chart: string;
  highlight?: string;
  audience?: SizeAudience;
  audienceLabel?: string;
  garmentType?: ChartGarmentType;
  garmentLabel?: string;
  isAuto?: boolean;
  availableSizes?: string[];
  onSelectSize?: (size: string) => void;
  onClose: () => void;
}

const FitIllustration: React.FC<{ garmentType?: ChartGarmentType }> = ({ garmentType }) => {
  if (garmentType === 'footwear') {
    return (
      <svg viewBox="0 0 36 36" fill="none" className="w-8 h-8 text-slate-700 dark:text-slate-300 shrink-0" aria-hidden="true">
        <path
          d="M7 22c0-2.5 2-4.5 5-4.5 2.4 0 4.5-2.5 6.5-6.5l3 1.5c1.5 2.5 4.5 4 7.5 4.5 1.8.3 3 1.7 3 3.5V24H7v-2Z"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M7 28h25M7 26v4M32 26v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (garmentType === 'pants' || garmentType === 'shorts' || garmentType === 'leggings') {
    return (
      <svg viewBox="0 0 36 36" fill="none" className="w-8 h-8 text-slate-700 dark:text-slate-300 shrink-0" aria-hidden="true">
        <path
          d="M10 6h16l2 23h-6.5L18 15.5 14.5 29H8L10 6Z"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M10.5 9.5h15" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2 2" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 36 36" fill="none" className="w-8 h-8 text-slate-700 dark:text-slate-300 shrink-0" aria-hidden="true">
      <path
        d="M12 6c1.5 2 4.5 2 6 2s4.5 0 6-2l6 3.5-2.5 6.5-3.5-1.5V30H12V14.5L8.5 16 6 9.5 12 6Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M12 16.5h12" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2 2" />
    </svg>
  );
};

const getFitGuideNote = (audience?: SizeAudience, garmentType?: ChartGarmentType): { howTo: string; tip: string } => {
  if (garmentType === 'footwear') {
    return {
      howTo: 'Stand barefoot on paper, mark heel to longest toe, and measure the length.',
      tip: audience === 'kids'
        ? 'Kids grow quickly — allow ~0.5 to 1 cm of toe room when picking shoe size.'
        : 'Add 0.5 cm for comfort socks. Between two sizes? Pick the larger EU size.'
    };
  }
  if (garmentType === 'pants' || garmentType === 'shorts' || garmentType === 'leggings') {
    return {
      howTo: 'Waist is measured around the natural waistline; length runs from waistband to hem.',
      tip: audience === 'kids'
        ? 'If your child is tall for their age, match length first or go up one age bracket.'
        : 'Between two waist sizes? Choose the next size up for a relaxed fit.'
    };
  }
  if (audience === 'baby') {
    return {
      howTo: 'Match baby height and weight first — age brackets are only an average guide.',
      tip: 'If baby is near the upper weight or height limit, size up for comfortable layering.'
    };
  }
  if (audience === 'kids') {
    return {
      howTo: 'Chest is measured around the fullest part; length runs from shoulder seam to hem.',
      tip: 'Kids grow fast — if your child is between sizes or above average height, pick one size up.'
    };
  }
  if (audience === 'women') {
    return {
      howTo: 'Bust is measured around the fullest part; length is from top shoulder to bottom hem.',
      tip: 'Women’s sizing differs from men’s — check Bust & Waist rather than letter label alone.'
    };
  }
  return {
    howTo: 'Chest is measured flat across 1 in below armhole (doubled); length is shoulder to hem.',
    tip: 'Measurements are approximate (+/- 0.5 in). Between sizes? Choose the larger size.'
  };
};

/**
 * Clean Size & Fit Guide modal for shoppers.
 * Features live in/cm conversion, audience & garment context, interactive size selection, and measurement tips.
 */
export const SizeChartModal: React.FC<SizeChartModalProps> = ({
  title,
  chart,
  highlight,
  audience,
  audienceLabel,
  garmentType,
  garmentLabel,
  isAuto,
  availableSizes,
  onSelectSize,
  onClose
}) => {
  const parsedBase = useMemo(() => parseSizeChart(chart), [chart]);
  const unitInfo = useMemo(
    () => (parsedBase ? detectChartUnits(parsedBase.header) : { hasIn: false, hasCm: false, defaultUnit: null }),
    [parsedBase]
  );
  const canToggleUnits = unitInfo.hasIn !== unitInfo.hasCm;
  const [unit, setUnit] = useState<ChartLengthUnit>(unitInfo.defaultUnit || 'in');

  useEffect(() => {
    setUnit(unitInfo.defaultUnit || 'in');
  }, [chart, unitInfo.defaultUnit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sheet = useSheetSwipeGesture({ onClose, isOpen: Boolean(parsedBase) });

  useDialogA11y({
    isOpen: Boolean(parsedBase),
    containerRef: sheet.sheetRef
  });

  if (!parsedBase) return null;

  const displayTable = canToggleUnits ? convertSizeChartUnits(parsedBase, unit) : parsedBase;
  const fitNotes = getFitGuideNote(audience, garmentType);
  const availSet = new Set((availableSizes || []).map((s) => s.toLowerCase()));
  const metaParts = [
    title,
    audienceLabel && garmentLabel
      ? garmentLabel.toLowerCase().includes(audienceLabel.toLowerCase().replace(/'s?$/, ''))
        ? garmentLabel
        : `${audienceLabel} ${garmentLabel}`
      : garmentLabel || audienceLabel,
    isAuto ? 'Smart Fit Guide' : 'Custom Chart'
  ].filter(Boolean);

  return createPortal(
    <div
      className={`fixed inset-0 z-[90] bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150 ${sheet.backdropFullScreenClass}`}
      onClick={onClose}
    >
      <div
        ref={sheet.sheetRef}
        style={sheet.sheetStyle}
        role="dialog"
        aria-modal="true"
        aria-label="Size and fit guide"
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-lg max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden ${sheet.dialogFullScreenClass}`}
      >
        <SheetGrabHandle
          isFullScreen={sheet.isFullScreen}
          onToggleFullScreen={sheet.toggleFullScreen}
          gestureHint={sheet.gestureHint}
        />
        {/* Header */}
        <div
          data-sheet-drag-zone="true"
          className="px-5 pt-1 pb-3.5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 shrink-0"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Ruler size={18} className="text-slate-800 dark:text-slate-200 shrink-0" aria-hidden="true" />
              <h3 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                Size &amp; Fit Guide
              </h3>
            </div>
            {metaParts.length > 0 && (
              <div className="mt-1 flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                {metaParts.map((part, idx) => (
                  <React.Fragment key={idx}>
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    <span className={idx === 0 ? 'font-medium text-slate-700 dark:text-slate-300 truncate max-w-[220px]' : ''}>
                      {part}
                    </span>
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 -mr-1 -mt-1 shrink-0">
            <SheetFullScreenButton isFullScreen={sheet.isFullScreen} onToggle={sheet.toggleFullScreen} />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close size guide"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Unit Switcher & Highlight Bar */}
        {(canToggleUnits || highlight) && (
          <div className="px-5 py-2.5 bg-slate-50/80 dark:bg-slate-950/40 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
            <div className="text-xs text-slate-600 dark:text-slate-300 min-w-0 truncate">
              {highlight ? (
                <span>
                  Selected size:{' '}
                  <strong className="font-bold text-indigo-600 dark:text-indigo-400">{highlight}</strong>
                </span>
              ) : (
                <span>Standard garment measurements</span>
              )}
            </div>

            {canToggleUnits && (
              <div
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 shrink-0"
                role="group"
                aria-label="Measurement unit"
              >
                <button
                  type="button"
                  onClick={() => setUnit('in')}
                  aria-pressed={unit === 'in'}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    unit === 'in'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Inches (in)
                </button>
                <button
                  type="button"
                  onClick={() => setUnit('cm')}
                  aria-pressed={unit === 'cm'}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    unit === 'cm'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  CM (cm)
                </button>
              </div>
            )}
          </div>
        )}

        {/* Scrollable Measurement Table & Fit Guide */}
        <div className="p-5 overflow-y-auto space-y-4">
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-xs sm:text-sm text-center border-collapse tabular-nums">
              <thead>
                <tr className="bg-slate-900 dark:bg-slate-800 text-white">
                  {displayTable.header.map((h, i) => (
                    <th
                      key={i}
                      scope="col"
                      className={`px-3 py-2.5 font-semibold tracking-tight whitespace-nowrap ${
                        i === 0 ? 'text-left pl-4' : 'text-center'
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                {displayTable.rows.map((r, ri) => {
                  const rowSize = r[0] || '';
                  const isHighlighted = Boolean(highlight && rowSize.toLowerCase() === highlight.toLowerCase());
                  const canClickRow = Boolean(onSelectSize && (!availableSizes || availSet.has(rowSize.toLowerCase())));

                  return (
                    <tr
                      key={ri}
                      onClick={() => {
                        if (canClickRow && onSelectSize) {
                          const exactMatch = (availableSizes || []).find(
                            (s) => s.toLowerCase() === rowSize.toLowerCase()
                          );
                          onSelectSize(exactMatch || rowSize);
                        }
                      }}
                      className={`transition-colors ${
                        isHighlighted
                          ? 'bg-indigo-50/90 dark:bg-indigo-950/50 text-indigo-950 dark:text-indigo-100 font-semibold'
                          : ri % 2 === 1
                          ? 'bg-slate-50/70 dark:bg-slate-800/35'
                          : 'bg-white dark:bg-slate-900'
                      } ${canClickRow ? 'cursor-pointer hover:bg-indigo-50/60 dark:hover:bg-indigo-950/30' : ''}`}
                    >
                      {r.map((c, ci) => (
                        <td
                          key={ci}
                          className={`px-3 py-2.5 whitespace-nowrap ${
                            ci === 0
                              ? 'text-left pl-4 font-bold text-slate-900 dark:text-white'
                              : 'text-slate-700 dark:text-slate-300 font-medium'
                          }`}
                        >
                          {ci === 0 ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span>{c || '-'}</span>
                              {isHighlighted && (
                                <Check size={13} className="text-indigo-600 dark:text-indigo-400 shrink-0" aria-label="Selected" />
                              )}
                            </span>
                          ) : (
                            c || '-'
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {onSelectSize && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Tap any available row above to select that size for your order.
            </p>
          )}

          {/* How to Measure Footer */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 flex items-start gap-3">
            <FitIllustration garmentType={garmentType} />
            <div className="space-y-1 text-xs leading-relaxed">
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                How to measure
              </p>
              <p className="text-slate-600 dark:text-slate-400">
                {fitNotes.howTo}
              </p>
              <p className="text-slate-500 dark:text-slate-400 text-[11px]">
                {fitNotes.tip}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
