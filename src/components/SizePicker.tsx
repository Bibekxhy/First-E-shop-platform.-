import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Check } from 'lucide-react';
import { SizeProfile, cleanCustomSize } from '../data/sizes';

interface Props {
  profile: SizeProfile;
  selected: string[];
  onChange: (sizes: string[]) => void;
  /** false when editing an existing product: its saved sizes are never replaced by defaults */
  autoDefaults?: boolean;
}

/**
 * Size chooser for the owner's upload forms.
 * - Shows only the sizes that fit the chosen subcategory (shoe sizes, waist inches, kids' ages…).
 * - Shows nothing to pick for things that have no sizes (scarves, wallets, watches, jewellery…).
 * - "+ Add size" lets the owner type a size that is not in the list.
 */
export const SizePicker: React.FC<Props> = ({ profile, selected, onChange, autoDefaults = true }) => {
  const [custom, setCustom] = useState('');
  const [open, setOpen] = useState(false);

  // new kind of item (e.g. Shirts → Boots) → start from that kind's usual sizes
  useEffect(() => {
    if (!autoDefaults) return;
    onChange(profile.needed ? [...profile.defaults] : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.kind]);

  // sizes the owner added by hand stay visible next to the standard ones
  const options = useMemo(() => {
    const extra = selected.filter((s) => !profile.options.some((o) => o.toLowerCase() === s.toLowerCase()));
    return [...profile.options, ...extra];
  }, [profile, selected]);

  if (!profile.needed) {
    return (
      <div className="px-3 py-2.5 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg">
        This item has no sizes.
      </div>
    );
  }

  const toggle = (s: string) => onChange(selected.includes(s) ? selected.filter((x) => x !== s) : [...selected, s]);
  const allOn = options.length > 0 && options.every((o) => selected.includes(o));

  const addCustom = () => {
    const v = cleanCustomSize(custom, options);
    if (v === null) {
      // already there → just select it; empty → nothing
      const hit = options.find((o) => o.toLowerCase() === custom.trim().toLowerCase());
      if (hit && !selected.includes(hit)) onChange([...selected, hit]);
      setCustom('');
      return;
    }
    onChange([...selected, v]);
    setCustom('');
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{profile.label}</span>
        <button
          type="button"
          onClick={() => onChange(allOn ? [] : options)}
          className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
        >
          {allOn ? 'Clear all' : 'Select all'}
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {options.map((s) => {
          const on = selected.includes(s);
          return (
            <button
              key={s}
              type="button"
              onClick={() => toggle(s)}
              aria-pressed={on}
              className={`min-w-[2.75rem] px-3 py-1.5 text-xs font-bold rounded-lg border transition-all flex items-center justify-center gap-1 cursor-pointer ${
                on
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-slate-400'
              }`}
            >
              {s}
              {on && <Check className="w-3 h-3" />}
            </button>
          );
        })}
        {!open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="px-3 py-1.5 text-xs font-bold rounded-lg border border-dashed border-indigo-400 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Add size</span>
          </button>
        )}
      </div>

      {open && (
        <div className="flex gap-2">
          <input
            type="text"
            value={custom}
            maxLength={12}
            autoFocus
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustom();
              }
            }}
            placeholder="e.g. 4XL or 44.5"
            className="flex-1 min-w-0 px-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-900 dark:text-white"
          />
          <button
            type="button"
            onClick={addCustom}
            disabled={!custom.trim()}
            className="px-3 py-1.5 text-xs font-bold rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-500 disabled:cursor-not-allowed text-white cursor-pointer"
          >
            Add
          </button>
          <button
            type="button"
            onClick={() => { setOpen(false); setCustom(''); }}
            className="px-2 text-xs font-semibold text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
};
