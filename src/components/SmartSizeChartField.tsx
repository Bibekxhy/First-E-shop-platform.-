import React, { useContext, useMemo, useState } from 'react';
import { Ruler, Sparkles, RotateCcw, ChevronDown, ChevronUp, Pencil, Loader2 } from 'lucide-react';
import {
  generateSmartSizeChart,
  parseSizeChart,
  SIZE_CHART_PRESETS,
  MAX_CHART_TEXT,
  SmartSizeChartInput,
  SizeChartPreset
} from '../utils/sizeChart';
import { StoreContext } from '../context/StoreContext';
import type { GeminiSizeChartInference } from '../services/sizeChartAiService';
import { SizeChartModal } from './SizeChartModal';

interface SmartSizeChartFieldProps {
  /** Current saved/override chart text; empty string means Smart Auto is active without custom override */
  value: string;
  onChange: (nextValue: string) => void;
  context: SmartSizeChartInput;
  /** Preview modal title (e.g., product name) */
  productTitle?: string;
}

const PRESET_GROUPS: Array<SizeChartPreset['group']> = ['Men', 'Women', 'Kids & Baby', 'Footwear & Acc'];

/**
 * Reusable Smart Size Chart block for Add & Edit Product modals.
 * Automatically picks the right chart from category, subcategory, department, and sizes,
 * while letting the owner preview, customize, pick department presets, or reset to Smart Auto.
 */
export const SmartSizeChartField: React.FC<SmartSizeChartFieldProps> = ({
  value,
  onChange,
  context,
  productTitle
}) => {
  const storeCtx = useContext(StoreContext);

  const smart = useMemo(() => generateSmartSizeChart(context), [
    context.category,
    context.categoryName,
    context.subcategory,
    context.gender,
    context.name,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    JSON.stringify(context.availableSizes || [])
  ]);

  const trimmedValue = value.trim();
  const isCustom = Boolean(trimmedValue && trimmedValue !== smart.chart.trim());
  const effectiveChart = trimmedValue || smart.chart;
  const parsed = useMemo(() => parseSizeChart(effectiveChart), [effectiveChart]);

  const [editing, setEditing] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<GeminiSizeChartInference | null>(null);
  const [presetGroup, setPresetGroup] = useState<SizeChartPreset['group']>(() => {
    if (smart.garmentType === 'footwear' || smart.garmentType === 'belt' || smart.garmentType === 'headwear' || smart.garmentType === 'socks') {
      return 'Footwear & Acc';
    }
    if (smart.audience === 'kids' || smart.audience === 'baby') return 'Kids & Baby';
    if (smart.audience === 'women') return 'Women';
    return 'Men';
  });

  const handleInferWithAI = async () => {
    if (!storeCtx?.inferProductSizeChart || aiBusy) return;
    setAiBusy(true);
    try {
      const inference = await storeCtx.inferProductSizeChart(context);
      setAiResult(inference);
      if (inference.chart) {
        onChange(inference.chart);
      }
      if (inference.chartCategory === 'footwear' || inference.chartCategory === 'accessories') {
        setPresetGroup('Footwear & Acc');
      } else if (inference.audience === 'kids' || inference.audience === 'baby') {
        setPresetGroup('Kids & Baby');
      } else if (inference.audience === 'women') {
        setPresetGroup('Women');
      } else {
        setPresetGroup('Men');
      }
    } catch {
      // ignore cleanly; Smart Auto fallback stays intact
    } finally {
      setAiBusy(false);
    }
  };

  // Hide completely for size-less items unless there is an explicit custom chart
  if (!smart.chart && !trimmedValue && !aiResult?.chart) {
    return null;
  }

  const presetsInGroup = SIZE_CHART_PRESETS.filter((p) => p.group === presetGroup);
  const previewRows = parsed ? parsed.rows.slice(0, 4) : [];
  const hiddenRowCount = parsed ? Math.max(0, parsed.rows.length - previewRows.length) : 0;

  const activeLabel = isCustom
    ? aiResult && aiResult.chart.trim() === trimmedValue
      ? `${aiResult.source === 'gemini' ? 'Gemini AI' : 'Smart Auto'} · ${aiResult.garmentLabel}`
      : 'Custom'
    : `Smart Auto · ${aiResult && aiResult.chart.trim() === effectiveChart.trim() ? aiResult.garmentLabel : smart.garmentLabel}`;

  return (
    <div
      data-testid="smart-size-chart-field"
      className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2.5"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Ruler size={14} className="text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
              Size Chart
            </span>
            <span className="text-[11px] text-slate-400" aria-hidden="true">·</span>
            <span className={`text-[11px] font-semibold truncate ${isCustom && !(aiResult && aiResult.chart.trim() === trimmedValue) ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'}`}>
              {activeLabel}
            </span>
          </div>
          {aiResult?.reason && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {aiResult.reason}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {storeCtx?.inferProductSizeChart && (context.name?.trim() || context.subcategory?.trim()) && (
            <button
              type="button"
              onClick={handleInferWithAI}
              disabled={aiBusy}
              title="Analyze product name & subcategory with Gemini AI"
              className="px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200/80 dark:border-emerald-800 rounded-md inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {aiBusy ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
              <span>{aiBusy ? 'Matching…' : 'AI Match'}</span>
            </button>
          )}
          {parsed && (
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              Preview
            </button>
          )}
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="px-2.5 py-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200/80 dark:border-indigo-800 rounded-md inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Pencil size={11} />
            <span>{editing ? 'Hide Editor' : 'Customize'}</span>
            {editing ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>
      </div>

      {/* Compact Live Mini-Preview Table (always shows what customers see) */}
      {parsed && !editing && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
          <table className="w-full text-[11px] text-center border-collapse tabular-nums">
            <thead>
              <tr className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700">
                {parsed.header.map((h, i) => (
                  <th
                    key={i}
                    className={`px-2 py-1.5 font-bold whitespace-nowrap ${i === 0 ? 'text-left pl-2.5' : ''}`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {previewRows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, ci) => (
                    <td
                      key={ci}
                      className={`px-2 py-1 whitespace-nowrap ${
                        ci === 0 ? 'text-left pl-2.5 font-bold text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {c || '-'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {hiddenRowCount > 0 && (
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="w-full py-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 border-t border-slate-100 dark:border-slate-800 cursor-pointer"
            >
              +{hiddenRowCount} more {hiddenRowCount === 1 ? 'size' : 'sizes'} · View full guide
            </button>
          )}
        </div>
      )}

      {/* Expandable Customizer */}
      {editing && (
        <div className="space-y-2.5 pt-1 border-t border-slate-200/80 dark:border-slate-700/80">
          {/* Department Preset Switcher */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/80 dark:bg-slate-800">
                {PRESET_GROUPS.map((grp) => (
                  <button
                    key={grp}
                    type="button"
                    onClick={() => setPresetGroup(grp)}
                    className={`px-2 py-1 text-[11px] font-bold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      presetGroup === grp
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {grp}
                  </button>
                ))}
              </div>

              {isCustom && smart.chart && (
                <button
                  type="button"
                  onClick={() => onChange(smart.chart)}
                  className="px-2 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-md inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw size={11} />
                  <span>Reset to Smart Auto</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {presetsInGroup.map((pr) => {
                const active = effectiveChart.trim() === pr.text.trim();
                return (
                  <button
                    key={pr.label}
                    type="button"
                    onClick={() => onChange(pr.text)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                    }`}
                  >
                    {pr.label}
                  </button>
                );
              })}
              {trimmedValue && (
                <button
                  type="button"
                  onClick={() => onChange('')}
                  className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Use Auto Default
                </button>
              )}
            </div>
          </div>

          <textarea
            rows={5}
            maxLength={MAX_CHART_TEXT}
            placeholder={'Size | Chest (in) | Length (in)\nM | 40 | 28'}
            value={value || smart.chart}
            onChange={(e) => onChange(e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />

          {(value || smart.chart).trim() && !parseSizeChart(value || smart.chart) ? (
            <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
              Needs a heading line and at least one size row separated by |.
            </p>
          ) : (
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Sparkles size={11} className="text-emerald-600 dark:text-emerald-400" />
                Separate columns with <code className="font-mono font-bold">|</code> (first line is header)
              </span>
              {parsed && <span>{parsed.rows.length} sizes ready</span>}
            </div>
          )}
        </div>
      )}

      {previewOpen && parsed && (
        <SizeChartModal
          title={productTitle || context.name || 'Size Guide Preview'}
          chart={effectiveChart}
          audience={smart.audience}
          audienceLabel={smart.audienceLabel}
          garmentType={smart.garmentType}
          garmentLabel={smart.garmentLabel}
          isAuto={!isCustom}
          availableSizes={context.availableSizes}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </div>
  );
};
