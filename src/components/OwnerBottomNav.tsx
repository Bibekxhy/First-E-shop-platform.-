import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Package,
  ShoppingBag,
  Plus,
  BarChart3,
  Images,
  Layers,
  X,
  ChevronUp
} from 'lucide-react';

export interface OwnerBottomNavProps {
  activeSection: 'overview' | 'catalog';
  pendingOrdersCount: number;
  onJumpOverview: () => void;
  onJumpCatalog: () => void;
  onOpenOrders: () => void;
  onOpenSingleUpload: () => void;
  onOpenGroupUpload: () => void;
  onOpenComboUpload: () => void;
  onOpenInsights: () => void;
}

export const OwnerBottomNav: React.FC<OwnerBottomNavProps> = ({
  activeSection,
  pendingOrdersCount,
  onJumpOverview,
  onJumpCatalog,
  onOpenOrders,
  onOpenSingleUpload,
  onOpenGroupUpload,
  onOpenComboUpload,
  onOpenInsights
}) => {
  const [uploadOpen, setUploadOpen] = useState(false);
  const desktopDockRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!uploadOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUploadOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (window.innerWidth >= 768 && desktopDockRef.current && e.target instanceof Node) {
        if (!desktopDockRef.current.contains(e.target)) {
          setUploadOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [uploadOpen]);

  const runAndClose = (fn: () => void) => {
    setUploadOpen(false);
    fn();
  };

  return (
    <>
      {/* ================= MOBILE UPLOAD SHEET (< md) ================= */}
      {uploadOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-[2px]"
          onClick={() => setUploadOpen(false)}
          aria-hidden="true"
        />
      )}

      {uploadOpen && (
        <div
          role="dialog"
          aria-label="Upload products"
          data-testid="owner-mobile-upload-sheet"
          className="np-menu-morph-up md:hidden fixed inset-x-3 bottom-[calc(68px+env(safe-area-inset-bottom))] z-50 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-3 space-y-2"
        >
          <div className="flex items-center justify-between px-1 pb-1 border-b border-slate-100 dark:border-slate-800">
            <span className="text-xs font-bold tracking-tight text-slate-900 dark:text-white">
              Add to catalog
            </span>
            <button
              type="button"
              onClick={() => setUploadOpen(false)}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close upload options"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-1.5">
            <button
              type="button"
              style={{ '--menu-idx': 0 } as React.CSSProperties}
              onClick={() => runAndClose(onOpenSingleUpload)}
              className="np-menu-morph-item min-h-[48px] px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] transition"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Plus className="w-4 h-4 shrink-0 stroke-[2.4]" />
                <span className="text-left min-w-0">
                  <span className="block text-xs font-bold leading-tight">Single Upload</span>
                  <span className="block text-[11px] text-emerald-100 leading-tight mt-0.5">Add one product item</span>
                </span>
              </span>
            </button>
            <button
              type="button"
              style={{ '--menu-idx': 1 } as React.CSSProperties}
              onClick={() => runAndClose(onOpenGroupUpload)}
              className="np-menu-morph-item min-h-[48px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] transition"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Images className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                <span className="text-left min-w-0">
                  <span className="block text-xs font-bold leading-tight">Group Upload</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-tight mt-0.5">Multiple photos, shared name &amp; price</span>
                </span>
              </span>
            </button>
            <button
              type="button"
              style={{ '--menu-idx': 2 } as React.CSSProperties}
              onClick={() => runAndClose(onOpenComboUpload)}
              className="np-menu-morph-item min-h-[48px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] transition"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Layers className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                <span className="text-left min-w-0">
                  <span className="block text-xs font-bold leading-tight">Combo Upload</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-tight mt-0.5">Bundle outfit or combo set</span>
                </span>
              </span>
            </button>
          </div>
        </div>
      )}

      {/* ================= MOBILE FIXED BOTTOM NAVIGATION BAR (< md) ================= */}
      <nav
        aria-label="Owner Hub mobile navigation"
        data-testid="owner-bottom-nav-mobile"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200/90 dark:border-slate-800 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_rgba(15,23,42,0.06)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.35)]"
      >
        <div className="grid grid-cols-4 items-center h-[60px] max-w-lg mx-auto px-2">
          {/* 1. Catalog / Overview Toggle */}
          <button
            type="button"
            onClick={() => {
              setUploadOpen(false);
              if (activeSection === 'catalog') {
                onJumpOverview();
              } else {
                onJumpCatalog();
              }
            }}
            data-testid="owner-nav-catalog-mobile"
            className={`relative min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-xl transition-colors cursor-pointer active:scale-95 ${
              !uploadOpen
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {!uploadOpen && (
              <span className="absolute top-0 left-1/2 -translate-x-1/2 w-6 h-0.5 rounded-full bg-emerald-600 dark:bg-emerald-400" aria-hidden="true" />
            )}
            {activeSection === 'catalog' ? (
              <LayoutDashboard className="w-[18px] h-[18px] stroke-[2.1]" />
            ) : (
              <Package className="w-[18px] h-[18px] stroke-[2.1]" />
            )}
            <span className="text-[11px] font-semibold leading-none whitespace-nowrap">
              {activeSection === 'catalog' ? 'Overview' : 'Catalog'}
            </span>
          </button>

          {/* 2. Orders */}
          <button
            type="button"
            onClick={() => runAndClose(onOpenOrders)}
            data-testid="owner-nav-orders-mobile"
            className="relative min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-xl text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer active:scale-95"
          >
            <span className="relative inline-flex">
              <ShoppingBag className="w-[18px] h-[18px] stroke-[2.1]" />
              {pendingOrdersCount > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold tabular-nums leading-none flex items-center justify-center ring-2 ring-white dark:ring-slate-950">
                  {pendingOrdersCount > 99 ? '99+' : pendingOrdersCount}
                </span>
              )}
            </span>
            <span className="text-[11px] font-semibold leading-none whitespace-nowrap">Orders</span>
          </button>

          {/* 3. Insights */}
          <button
            type="button"
            onClick={() => runAndClose(onOpenInsights)}
            data-testid="owner-nav-insights-mobile"
            className="min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-xl text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer active:scale-95"
          >
            <BarChart3 className="w-[18px] h-[18px] stroke-[2.1]" />
            <span className="text-[11px] font-semibold leading-none whitespace-nowrap">Insights</span>
          </button>

          {/* 4. Primary Upload Action */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => setUploadOpen((prev) => !prev)}
              aria-expanded={uploadOpen}
              aria-label="Upload product options"
              data-testid="owner-nav-upload-mobile"
              className={`h-10 px-3.5 rounded-xl flex items-center justify-center gap-1 text-xs font-bold shadow-xs transition-colors cursor-pointer active:scale-95 whitespace-nowrap ${
                uploadOpen
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
            >
              <Plus
                className={`np-morph-icon-layer w-4 h-4 stroke-[2.5] shrink-0 ${
                  uploadOpen ? 'rotate-45 scale-105' : 'rotate-0 scale-100'
                }`}
                aria-hidden="true"
              />
              <span>Add</span>
            </button>
          </div>
        </div>
      </nav>

      {/* ================= DESKTOP FLOATING BOTTOM COMMAND DOCK (>= md) ================= */}
      <div
        ref={desktopDockRef}
        className="hidden md:flex fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex-col items-center"
      >
        {/* Desktop Upward Popover: Upload (Morphing Menu) */}
        {uploadOpen && (
          <div
            role="menu"
            data-testid="owner-desktop-upload-menu"
            className="np-menu-morph-up mb-2.5 w-64 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-700/90 shadow-2xl p-2 space-y-1 self-end"
          >
            <button
              type="button"
              role="menuitem"
              style={{ '--menu-idx': 0 } as React.CSSProperties}
              onClick={() => runAndClose(onOpenSingleUpload)}
              className="np-menu-morph-item w-full px-3 py-2 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/40 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/70 text-left flex items-center gap-2.5 cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 stroke-[2.4]" />
              <span className="min-w-0">
                <span className="block text-xs font-bold text-emerald-900 dark:text-emerald-200">Single Upload</span>
                <span className="block text-[11px] text-emerald-700/80 dark:text-emerald-400/80">One item with details</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              style={{ '--menu-idx': 1 } as React.CSSProperties}
              onClick={() => runAndClose(onOpenGroupUpload)}
              className="np-menu-morph-item w-full px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-left flex items-center gap-2.5 cursor-pointer transition-colors"
            >
              <Images className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">Group Upload</span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">Batch photos, shared info</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              style={{ '--menu-idx': 2 } as React.CSSProperties}
              onClick={() => runAndClose(onOpenComboUpload)}
              className="np-menu-morph-item w-full px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-left flex items-center gap-2.5 cursor-pointer transition-colors"
            >
              <Layers className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">Combo Upload</span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">Curated bundle set</span>
              </span>
            </button>
          </div>
        )}

        {/* Main Floating Desktop Bar */}
        <nav
          aria-label="Owner Hub workspace navigation"
          data-testid="owner-bottom-nav-desktop"
          className="flex items-center gap-1 p-1.5 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/90 dark:border-slate-700/90 shadow-xl shadow-slate-900/10 dark:shadow-black/45"
        >
          <button
            type="button"
            onClick={() => {
              setUploadOpen(false);
              onJumpOverview();
            }}
            data-testid="owner-nav-overview-desktop"
            className={`h-9 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeSection === 'overview' && !uploadOpen
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/80'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
            }`}
          >
            <LayoutDashboard className="w-3.5 h-3.5 shrink-0" />
            <span>Overview</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setUploadOpen(false);
              onJumpCatalog();
            }}
            data-testid="owner-nav-catalog-desktop"
            className={`h-9 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeSection === 'catalog' && !uploadOpen
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/80'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
            }`}
          >
            <Package className="w-3.5 h-3.5 shrink-0" />
            <span>Catalog</span>
          </button>

          <span className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5 shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={() => runAndClose(onOpenOrders)}
            data-testid="owner-nav-orders-desktop"
            className="h-9 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <ShoppingBag className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>Orders</span>
            {pendingOrdersCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-mono font-bold tabular-nums leading-none">
                {pendingOrdersCount > 99 ? '99+' : pendingOrdersCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => runAndClose(onOpenInsights)}
            data-testid="owner-nav-insights-desktop"
            className="h-9 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <BarChart3 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span>Insights</span>
          </button>

          <span className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5 shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={() => setUploadOpen((prev) => !prev)}
            aria-expanded={uploadOpen}
            aria-haspopup="menu"
            data-testid="owner-nav-upload-desktop"
            className={`h-9 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shadow-xs cursor-pointer active:scale-[0.98] transition-colors ${
              uploadOpen
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
            }`}
          >
            <Plus
              className={`np-morph-icon-layer w-3.5 h-3.5 stroke-[2.5] shrink-0 ${
                uploadOpen ? 'rotate-45 scale-105' : 'rotate-0 scale-100'
              }`}
              aria-hidden="true"
            />
            <span>Upload</span>
            <ChevronUp
              className={`np-morph-icon-layer w-3 h-3 shrink-0 ${
                uploadOpen ? 'rotate-180 opacity-90' : 'rotate-0 opacity-75'
              }`}
              aria-hidden="true"
            />
          </button>
        </nav>
      </div>
    </>
  );
};
