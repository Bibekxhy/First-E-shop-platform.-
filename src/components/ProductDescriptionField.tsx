import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LogOut, FileText } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface ProductDescriptionFieldProps {
  value: string;
  onChange: (next: string) => void;
  labelText?: string;
  placeholder?: string;
  maxLength?: number;
  labelClassName?: string;
  testId?: string;
}

/**
 * Product description trigger field + full-screen focused editor for Owner Hub.
 * Clicking the field opens a true full-screen white (light) / black (dark) editor
 * with an icon-only outward-arrow exit button (top-left) and a dynamic Done button
 * (top-right: grey when empty/initial, green once input is added).
 */
export const ProductDescriptionField: React.FC<ProductDescriptionFieldProps> = ({
  value,
  onChange,
  labelText = 'Description (Optional)',
  placeholder = 'Tap to add product description...',
  maxLength = 2000,
  labelClassName = 'block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5',
  testId = 'product-description-field'
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [initialOnOpen, setInitialOnOpen] = useState(value);
  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleExit = () => {
    setIsOpen(false);
  };

  useDialogA11y({
    isOpen,
    containerRef,
    onClose: handleExit
  });

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const raf = window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    });
    return () => {
      window.cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  const openEditor = () => {
    setDraft(value);
    setInitialOnOpen(value);
    setIsOpen(true);
  };

  const hasTypedContent = draft.trim().length > 0;
  const hasNewInput =
    hasTypedContent && (initialOnOpen.trim().length === 0 || draft !== initialOnOpen);
  const canClearExisting = initialOnOpen.trim().length > 0 && draft !== initialOnOpen;
  const doneActive = hasNewInput;
  const doneClickable = doneActive || canClearExisting;

  const handleDone = () => {
    if (!doneClickable) return;
    onChange(draft);
    setIsOpen(false);
  };

  const previewText = value.trim();

  const fullScreenModal =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={containerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Product description editor"
            data-testid="fullscreen-description-editor"
            onClick={(e) => e.stopPropagation()}
            className="fixed inset-0 z-[120] flex flex-col bg-white dark:bg-black text-black dark:text-white animate-in fade-in duration-150 focus:outline-none"
          >
            {/* Top Bar: Outward-pointing exit arrow (top-left, no text) & dynamic Done button (top-right) */}
            <header className="flex items-center justify-between px-3 sm:px-5 h-14 sm:h-16 border-b border-black/10 dark:border-white/15 bg-white dark:bg-black shrink-0">
              <button
                type="button"
                onClick={handleExit}
                aria-label="Exit description editor"
                data-testid="description-editor-exit"
                className="w-11 h-11 rounded-xl flex items-center justify-center text-black dark:text-white hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
              >
                <LogOut size={21} strokeWidth={2} className="-scale-x-100" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleDone}
                disabled={!doneClickable}
                data-testid="description-editor-done"
                data-state={doneActive ? 'ready' : 'idle'}
                className={`min-h-[40px] px-5 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  doneActive
                    ? 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white cursor-pointer'
                    : canClearExisting
                      ? 'bg-neutral-300 dark:bg-neutral-700 text-black dark:text-white hover:bg-neutral-400/70 dark:hover:bg-neutral-600 cursor-pointer'
                      : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 cursor-not-allowed'
                }`}
              >
                Done
              </button>
            </header>

            {/* Full-Screen Editing Area */}
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && doneClickable) {
                  e.preventDefault();
                  handleDone();
                }
              }}
              maxLength={maxLength}
              placeholder="Write product description..."
              aria-label="Product description"
              data-testid="description-editor-textarea"
              className="flex-1 w-full resize-none border-0 bg-white dark:bg-black text-black dark:text-white placeholder:text-black/40 dark:placeholder:text-white/40 text-base leading-relaxed p-4 sm:p-6 focus:outline-none focus:ring-0"
            />
          </div>,
          document.body
        )
      : null;

  return (
    <div>
      <label className={labelClassName}>{labelText}</label>
      <button
        type="button"
        onClick={openEditor}
        data-testid={testId}
        className="w-full min-h-[54px] px-3 py-2.5 text-left rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors cursor-pointer flex items-start gap-2.5"
      >
        <FileText
          size={16}
          className="text-slate-400 dark:text-slate-500 shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <span
          className={`flex-1 min-w-0 text-sm leading-snug line-clamp-2 whitespace-pre-wrap break-words ${
            previewText
              ? 'text-slate-900 dark:text-white font-medium'
              : 'text-slate-400 dark:text-slate-500'
          }`}
        >
          {previewText || placeholder}
        </span>
      </button>
      {fullScreenModal}
    </div>
  );
};
