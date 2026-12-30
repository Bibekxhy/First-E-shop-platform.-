import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../context/StoreContext';
import { X, Plus, Sparkles } from 'lucide-react';
import { CompressingReader } from '../utils/image';

interface AddTileModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AddTileModal: React.FC<AddTileModalProps> = ({ isOpen, onClose }) => {
  const { addCustomCategoryTile } = useStore();
  const [tileName, setTileName] = useState('');
  const [pngUrl, setPngUrl] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    const hadOverflow = document.body.classList.contains('overflow-hidden');
    document.body.classList.add('overflow-hidden');
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (!hadOverflow) document.body.classList.remove('overflow-hidden');
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handlePngUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.png')) {
      setError('Only image files ending with .png are allowed.');
      e.target.value = '';
      return;
    }

    setError('');
    const reader = new CompressingReader({ square: false }); // category tile picture, not a product
    reader.onload = (evt) => {
      if (evt.target?.result) {
        setPngUrl(evt.target.result as string);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tileName.trim()) {
      setError('Please enter a clothing title name (e.g. Jacket, Hoodie, Watch).');
      return;
    }

    if (!pngUrl) {
      setError('Please click + to attach a .png image file.');
      return;
    }

    addCustomCategoryTile({
      maleLabel: tileName.trim(),
      femaleLabel: tileName.trim(),
      maleIcon: pngUrl,
      femaleIcon: pngUrl
    });

    setTileName('');
    setPngUrl(null);
    setError('');
    onClose();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add New Category Title"
      onClick={onClose}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5 cursor-default"
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 rounded-md cursor-pointer transition-colors"
          aria-label="Close"
        >
          <X size={18} />
        </button>

        <div className="flex items-center gap-2 mb-3">
          <div className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <Plus size={18} strokeWidth={2.5} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Add New Category Title
            </h3>
            <p className="text-[11px] text-slate-500">
              Only visible to store owner. Adds a new category title.
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-3 p-2 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs rounded-lg">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Area 1: Title Name */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1">
              Title Name *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Jacket, Hoodie, Watch, Belts..."
              value={tileName}
              onChange={(e) => {
                setTileName(e.target.value);
                setError('');
              }}
              className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {/* Area 2: Add PNG Image (+ Icon Box) */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1.5">
              Attach PNG Image (.png only) *
            </label>

            <div className="flex items-center gap-3">
              {/* + Icon Box for PNG Image Upload */}
              <label
                htmlFor="tile-png-upload"
                className={`relative w-16 h-16 rounded-xl border-2 border-dashed flex flex-col items-center justify-center shrink-0 cursor-pointer transition-all ${
                  pngUrl
                    ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30'
                    : 'border-slate-300 dark:border-slate-700 hover:border-amber-500 bg-slate-50 dark:bg-slate-800'
                }`}
                title="Attach PNG image icon (.png only)"
              >
                {pngUrl ? (
                  <div className="relative w-full h-full flex items-center justify-center p-1">
                    <img loading="lazy" decoding="async" src={pngUrl} alt="PNG preview" className="max-w-full max-h-full object-contain" />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        setPngUrl(null);
                      }}
                      className="absolute -top-1.5 -right-1.5 bg-red-600 text-white rounded-full p-0.5 shadow-xs cursor-pointer"
                      title="Remove PNG"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <>
                    <Plus size={22} className="text-amber-600 dark:text-amber-400 stroke-[3]" />
                    <span className="text-[11px] font-bold text-slate-500 mt-0.5 uppercase">PNG</span>
                  </>
                )}
                <input
                  id="tile-png-upload"
                  type="file"
                  accept="image/png,.png"
                  onChange={handlePngUpload}
                  className="hidden"
                />
              </label>

              <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Click <span className="font-bold text-amber-600 dark:text-amber-400">+</span> to attach a PNG image file ending with <span className="font-mono font-bold text-slate-700 dark:text-slate-200">.png</span> for this title box.
              </div>
            </div>
          </div>

          {/* Title Box Preview */}
          <div className="p-2.5 bg-slate-100 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700/60 flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">
              Preview:
            </span>
            <div className="px-3 py-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold flex items-center gap-2 shadow-2xs">
              {pngUrl ? (
                <img loading="lazy" decoding="async" src={pngUrl} alt="" className="w-5 h-5 object-contain" />
              ) : (
                <span className="text-xs text-slate-400 italic">(No PNG)</span>
              )}
              <span>{tileName.trim() || 'Title Name'}</span>
            </div>
          </div>

          <div className="pt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-sm cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Sparkles size={14} /> Add Title
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
