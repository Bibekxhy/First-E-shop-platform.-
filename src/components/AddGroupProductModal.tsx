import React, { useState, useEffect } from 'react';
import { useStore } from '../context/StoreContext';
import { X, Plus, Upload, Trash2, Images } from 'lucide-react';
import { ApparelCategory, GenderMode } from '../types/store';
import { genderForCategory, getCategoryById } from '../data/categories';
import { sizeProfileFor, sizesToSave } from '../data/sizes';
import { SizePicker } from './SizePicker';
import { CategoryFields } from './CategoryFields';
import { SidePhotoSlot } from './SidePhotoSlot';
import { SmartSizeChartField } from './SmartSizeChartField';
import { generateSmartSizeChart, MAX_CHART_TEXT } from '../utils/sizeChart';
import { ProductDescriptionField } from './ProductDescriptionField';

const validCategory = (c?: string): ApparelCategory =>
  (c && c !== 'combo' && getCategoryById(c) ? c : 'men') as ApparelCategory;

export const AddGroupProductModal: React.FC<{ initialCategory?: ApparelCategory }> = ({
  initialCategory = 'footwear'
}) => {
  const { isAddGroupOpen, setIsAddGroupOpen, addGroupWithItems, uploadCategory } = useStore();

  const [name, setName] = useState('');
  const [price, setPrice] = useState<number>(0);
  const [category, setCategory] = useState<ApparelCategory>(
    validCategory(uploadCategory || initialCategory)
  );
  const [subcategory, setSubcategory] = useState('');
  const [gender, setGender] = useState<GenderMode>('men');
  // Each entry is one Front + Back pair; the owner starts with one and adds more with +
  const [pairs, setPairs] = useState<Array<{ front: string; back: string }>>([{ front: '', back: '' }]);
  const [selectedSizes, setSelectedSizes] = useState<string[]>([]);
  const [sizeChart, setSizeChart] = useState('');
  const [description, setDescription] = useState('');

  // Sync category with uploadCategory or initialCategory when opening
  useEffect(() => {
    const targetCat = validCategory(uploadCategory || initialCategory);
    setCategory(targetCat);
    setSubcategory('');
    setGender((g) => genderForCategory(targetCat, g));
  }, [uploadCategory, initialCategory, isAddGroupOpen]);

  useEffect(() => {
    if (!isAddGroupOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsAddGroupOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAddGroupOpen, setIsAddGroupOpen]);

  if (!isAddGroupOpen) return null;

  const handleCategoryChange = (newCat: ApparelCategory, newSub: string = '') => {
    if (newCat !== category) {
      setGender(genderForCategory(newCat, gender));
    }
    setCategory(newCat);
    setSubcategory(newSub);
  };

  const setSide = (idx: number, side: 'front' | 'back', url: string) =>
    setPairs((prev) => prev.map((p, i) => (i === idx ? { ...p, [side]: url } : p)));
  const removePair = (idx: number) =>
    setPairs((prev) => (prev.length <= 1 ? [{ front: '', back: '' }] : prev.filter((_, i) => i !== idx)));
  const last = pairs[pairs.length - 1];
  const lastComplete = Boolean(last.front && last.back);

  const profile = sizeProfileFor(category, subcategory, getCategoryById(category)?.name);

  // what is still missing → Save stays gray until this list is empty
  const missing: string[] = [];
  pairs.forEach((p, i) => {
    const tag = pairs.length > 1 ? ` (set ${i + 1})` : '';
    if (!p.front) missing.push(`Front photo${tag}`);
    if (!p.back) missing.push(`Back photo${tag}`);
  });
  if (!name.trim()) missing.push('Product name');
  if (!(price > 0)) missing.push('Amount');
  if (!subcategory) missing.push('Subcategory');
  if (profile.needed && selectedSizes.length === 0) missing.push('Sizes');
  const ready = missing.length === 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;

    const finalSizes = sizesToSave(profile, selectedSizes);
    const autoChart = generateSmartSizeChart({
      category,
      categoryName: getCategoryById(category)?.name,
      subcategory,
      gender,
      name: name.trim(),
      availableSizes: finalSizes
    }).chart;
    const finalChart = (sizeChart.trim() || autoChart).slice(0, MAX_CHART_TEXT);

    const trimmedDescription = description.trim();
    addGroupWithItems({
      name: name.trim(),
      category,
      subcategory,
      gender,
      price,
      ...(trimmedDescription ? { description: trimmedDescription } : {}),
      availableSizes: finalSizes,
      ...(finalChart ? { sizeChart: finalChart } : {}),
      images: [],
      pairs: pairs.map((p) => [p.front, p.back] as [string, string])
    });

    // Reset
    setName('');
    setPairs([{ front: '', back: '' }]);
    setSizeChart('');
    setDescription('');
    setPrice(0);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add Product Group"
      onClick={() => setIsAddGroupOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5 max-h-[92vh] overflow-y-auto cursor-default"
      >
        <button
          onClick={() => setIsAddGroupOpen(false)}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 rounded-md cursor-pointer"
        >
          <X size={20} />
        </button>

        <div className="mb-4">
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-indigo-100 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 rounded-lg">
              <Images size={20} />
            </span>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Group Upload
            </h2>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Category, subcategory & Gender */}
          <CategoryFields category={category} subcategory={subcategory} onChange={handleCategoryChange} />
          <div className="grid grid-cols-1 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide">
                Department
              </label>
              <div className="flex gap-1.5">
                {category === 'men' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setGender('men')}
                      className={`flex-1 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                        gender === 'men'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Men
                    </button>
                    <button
                      type="button"
                      onClick={() => setGender('unisex')}
                      className={`flex-1 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                        gender === 'unisex'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Unisex (Men &amp; Women)
                    </button>
                  </>
                ) : category === 'women' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setGender('women')}
                      className={`flex-1 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                        gender === 'women'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Women
                    </button>
                    <button
                      type="button"
                      onClick={() => setGender('unisex')}
                      className={`flex-1 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                        gender === 'unisex'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Unisex (Men &amp; Women)
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setGender('unisex')}
                    className="flex-1 py-1.5 text-xs font-bold rounded-lg border bg-slate-900 text-white dark:bg-white dark:text-slate-900 cursor-default"
                  >
                    Standard / Unisex
                  </button>
                )}
              </div>
              {category === 'men' || category === 'women' ? (
                gender === 'unisex' ? (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium mt-1">
                    ✨ Unisex item: will appear in both Men and Women sections.
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Appears in {category === 'men' ? "Men's" : "Women's"} section only.
                  </p>
                )
              ) : null}
            </div>
          </div>

          {/* Group Name */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide">
              Product Name *
            </label>
            <input
              type="text"
              placeholder="e.g. Sports Sneakers"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white font-medium"
            />
          </div>

          {/* Same Amount / Price */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide">
              Amount (Rs.) *
            </label>
            <div className="relative">
              <span className="absolute left-3 top-2 text-slate-400 font-mono text-xs">Rs.</span>
              <input
                type="text"
                inputMode="numeric"
                  value={price === 0 ? '' : price}
                onChange={(e) => {
                  const val = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                  setPrice(val === '' ? 0 : Number(val));
                }}
                placeholder="2499"
                className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white font-mono font-bold"
              />
            </div>
          </div>

          {/* Sizes & Smart Size Chart */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide">
                Sizes {profile.needed ? '*' : ''}
              </label>
              <SizePicker profile={profile} selected={selectedSizes} onChange={setSelectedSizes} />
            </div>
            <SmartSizeChartField
              value={sizeChart}
              onChange={setSizeChart}
              productTitle={name.trim() || 'New Product Group'}
              context={{
                category,
                categoryName: getCategoryById(category)?.name,
                subcategory,
                gender,
                name: name.trim(),
                availableSizes: sizesToSave(profile, selectedSizes)
              }}
            />
          </div>

          {/* Front + Back pairs: two photos at a time, + adds another pair */}
          <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3" data-testid="group-pairs">
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wide">
              Photos: front and back ({pairs.filter((p) => p.front && p.back).length} set{pairs.filter((p) => p.front && p.back).length === 1 ? '' : 's'})
            </label>
            {pairs.map((p, i) => (
              <div key={i} className="space-y-1" data-testid={`group-pair-${i}`}>
                {pairs.length > 1 && (
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-500">Set {i + 1}</span>
                    <button type="button" onClick={() => removePair(i)} className="text-[11px] font-bold text-red-600 cursor-pointer">Remove set</button>
                  </div>
                )}
                <div className="flex gap-3">
                  <SidePhotoSlot side="Front" value={p.front} onChange={(u) => setSide(i, 'front', u)} testId={`gp-front-${i}`} />
                  <SidePhotoSlot side="Back" value={p.back} onChange={(u) => setSide(i, 'back', u)} testId={`gp-back-${i}`} />
                </div>
              </div>
            ))}
            <button
              type="button"
              data-testid="group-add-pair"
              disabled={!lastComplete}
              onClick={() => setPairs((prev) => [...prev, { front: '', back: '' }])}
              className={`w-full py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border-2 border-dashed transition-colors ${
                lastComplete
                  ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer'
                  : 'border-slate-300 dark:border-slate-600 text-slate-400 cursor-not-allowed'
              }`}
              title={lastComplete ? 'Add another front + back set' : 'Choose front and back first'}
            >
              <Plus size={14} /> Add another front + back
            </button>
          </div>

          {/* Full-screen Description */}
          <ProductDescriptionField
            value={description}
            onChange={setDescription}
            labelClassName="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide"
            testId="gp-description"
          />

          {!ready && (
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400" role="status">
              Still needed: {missing.join(', ')}
            </p>
          )}
          <button
            type="submit"
            disabled={!ready}
            className={`w-full py-2.5 px-4 font-bold rounded-xl shadow transition-colors text-sm flex items-center justify-center gap-2 ${
              ready
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                : 'bg-slate-300 dark:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-not-allowed shadow-none'
            }`}
          >
            <Plus size={16} />
            <span>Save</span>
          </button>
        </form>
      </div>
    </div>
  );
};
