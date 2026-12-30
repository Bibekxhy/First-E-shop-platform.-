import React, { useRef, useState } from 'react';
import { X, ImagePlus, Trash2, ArrowLeft, Plus } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { CompressingReader } from '../utils/image';
import { comboTotal, MAX_COMBO_PARTS } from '../utils/combo';
import type { ComboPart, GenderMode } from '../types/store';
import { ProductDescriptionField } from './ProductDescriptionField';

const SUBS: { name: string; gender: GenderMode }[] = [
  { name: "Men's Combo", gender: 'men' },
  { name: "Women's Combo", gender: 'women' }
];

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** The sub category the owner is standing in ("Men's Combo" / "Women's Combo"); gender follows it. */
  defaultSubcategory?: string;
}

const readFile = (file: File): Promise<string> =>
  new Promise((resolve) => {
    const r = new CompressingReader();
    r.onloadend = () => resolve((r.result as string) || '');
    r.readAsDataURL(file);
  });

/**
 * Combo upload, in two steps (owner only):
 *   1. ONE main picture + REQUIRED product name -> gray "Next" turns green only when picture, subcategory, and name are filled.
 *   2. Any number of part pictures, each with its OWN price (and optional part label) -> gray "Confirm" turns green when every part has a price.
 */
export const ComboUploadModal: React.FC<Props> = ({ isOpen, onClose, defaultSubcategory }) => {
  const { addNewProduct } = useStore();
  const [step, setStep] = useState<1 | 2>(1);
  const [main, setMain] = useState('');
  const [mainBack, setMainBack] = useState('');
  const [mainAngles, setMainAngles] = useState<string[]>([]);
  const [productName, setProductName] = useState('');
  const [description, setDescription] = useState('');
  const [parts, setParts] = useState<(ComboPart & { text: string; partName: string })[]>([]);
  const [sub, setSub] = useState<string>(SUBS.some((s) => s.name === defaultSubcategory) ? (defaultSubcategory as string) : '');
  const [busy, setBusy] = useState(false);
  const counter = useRef(0);

  React.useEffect(() => {
    if (isOpen) {
      setStep(1);
      setMain('');
      setMainBack('');
      setMainAngles([]);
      setProductName('');
      setDescription('');
      setParts([]);
      setBusy(false);
      setSub(SUBS.some((s) => s.name === defaultSubcategory) ? (defaultSubcategory as string) : '');
    }
  }, [isOpen, defaultSubcategory]);

  React.useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const pickMain = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    const url = await readFile(f);
    if (url) setMain(url); // one picture only: choosing again replaces it
    setBusy(false);
  };

  const pickMainBack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    const url = await readFile(f);
    if (url) setMainBack(url);
    setBusy(false);
  };

  const pickMainAngles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    setBusy(true);
    const urls = await Promise.all(files.map((f) => readFile(f)));
    const valid = urls.filter(Boolean);
    if (valid.length > 0) setMainAngles((prev) => [...prev, ...valid]);
    setBusy(false);
  };

  const pickParts = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setBusy(true);
    const room = Math.max(0, MAX_COMBO_PARTS - parts.length);
    const added: (ComboPart & { text: string; partName: string })[] = [];
    // read them together so all the non-square pictures wait in ONE crop queue ("auto-crop the rest" works); order is kept
    const urls = await Promise.all(files.slice(0, room).map((f) => readFile(f)));
    for (const url of urls) {
      if (url) added.push({ id: `part-${Date.now()}-${counter.current++}`, imageUrl: url, price: 0, text: '', partName: '' });
    }
    setParts((prev) => [...prev, ...added]);
    setBusy(false);
  };

  const setPrice = (id: string, text: string) => {
    const clean = text.replace(/[^\d]/g, '').slice(0, 7);
    setParts((prev) => prev.map((p) => (p.id === id ? { ...p, text: clean, price: Number(clean) || 0 } : p)));
  };

  const setPartName = (id: string, partName: string) => {
    setParts((prev) => prev.map((p) => (p.id === id ? { ...p, partName } : p)));
  };

  const subInfo = SUBS.find((s) => s.name === sub);
  const trimmedName = productName.trim();
  const mainReady = Boolean(main) && Boolean(mainBack) && Boolean(subInfo) && trimmedName.length > 0;
  const partsReady = parts.length > 0 && parts.every((p) => p.price > 0);
  const total = comboTotal(parts);

  const confirm = () => {
    if (!partsReady || !subInfo || !trimmedName) return;
    const cleanAngles = mainAngles.filter(Boolean);
    const trimmedDescription = description.trim();
    addNewProduct({
      groupId: `single-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: trimmedName,
      price: total,
      ...(trimmedDescription ? { description: trimmedDescription } : {}),
      imageUrl: main,
      images: [main],
      backImages: [mainBack],
      ...(cleanAngles.length > 0 ? { extraAngles: [cleanAngles] } : {}),
      category: 'combo',
      subcategory: subInfo.name,
      gender: subInfo.gender,
      availableSizes: ['Free Size'], // combos have no sizes
      comboParts: parts.map(({ id, imageUrl, price, partName }) => ({
        id,
        imageUrl,
        price,
        ...(partName.trim() ? { name: partName.trim().slice(0, 60) } : {})
      }))
    });
    onClose();
  };

  const btn = (ready: boolean) =>
    `w-full min-h-11 rounded-xl text-sm font-black transition-colors ${ready ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer' : 'bg-slate-300 dark:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-not-allowed'}`;

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose} data-testid="combo-upload">
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Upload combo" className="w-full max-w-md bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            {step === 2 && (
              <button type="button" onClick={() => setStep(1)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer" aria-label="Back">
                <ArrowLeft size={18} />
              </button>
            )}
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 tabular-nums">
                Step {step} of 2
              </p>
              <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                {step === 1 ? 'Main Set Photos & Name' : 'Combo Pieces & Prices'}
              </h2>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer" aria-label="Close"><X size={18} /></button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          {step === 1 ? (
            <>
              {!SUBS.some((s) => s.name === defaultSubcategory) && (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">Combo Type *</div>
                  <div className="grid grid-cols-2 gap-2">
                    {SUBS.map((s) => (
                      <button key={s.name} type="button" onClick={() => setSub(s.name)}
                        className={`min-h-10 rounded-xl text-sm font-semibold border cursor-pointer transition-colors ${sub === s.name ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-slate-400'}`}>
                        {s.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex gap-3 justify-center">
                <label className="block cursor-pointer w-36" aria-label="Choose main picture front">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">Front *</div>
                  <div className={`w-full aspect-[3/4] rounded-xl border-2 border-dashed flex items-center justify-center overflow-hidden transition-colors ${main ? 'border-emerald-500/80 bg-white dark:bg-slate-800' : 'border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800'}`}>
                    {main ? (
                      <img loading="lazy" decoding="async" src={main} alt="Main front" className="w-full h-full object-cover" />
                    ) : (
                      <div className="text-center text-slate-500 dark:text-slate-400 text-xs font-semibold px-2">
                        <ImagePlus className="mx-auto mb-1.5" size={24} />
                        {busy ? 'Loading…' : 'Front photo'}
                      </div>
                    )}
                  </div>
                  <input type="file" accept="image/*" className="hidden" onChange={pickMain} data-testid="combo-main-input" />
                </label>
                <label className="block cursor-pointer w-36" aria-label="Choose main picture back">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">Back *</div>
                  <div className={`w-full aspect-[3/4] rounded-xl border-2 border-dashed flex items-center justify-center overflow-hidden transition-colors ${mainBack ? 'border-emerald-500/80 bg-white dark:bg-slate-800' : 'border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800'}`}>
                    {mainBack ? (
                      <img loading="lazy" decoding="async" src={mainBack} alt="Main back" className="w-full h-full object-cover" />
                    ) : (
                      <div className="text-center text-slate-500 dark:text-slate-400 text-xs font-semibold px-2">
                        <ImagePlus className="mx-auto mb-1.5" size={24} />
                        {busy ? 'Loading…' : 'Back photo'}
                      </div>
                    )}
                  </div>
                  <input type="file" accept="image/*" className="hidden" onChange={pickMainBack} data-testid="combo-main-back-input" />
                </label>
              </div>

              {/* Plus Angles for main combo picture (optional) */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  Extra Angles (optional)
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {mainAngles.map((angUrl, idx) => (
                    <div key={`cm-ang-${idx}`} className="relative w-14 h-14 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 overflow-hidden shrink-0">
                      <img loading="lazy" decoding="async" src={angUrl} alt={`Angle ${idx + 1}`} className="w-full h-full object-contain" />
                      <button
                        type="button"
                        onClick={() => setMainAngles((prev) => prev.filter((_, k) => k !== idx))}
                        aria-label={`Remove angle ${idx + 1}`}
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center text-[11px] font-bold cursor-pointer shadow-xs"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <label className="h-14 px-3 rounded-xl border-2 border-dashed border-sky-400 dark:border-sky-600 bg-sky-50/70 dark:bg-sky-950/30 hover:bg-sky-100/80 text-sky-700 dark:text-sky-300 text-xs font-bold flex items-center gap-1 cursor-pointer">
                    <Plus size={15} />
                    <span>Plus Angle</span>
                    <input type="file" accept="image/*" multiple className="hidden" onChange={pickMainAngles} disabled={busy} />
                  </label>
                </div>
              </div>

              {/* Required Product Name input directly below main picture upload */}
              <div>
                <label htmlFor="combo-product-name" className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                  Combo Set Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="combo-product-name"
                  type="text"
                  required
                  maxLength={80}
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="e.g. Men's Suit, Shirt & Shoes Combo"
                  data-testid="combo-name-input"
                  className={`w-full px-3.5 py-2.5 text-sm font-semibold rounded-xl border bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 transition-colors ${
                    main && !trimmedName
                      ? 'border-amber-400 dark:border-amber-500 focus:ring-amber-500'
                      : 'border-slate-300 dark:border-slate-600 focus:ring-emerald-500'
                  }`}
                />
                {main && !trimmedName && (
                  <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                    Combo set name is required.
                  </p>
                )}
              </div>

              {/* Full-screen Description */}
              <ProductDescriptionField
                value={description}
                onChange={setDescription}
                labelClassName="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5"
                testId="combo-description"
              />

              <button type="button" disabled={!mainReady} onClick={() => mainReady && setStep(2)} className={btn(mainReady)} data-testid="combo-next">
                Next: Add Pieces
              </button>
            </>
          ) : (
            <>
              <label className="flex items-center justify-center gap-2 min-h-11 rounded-xl border-2 border-dashed border-emerald-500/60 dark:border-emerald-600/60 bg-emerald-50/40 dark:bg-emerald-950/20 text-sm font-bold text-emerald-800 dark:text-emerald-200 cursor-pointer hover:bg-emerald-50 dark:hover:bg-emerald-950/35 transition-colors">
                <ImagePlus size={18} />
                <span>{busy ? 'Loading…' : parts.length ? 'Add more pieces' : 'Upload piece photos'}</span>
                <input type="file" accept="image/*" multiple className="hidden" onChange={pickParts} data-testid="combo-parts-input" />
              </label>
              {parts.length > 0 && (
                <div className="grid grid-cols-2 gap-3">
                  {parts.map((p, i) => (
                    <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-2.5 bg-slate-50 dark:bg-slate-800/60 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                          Piece {i + 1}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove picture ${i + 1}`}
                          onClick={() => setParts((prev) => prev.filter((x) => x.id !== p.id))}
                          className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer transition-colors"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      <img loading="lazy" decoding="async" src={p.imageUrl} alt={`Piece ${i + 1}`} className="w-full aspect-[3/4] object-cover rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" />
                      <input
                        type="text"
                        maxLength={40}
                        value={p.partName}
                        onChange={(e) => setPartName(p.id, e.target.value)}
                        placeholder={`e.g. Shirt, Trousers`}
                        aria-label={`Name for picture ${i + 1}`}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400"
                      />
                      <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900">
                        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 shrink-0">Rs.</span>
                        <input
                          inputMode="numeric"
                          value={p.text}
                          onChange={(e) => setPrice(p.id, e.target.value)}
                          placeholder="Price *"
                          aria-label={`Price for picture ${i + 1}`}
                          data-testid="combo-part-price"
                          className="w-full py-0.5 text-sm font-mono font-bold tabular-nums bg-transparent text-slate-900 dark:text-white focus:outline-none"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {parts.length > 0 && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-800 dark:text-slate-100 tabular-nums">
                  <span>{parts.length} {parts.length === 1 ? 'piece' : 'pieces'}</span>
                  <span className="text-emerald-700 dark:text-emerald-400">Set Total: Rs. {total.toLocaleString()}</span>
                </div>
              )}
              <button type="button" disabled={!partsReady} onClick={confirm} className={btn(partsReady)} data-testid="combo-confirm">Confirm &amp; Publish Combo</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
