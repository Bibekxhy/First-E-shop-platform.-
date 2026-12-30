import React, { useEffect, useState } from 'react';
import { useStore } from '../context/StoreContext';
import { X, Plus } from 'lucide-react';
import { ApparelCategory, GenderMode } from '../types/store';
import { genderForCategory, getCategoryById } from '../data/categories';
import { sizeProfileFor, sizesToSave } from '../data/sizes';
import { SizePicker } from './SizePicker';
import { CategoryFields } from './CategoryFields';
import { SidePhotoSlot } from './SidePhotoSlot';
import { CompressingReader } from '../utils/image';
import { SmartSizeChartField } from './SmartSizeChartField';
import { generateSmartSizeChart, MAX_CHART_TEXT } from '../utils/sizeChart';
import { MorphActionButton, type MorphActionPhase } from './CraftMotionPrimitives';
import { pushCraftToast } from '../utils/craftMotion';
import { ProductDescriptionField } from './ProductDescriptionField';

const SAMPLE_PRESET_IMAGES: Record<string, string[]> = {
  men: [
    'https://images.unsplash.com/photo-1521572267360-ee0c2909d518?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1596755094514-f87e34085b2c?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1542272604-780c96856484?auto=format&fit=crop&w=600&q=80'
  ],
  women: [
    'https://images.unsplash.com/photo-1618354691373-d851c5c3a990?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1624378439575-d8705ad7ae80?auto=format&fit=crop&w=600&q=80'
  ],
  kids: [
    'https://images.unsplash.com/photo-1517445312882-bc9910d016b7?auto=format&fit=crop&w=600&q=80'
  ],
  footwear: [
    'https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1549298916-b41d501d3772?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1608231387042-66d1773070a5?auto=format&fit=crop&w=600&q=80'
  ],
  accessories: [
    'https://images.unsplash.com/photo-1588850561407-ed78c282e89b?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1575428652377-a2d80e2277fc?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1586350977771-b3b0abd50c82?auto=format&fit=crop&w=600&q=80'
  ],
  bundles: [
    'https://images.unsplash.com/photo-1521572267360-ee0c2909d518?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1542272604-780c96856484?auto=format&fit=crop&w=600&q=80'
  ],
  new_arrivals: [
    'https://images.unsplash.com/photo-1596755094514-f87e34085b2c?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1618354691373-d851c5c3a990?auto=format&fit=crop&w=600&q=80'
  ]
};

const FALLBACK_PHOTO = 'https://images.unsplash.com/photo-1523381210434-271e8be1f52b?auto=format&fit=crop&w=400&q=80';

const label = 'block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5';
const field = 'w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-900 dark:text-white';

export const AddProductModal: React.FC = () => {
  const { isAddProductOpen, setIsAddProductOpen, addNewProduct, uploadCategory, productDraft, setProductDraft } = useStore();

  const [name, setName] = useState('');
  const [price, setPrice] = useState<number>(0);
  const [category, setCategory] = useState<ApparelCategory>(
    (uploadCategory && uploadCategory !== 'combo' && getCategoryById(uploadCategory) ? uploadCategory : 'men') as ApparelCategory
  );
  const [subcategory, setSubcategory] = useState('');
  const [gender, setGender] = useState<GenderMode>('men');
  const [front, setFront] = useState<string>('');
  const [back, setBack] = useState<string>('');
  const [extraAngles, setExtraAngles] = useState<string[]>([]);
  const [selectedSizes, setSelectedSizes] = useState<string[]>([]);
  const [sizeChart, setSizeChart] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [angleDragOver, setAngleDragOver] = useState(false);
  const [savePhase, setSavePhase] = useState<MorphActionPhase>('idle');

  React.useEffect(() => {
    if (!isAddProductOpen) return;
    if (productDraft) {
      const nextCat = (productDraft.category && productDraft.category !== 'combo' && getCategoryById(productDraft.category)
        ? productDraft.category
        : uploadCategory && uploadCategory !== 'combo' && getCategoryById(uploadCategory)
          ? uploadCategory
          : 'men') as ApparelCategory;
      setCategory(nextCat);
      setSubcategory(productDraft.subcategory || '');
      setGender(productDraft.gender || genderForCategory(nextCat, 'men'));
      if (productDraft.name !== undefined) setName(productDraft.name);
      if (productDraft.price !== undefined) setPrice(productDraft.price);
      if (Array.isArray(productDraft.availableSizes)) setSelectedSizes(productDraft.availableSizes);
      setProductDraft(null);
    } else if (uploadCategory && uploadCategory !== 'combo') {
      handleCategoryChange(uploadCategory);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadCategory, isAddProductOpen, productDraft]);

  useEffect(() => {
    if (!isAddProductOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsAddProductOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAddProductOpen, setIsAddProductOpen]);

  if (!isAddProductOpen) return null;

  const catName = getCategoryById(category)?.name;
  const profile = sizeProfileFor(category, subcategory, catName);

  const handleCategoryChange = (newCat: ApparelCategory, newSub: string = '') => {
    const changed = newCat !== category;
    setCategory(newCat);
    setSubcategory(newSub);
    if (changed) setGender(genderForCategory(newCat, gender)); // Men / Women decide the department
  };

  // what is still missing → the Save button stays gray until this list is empty
  const missing: string[] = [];
  if (!front) missing.push('Front photo');
  if (!back) missing.push('Back photo');
  if (!name.trim()) missing.push('Product name');
  if (!(price > 0)) missing.push('Amount');
  if (!subcategory) missing.push('Subcategory');
  if (profile.needed && selectedSizes.length === 0) missing.push('Sizes');
  const ready = missing.length === 0;

  const readSquareFiles = (files: FileList | null, onDone: (urls: string[]) => void) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    const out: string[] = [];
    let done = 0;
    list.forEach((file, idx) => {
      const reader = new CompressingReader();
      reader.onload = (ev) => {
        if (typeof ev.target?.result === 'string' && ev.target.result) {
          out[idx] = ev.target.result;
        }
        done++;
        if (done === list.length) {
          const valid = out.filter(Boolean);
          if (valid.length > 0) onDone(valid);
        }
      };
      reader.readAsDataURL(file);
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || savePhase !== 'idle') return;
    setSavePhase('success');
    const cleanAngles = extraAngles.filter(Boolean);
    const finalSizes = sizesToSave(profile, selectedSizes);
    const autoChart = generateSmartSizeChart({
      category,
      categoryName: catName,
      subcategory,
      gender,
      name: name.trim(),
      availableSizes: finalSizes
    }).chart;
    const finalChart = (sizeChart.trim() || autoChart).slice(0, MAX_CHART_TEXT);
    const addedName = name.trim();
    const trimmedDescription = description.trim();
    addNewProduct({
      groupId: `single-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: addedName,
      price: Number(price),
      ...(trimmedDescription ? { description: trimmedDescription } : {}),
      imageUrl: front,
      images: [front],
      backImages: [back],
      ...(cleanAngles.length > 0 ? { extraAngles: [cleanAngles] } : {}),
      ...(finalChart ? { sizeChart: finalChart } : {}),
      category,
      subcategory,
      gender,
      availableSizes: finalSizes
    });
    pushCraftToast({
      title: 'Product uploaded',
      message: addedName,
      tone: 'success'
    });
    setName('');
    setFront('');
    setBack('');
    setExtraAngles([]);
    setSizeChart('');
    setDescription('');
    setPrice(0);
    window.setTimeout(() => setSavePhase('idle'), 350);
  };

  return (
    <div
      onClick={() => setIsAddProductOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200 cursor-pointer overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="np-modal-origin-in w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh] cursor-default"
        role="dialog"
        aria-modal="true"
      >
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/40">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
              <Plus className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Single Upload</h3>
          </div>
          <button
            type="button"
            onClick={() => setIsAddProductOpen(false)}
            aria-label="Close"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 overflow-y-auto space-y-5 flex-1">
            {/* Photos: front + back (required) + plus angles (optional) */}
            <section className="space-y-3">
              <div>
                <span className={label}>Photos (Front &amp; Back)</span>
                <div className="flex gap-3">
                  <SidePhotoSlot side="Front" value={front} onChange={setFront} testId="sp-front" />
                  <SidePhotoSlot side="Back" value={back} onChange={setBack} testId="sp-back" />
                </div>
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                  Plus Angles ({extraAngles.length})
                </span>
                <div className="flex items-center gap-2.5 flex-wrap">
                  {extraAngles.map((angUrl, idx) => (
                    <div
                      key={`sp-ang-${idx}`}
                      style={{ '--thumb-idx': idx } as React.CSSProperties}
                      className="np-thumb-settle relative w-16 h-16 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 overflow-hidden shrink-0 shadow-2xs"
                      data-testid={`sp-angle-${idx}`}
                    >
                      <label className="block w-full h-full cursor-pointer" title="Replace angle photo">
                        <img loading="lazy" decoding="async" src={angUrl} alt={`Angle ${idx + 1}`} className="w-full h-full object-contain" />
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(ev) => {
                            readSquareFiles(ev.target.files, (urls) => {
                              if (urls[0]) {
                                setExtraAngles((prev) => prev.map((u, k) => (k === idx ? urls[0] : u)));
                              }
                            });
                            ev.target.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setExtraAngles((prev) => prev.filter((_, k) => k !== idx))}
                        aria-label={`Remove angle ${idx + 1}`}
                        data-testid={`sp-angle-remove-${idx}`}
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center text-[11px] font-bold cursor-pointer shadow-xs"
                      >
                        ×
                      </button>
                    </div>
                  ))}

                  <label
                    data-testid="sp-add-angle"
                    onDragEnter={(e) => { e.preventDefault(); setAngleDragOver(true); }}
                    onDragOver={(e) => { e.preventDefault(); if (!angleDragOver) setAngleDragOver(true); }}
                    onDragLeave={() => setAngleDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setAngleDragOver(false);
                      readSquareFiles(e.dataTransfer?.files || null, (urls) => {
                        setExtraAngles((prev) => [...prev, ...urls]);
                      });
                    }}
                    className={`np-dropzone-lift h-16 px-3.5 rounded-xl border-2 border-dashed text-sky-700 dark:text-sky-300 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer ${
                      angleDragOver
                        ? 'np-dropzone-lift--active border-sky-500 bg-sky-100 dark:bg-sky-900/50'
                        : 'border-sky-400 dark:border-sky-600 bg-sky-50/70 dark:bg-sky-950/30 hover:bg-sky-100/80 dark:hover:bg-sky-900/40'
                    }`}
                  >
                    <Plus size={16} strokeWidth={2.5} />
                    <span>{angleDragOver ? 'Drop Angles' : 'Plus Angle'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(ev) => {
                        readSquareFiles(ev.target.files, (urls) => {
                          setExtraAngles((prev) => [...prev, ...urls]);
                        });
                        ev.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>
            </section>

            {/* Name + Amount */}
            <section className="space-y-3">
              <div>
                <label className={label} htmlFor="sp-name">Product name *</label>
                <input
                  id="sp-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Cotton Graphic Tee"
                  className={field}
                />
              </div>
              <div>
                <label className={label} htmlFor="sp-price">Amount (Rs.) *</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">Rs.</span>
                  <input
                    id="sp-price"
                    type="text"
                    inputMode="numeric"
                    value={price === 0 ? '' : price}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                      setPrice(val === '' ? 0 : Number(val));
                    }}
                    placeholder="1499"
                    className={`${field} pl-11 font-semibold`}
                  />
                </div>
              </div>
            </section>

            {/* Category + Subcategory + Department */}
            <section className="space-y-3">
              <CategoryFields category={category} subcategory={subcategory} onChange={handleCategoryChange} />
              <div>
                <label className={label} htmlFor="sp-gender">Department</label>
                <select id="sp-gender" value={gender} onChange={(e) => setGender(e.target.value as GenderMode)} className={`${field} font-medium`}>
                  {category === 'men' ? (
                    <>
                      <option value="men">Men</option>
                      <option value="unisex">Unisex (Both Men &amp; Women)</option>
                    </>
                  ) : category === 'women' ? (
                    <>
                      <option value="women">Women</option>
                      <option value="unisex">Unisex (Both Men &amp; Women)</option>
                    </>
                  ) : (
                    <>
                      <option value="unisex">Standard / Unisex</option>
                    </>
                  )}
                </select>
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
            </section>

            {/* Sizes & Smart Size Chart */}
            <section className="space-y-3">
              <div>
                <span className={label}>Sizes {profile.needed ? '*' : ''}</span>
                <SizePicker profile={profile} selected={selectedSizes} onChange={setSelectedSizes} />
              </div>
              <SmartSizeChartField
                value={sizeChart}
                onChange={setSizeChart}
                productTitle={name.trim() || 'New Product'}
                context={{
                  category,
                  categoryName: catName,
                  subcategory,
                  gender,
                  name: name.trim(),
                  availableSizes: sizesToSave(profile, selectedSizes)
                }}
              />
            </section>

            {/* Full-screen Description */}
            <section>
              <ProductDescriptionField
                value={description}
                onChange={setDescription}
                labelClassName={label}
                testId="sp-description"
              />
            </section>
          </div>

          <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900">
            {!ready && (
              <p className="mb-2 text-[11px] font-medium text-slate-500 dark:text-slate-400" role="status">
                Still needed: {missing.join(', ')}
              </p>
            )}
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsAddProductOpen(false)}
                className="px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <MorphActionButton
                type="submit"
                phase={savePhase}
                idleLabel="Save"
                successLabel="Uploaded"
                idleIcon={<Plus className="w-4 h-4" />}
                disabled={!ready}
                className={`px-6 py-2.5 text-sm rounded-lg shadow-sm ${
                  ready
                    ? 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white'
                    : 'bg-slate-300 dark:bg-slate-700 text-slate-500 dark:text-slate-400 shadow-none'
                }`}
              />
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
