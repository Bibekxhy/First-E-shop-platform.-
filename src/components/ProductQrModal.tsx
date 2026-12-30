import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Copy, Download, Printer, Check } from 'lucide-react';
import { makeQr } from '../utils/qrcode';
import { productShareLink } from '../utils/shareProduct';
import { useStore } from '../context/StoreContext';

const svgText = (m: boolean[][], quiet = 4): string => {
  const n = m.length, t = n + quiet * 2;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t} ${t}" shape-rendering="crispEdges"><rect width="${t}" height="${t}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
};

/** Owner: a QR code that opens the clean product page (/product/<slug>) for sharing offline or printing for the shop. */
export const ProductQrModal: React.FC<{
  product: { id: string; name: string; code?: string; slug?: string; slugSourceName?: string; createdAt?: string };
  onClose: () => void;
}> = ({ product, onClose }) => {
  const { groups } = useStore();
  const allProducts = useMemo(() => groups.flatMap((g) => g.items || []), [groups]);
  const url = productShareLink(product, allProducts);
  const [copied, setCopied] = useState(false);
  const qr = useMemo(() => { try { return makeQr(url); } catch { return null; } }, [url]);
  const svg = useMemo(() => (qr ? svgText(qr) : ''), [qr]);
  const svgDataUrl = useMemo(() => (svg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) : ''), [svg]);
  const fileBase = `qr-${(product.code || product.name || product.id).toString().replace(/[^\w-]+/g, '-').slice(0, 40)}`;

  useEffect(() => {
    const cleanup = () => document.body.classList.remove('np-qr-printing');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('afterprint', cleanup);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cleanup();
      window.removeEventListener('afterprint', cleanup);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); window.setTimeout(() => setCopied(false), 1800); } catch { /* ignore */ } };
  const download = () => {
    if (!svgDataUrl) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 1024;
      const g = c.getContext('2d'); if (!g) return;
      g.fillStyle = '#fff'; g.fillRect(0, 0, 1024, 1024); g.imageSmoothingEnabled = false; g.drawImage(img, 0, 0, 1024, 1024);
      c.toBlob((b) => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${fileBase}.png`; a.click(); window.setTimeout(() => URL.revokeObjectURL(a.href), 4000); });
    };
    img.src = svgDataUrl;
  };
  const print = () => {
    if (!svgDataUrl) return;
    document.body.classList.add('np-qr-printing');
    window.setTimeout(() => {
      try { window.print(); } catch { /* ignore */ }
      window.setTimeout(() => document.body.classList.remove('np-qr-printing'), 1500);
    }, 50);
  };

  return (
    <>
      {createPortal(
        <div className="fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
          <div role="dialog" aria-modal="true" aria-label={`QR code for ${product.name}`} data-testid="qr-modal"
            className="w-full max-w-xs bg-white dark:bg-slate-900 rounded-2xl p-4 space-y-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-black text-slate-900 dark:text-white break-words">{product.name}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Scan to open this product</p>
              </div>
              <button type="button" aria-label="Close" onClick={onClose} className="p-1.5 -m-1 text-slate-500 cursor-pointer"><X size={18} /></button>
            </div>
            {qr && svgDataUrl ? (
              <div className="mx-auto w-full max-w-[260px] rounded-xl overflow-hidden border border-slate-200 bg-white">
                <img loading="lazy" decoding="async" src={svgDataUrl} alt={`QR code for ${product.name}`} className="block w-full h-auto" />
              </div>
            ) : <p className="text-xs font-bold text-rose-700">Could not make a QR code for this link.</p>}
            <p className="text-[11px] text-slate-500 dark:text-slate-400 break-all">{url}</p>
            <div className="grid grid-cols-3 gap-2">
              <button type="button" onClick={copy} className="min-h-11 rounded-xl border border-slate-300 dark:border-slate-600 text-[11px] font-bold text-slate-800 dark:text-slate-100 flex flex-col items-center justify-center gap-0.5 cursor-pointer">
                {copied ? <Check size={15} className="text-emerald-600" /> : <Copy size={15} />}{copied ? 'Copied' : 'Copy link'}
              </button>
              <button type="button" disabled={!qr} onClick={download} className="min-h-11 rounded-xl border border-slate-300 dark:border-slate-600 text-[11px] font-bold text-slate-800 dark:text-slate-100 flex flex-col items-center justify-center gap-0.5 cursor-pointer"><Download size={15} />Save image</button>
              <button type="button" disabled={!qr} onClick={print} className="min-h-11 rounded-xl bg-sky-600 text-white text-[11px] font-bold flex flex-col items-center justify-center gap-0.5 cursor-pointer"><Printer size={15} />Print</button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {qr && svgDataUrl && createPortal(
        <div id="np-qr-print-sheet" aria-hidden="true">
          <img loading="lazy" decoding="async" src={svgDataUrl} alt={`QR code for ${product.name}`} className="w-[340px] max-w-[80vmin] h-auto mb-4" />
          <h1 className="text-xl font-bold text-slate-900 mb-1">{product.name}</h1>
          <p className="text-xs text-slate-600 break-all max-w-md">{url}</p>
        </div>,
        document.body
      )}
    </>
  );
};
