import React from 'react';
import { useStore } from '../context/StoreContext';
import { CategoryArt } from './CategoryArt';
import { useCenteredCategoryNav } from '../hooks/useCenteredCategoryNav';
import type { ApparelCategory } from '../types/store';

interface Props {
  category: string;
  subcategory: string;
  onChange: (category: ApparelCategory, subcategory: string) => void;
  hideCategory?: boolean;
}

/**
 * Owner-side picker: the 7 sticker categories + the subcategories of the chosen one.
 * Used when adding / editing products so the owner files each product in the same
 * categories the customers browse.
 */
export const CategoryFields: React.FC<Props> = ({ category, subcategory, onChange, hideCategory = false }) => {
  // the same category list the owner manages and the customers browse
  const { allCategories } = useStore();
  // New Arrivals fills itself with the latest products, so products are never filed into it by hand
  // (it stays selectable only for an older product that is already filed there)
  const list = allCategories.filter((c) => !c.deleted && (c.id !== 'new_arrivals' || category === 'new_arrivals') && (c.id !== 'combo' || category === 'combo'));
  const { containerRef: categoryNavRef } = useCenteredCategoryNav<HTMLDivElement>({
    activeKey: hideCategory ? null : category || null,
    itemsSignature: list.map((c) => `${c.id}:${c.name}`).join('|')
  });
  // Combo has its own Upload button (pieces and prices), so it is not offered here; it stays only for a product already filed as a combo
  const active = allCategories.find((c) => c.id === category);
  const subs = (active?.subs || []).map((x) => x.name);
  // keep a product's current subcategory selectable even if the owner has since removed it from the list
  if (subcategory && !subs.some((x) => x.toLowerCase() === subcategory.toLowerCase())) subs.push(subcategory);

  return (
    <div className={hideCategory ? '' : 'space-y-2.5'}>
      {!hideCategory && (
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5">
            Category
          </label>
          <div ref={categoryNavRef} className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden touch-pan-x touch-pan-y overscroll-x-contain select-none" role="radiogroup" aria-label="Category">
            {list.map((c) => {
              const on = c.id === category;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-cat-active={on ? 'true' : undefined}
                  onClick={() => onChange(c.id, '')}
                  className={`shrink-0 w-[68px] rounded-xl border p-1 flex flex-col items-center cursor-pointer transition-all ${
                    on
                      ? 'border-[#1d6eed] ring-2 ring-[#1d6eed] bg-blue-50 dark:bg-slate-800'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-300'
                  }`}
                >
                  <div className="w-11 h-14 flex items-center justify-center"><CategoryArt category={c} alt="" imgProps={{ width: 190, height: 240, decoding: 'async' }} className="w-11 h-14 object-contain" /></div>
                  <span className={`text-[11px] font-bold leading-tight mt-0.5 text-center ${on ? 'text-[#1d6eed] dark:text-blue-400' : 'text-slate-700 dark:text-slate-300'}`}>
                    {c.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div>
        <label className={hideCategory
          ? 'block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1'
          : 'block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5'
        }>
          Subcategory
        </label>
        <select
          value={subcategory}
          onChange={(e) => onChange(category as ApparelCategory, e.target.value)}
          className={hideCategory
            ? 'w-full px-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900 dark:text-white'
            : 'w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-900 dark:text-white font-medium'
          }
        >
          <option value="">Choose subcategory…</option>
          {subs.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>
    </div>
  );
};
