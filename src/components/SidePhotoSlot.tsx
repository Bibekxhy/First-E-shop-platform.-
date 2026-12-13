import React, { useState } from 'react';
import { Upload, Trash2, Loader2 } from 'lucide-react';
import { CompressingReader } from '../utils/image';

/** One photo box ("Front" or "Back") used by Single Upload and Group Upload. */
export const SidePhotoSlot: React.FC<{
  side: 'Front' | 'Back';
  value: string;
  onChange: (dataUrl: string) => void;
  testId?: string;
  required?: boolean;
}> = ({ side, value, onChange, testId, required = true }) => {
  const [optimizing, setOptimizing] = useState(false);

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setOptimizing(true);
    const reader = new CompressingReader();
    reader.onloadend = () => {
      setOptimizing(false);
      if (reader.result) onChange(reader.result as string);
    };
    reader.readAsDataURL(file);
  };
  return (
    <div className="flex-1 min-w-0" data-testid={testId}>
      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">{side}{required ? ' *' : ' (optional)'}</div>
      <label className="relative block aspect-[4/5] rounded-xl overflow-hidden border-2 border-dashed border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 cursor-pointer hover:border-indigo-500 transition-colors">
        {value ? (
          <img loading="lazy" decoding="async" src={value} alt={`${side} photo`} className="w-full h-full object-cover" />
        ) : (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-slate-500 dark:text-slate-400 text-xs font-semibold">
            <Upload className="w-5 h-5" />
            Choose {side.toLowerCase()}
          </span>
        )}
        {optimizing && (
          <span className="absolute inset-0 bg-black/50 backdrop-blur-[1px] flex flex-col items-center justify-center gap-1 text-white text-[11px] font-bold">
            <Loader2 className="w-5 h-5 animate-spin" />
            Optimizing…
          </span>
        )}
        <input type="file" accept="image/*" onChange={pick} className="hidden" data-testid={testId ? `${testId}-input` : undefined} />
      </label>
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={`Remove ${side.toLowerCase()} photo`}
          className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-red-600 cursor-pointer"
        >
          <Trash2 className="w-3 h-3" /> Remove
        </button>
      )}
    </div>
  );
};
