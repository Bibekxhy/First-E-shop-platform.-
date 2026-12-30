import React, { useEffect, useRef, useState } from 'react';
import { useStore } from '../context/StoreContext';
import {
  X,
  Download,
  AlertTriangle,
  Database,
  Package,
  ShoppingBag,
  CheckCircle2,
  Trash2,
  Upload,
  Timer
} from 'lucide-react';

const formatMB = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(bytes > 10 * 1024 * 1024 ? 0 : 1)} MB`;

// Animated progress bar with a percentage, shown while a backup is being built or restored
const ProgressBar: React.FC<{ progress: { done: number; total: number } | null; label: string; color: string; percentOnly?: boolean }> = ({ progress, label, color, percentOnly }) => {
  const known = Boolean(progress && progress.total > 0);
  const pct = known ? Math.min(99, Math.round((progress!.done / progress!.total) * 100)) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? pct : undefined} className="space-y-1">
      <style>{`@keyframes npStripes{from{background-position:0 0}to{background-position:28px 0}}@keyframes npSlide{0%{transform:translateX(-100%)}100%{transform:translateX(350%)}}`}</style>
      <div className="flex items-center justify-between text-[11px] font-extrabold text-slate-700 dark:text-slate-200">
        <span>{label}</span>
        <span className="font-mono tabular-nums">{known ? `${pct}%` : '…'}</span>
      </div>
      <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
        {known ? (
          <div
            className={`h-full rounded-full ${color} transition-[width] duration-300 ease-out`}
            style={{
              width: `${Math.max(pct, 4)}%`,
              backgroundImage: 'linear-gradient(45deg,rgba(255,255,255,.3) 25%,transparent 25%,transparent 50%,rgba(255,255,255,.3) 50%,rgba(255,255,255,.3) 75%,transparent 75%)',
              backgroundSize: '28px 28px',
              animation: 'npStripes .8s linear infinite'
            }}
          />
        ) : (
          <div className={`h-full w-1/3 rounded-full ${color}`} style={{ animation: 'npSlide 1.1s ease-in-out infinite' }} />
        )}
      </div>
      {known && !percentOnly && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {progress!.done} of {progress!.total} products
        </p>
      )}
    </div>
  );
};

const ownerHeaders = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try { const t = sessionStorage.getItem('np_session_token'); if (t) h['Authorization'] = `Bearer ${t}`; } catch { /* ignore */ }
  return h;
};

export const DataResetBackupModal: React.FC = () => {
  const {
    isDataResetModalOpen,
    setIsDataResetModalOpen,
    getShopDataResetPreview,
    exportShopDataBackup,
    restoreShopDataBackup,
    shrinkExistingPhotos,
    startShopDataResetTimer,
    cancelShopDataResetTimer,
    executeApprovedShopDataReset
  } = useStore();

  // Backup
  const [exportBusy, setExportBusy] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ done: number; total: number } | null>(null);
  const [exportResult, setExportResult] = useState<{
    ok: boolean;
    products?: number;
    photos?: number;
    missing?: number;
    bytes?: number;
    url?: string;
    fileName?: string;
  } | null>(null);
  const hasExportedBackup = Boolean(exportResult?.ok);

  // Restore
  const restoreInputRef = useRef<HTMLInputElement>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState<{ done: number; total: number } | null>(null);
  const [restoreMsg, setRestoreMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [restoreStage, setRestoreStage] = useState('Putting products back into the shop');
  const [pendingRestore, setPendingRestore] = useState<{ file: File } | null>(null);
  const [mismatch, setMismatch] = useState<{ text: string; error: string } | null>(null);

  // Shrink photos
  const [shrinkBusy, setShrinkBusy] = useState(false);
  const [shrinkMsg, setShrinkMsg] = useState<string | null>(null);

  // Delete all products (server-enforced countdown)
  const [resetCompleted, setResetCompleted] = useState<{ products: number; groups: number; photos: number } | null>(null);
  const [deleteEndsAt, setDeleteEndsAt] = useState<number | null>(null); // null = countdown not running
  const [now, setNow] = useState<number>(() => Date.now());
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const countdownRunning = deleteEndsAt !== null;
  const secondsLeft = deleteEndsAt === null ? 0 : Math.max(0, Math.ceil((deleteEndsAt - now) / 1000));
  const deleteReady = countdownRunning && now >= (deleteEndsAt as number);

  useEffect(() => {
    if (!countdownRunning) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [countdownRunning]);

  const deleteEndsAtRef = useRef<number | null>(deleteEndsAt);
  deleteEndsAtRef.current = deleteEndsAt;

  // Closing or unmounting the window always cancels a running delete countdown
  useEffect(() => {
    if (!isDataResetModalOpen && deleteEndsAt !== null) {
      setDeleteEndsAt(null);
      cancelShopDataResetTimer();
    }
  }, [isDataResetModalOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      if (deleteEndsAtRef.current !== null) {
        cancelShopDataResetTimer();
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isDataResetModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsDataResetModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDataResetModalOpen, setIsDataResetModalOpen]);

  if (!isDataResetModalOpen) return null;

  const preview = getShopDataResetPreview();

  const handleExport = async () => {
    setExportBusy(true);
    setExportResult(null);
    setExportProgress({ done: 0, total: preview.productItemsCount });
    const stats = await exportShopDataBackup((done, total) => setExportProgress({ done, total }));
    setExportBusy(false);
    setExportProgress(null);
    setExportResult(
      stats
        ? { ok: true, products: stats.products, photos: stats.photosEmbedded, missing: stats.photosMissing, bytes: stats.bytes, url: stats.url, fileName: stats.fileName }
        : { ok: false }
    );
  };

  // Pick a file -> show our own confirmation panel. (Browser pop-up boxes such as confirm() are silently
  // blocked inside preview frames and on some phones, which made "restore" look like it did nothing.)
  const handleRestoreFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRestoreMsg(null);
    setPendingRestore({ file });
    setMismatch(null);
  };

  // Emailed / customers-and-orders backup: adds missing customers and pending orders, keeps everything else
  const runPeopleRestore = async (data: any) => {
    setRestoreBusy(true);
    setRestoreMsg(null);
    const steps: Array<[string, number]> = [['Reading the backup file', 15], ['Checking customers and orders', 40]];
    for (const [l, p] of steps) { setRestoreStage(l); setRestoreProgress({ done: p, total: 100 }); await new Promise((r) => setTimeout(r, 350)); }
    setRestoreStage('Adding missing customers and orders to the shop');
    setRestoreProgress({ done: 70, total: 100 });
    let out: { ok: boolean; text: string };
    try {
      const r = await fetch('/api/owner/backup/restore-people', { method: 'POST', headers: ownerHeaders(), credentials: 'include', body: JSON.stringify({ backup: data }) });
      const j = await r.json().catch(() => ({} as any));
      out = r.ok && j.ok
        ? { ok: true, text: `Done: ${j.customersAdded} customers and ${j.ordersAdded} orders${j.salesAdded ? ` and ${j.salesAdded} sales records` : ''} added back. ${j.customersSkipped + j.ordersSkipped} already in the shop were left as they are. Products and settings were not changed.` }
        : { ok: false, text: j.error || `Server answered with error ${r.status}.` };
    } catch { out = { ok: false, text: 'No internet connection to the shop server.' }; }
    setRestoreProgress({ done: 100, total: 100 });
    await new Promise((r) => setTimeout(r, 300));
    setRestoreBusy(false);
    setRestoreProgress(null);
    setRestoreMsg(out);
  };

  const runRestore = async (text: string, ignoreChecksumMismatch = false) => {
    try {
      const d = JSON.parse(text);
      if (d && d.kind === 'shop-backup') { await runPeopleRestore(d); return; }
    } catch { /* not JSON: the normal restore reports it */ }
    setRestoreBusy(true);
    setRestoreMsg(null);
    setRestoreProgress(null);
    setRestoreStage('Putting products back into the shop');
    let res;
    try {
      res = await restoreShopDataBackup(text, undefined, {
        ...(ignoreChecksumMismatch ? { ignoreChecksumMismatch: true } : {}),
        onStage: (label, percent) => { setRestoreStage(label); setRestoreProgress({ done: percent, total: 100 }); }
      });
    } catch (err: any) {
      res = { success: false, error: `Restore stopped: ${err?.message || err}` };
    }
    setRestoreBusy(false);
    setRestoreProgress(null);
    if (!res.success && res.needsConfirm) {
      setMismatch({ text, error: res.error || 'This file looks damaged or was edited.' });
      return;
    }
    if (!res.success) {
      setRestoreMsg({ ok: false, text: res.error || 'Restore failed.' });
      return;
    }
    const n = res.counts?.products ?? 0;
    let msg = `Restored ${n} products. `;
    msg += res.verified
      ? 'Checked: every name and price matches the backup.'
      : 'Could not double-check the result yet. Please look at your product list.';
    if (res.localOnly) msg += ' (Server not reachable: restored on this device only.)';
    if (res.photosMissing) msg += ` Warning: ${res.photosMissing} photos were already missing when this backup was made.`;
    setRestoreMsg({ ok: true, text: msg });
  };

  const confirmRestore = () => {
    const file = pendingRestore?.file;
    setPendingRestore(null);
    if (!file) return;
    setRestoreBusy(true);
    setRestoreProgress(null);
    setRestoreStage(`Reading ${file.name}`);
    const reader = new FileReader();
    reader.onload = () => runRestore(String(reader.result || ''));
    reader.onerror = () => {
      setRestoreBusy(false);
      setRestoreMsg({ ok: false, text: 'The file could not be read.' });
    };
    reader.readAsText(file);
  };

  const handleShrinkPhotos = async () => {
    setShrinkBusy(true);
    setShrinkMsg(null);
    try {
      const r = await shrinkExistingPhotos();
      setShrinkMsg(
        r.count === 0
          ? 'All photos are already small. Nothing to do.'
          : `Shrunk ${r.count} photos from ${r.beforeKB} KB to ${r.afterKB} KB.`
      );
    } catch {
      setShrinkMsg('Could not shrink the photos. Please try again.');
    } finally {
      setShrinkBusy(false);
    }
  };

  const handleStartDelete = async () => {
    setDeleteError(null);
    setDeleteBusy(true);
    const r = await startShopDataResetTimer();
    setDeleteBusy(false);
    if (!r.ok) {
      setDeleteError(r.error || 'Could not start the timer.');
      return;
    }
    // Counting starts when the server's answer arrives, so the server clock is always at least as far along
    const t = Date.now();
    setNow(t);
    setDeleteEndsAt(t + r.requiredSeconds * 1000);
  };

  const handleCancelDelete = () => {
    setDeleteEndsAt(null);
    setDeleteError(null);
    cancelShopDataResetTimer();
  };

  const handleExecuteReset = async () => {
    setDeleteBusy(true);
    setDeleteError(null);
    const result = await executeApprovedShopDataReset();
    setDeleteBusy(false);
    setDeleteEndsAt(null);
    if (result.success) {
      setResetCompleted(result.deletedCount);
    } else {
      setDeleteError(result.error || 'Delete failed. Nothing was deleted.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Backup and Data Reset"
      onClick={() => setIsDataResetModalOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-w-lg w-full bg-white dark:bg-slate-900 rounded-2xl overflow-hidden shadow-2xl flex flex-col p-4 sm:p-5 cursor-default max-h-[92vh] border border-slate-200 dark:border-slate-800"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Database size={20} />
            </div>
            <div>
              <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                Shop Data Inspection &amp; Backup
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Data reset safeguards and full JSON snapshot export
              </p>
            </div>
          </div>
          <button
            onClick={() => setIsDataResetModalOpen(false)}
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content Body */}
        <div className="overflow-y-auto py-3 space-y-3.5 text-xs">
          {/* STEP 1: Backup Export */}
          <div className="p-3 bg-blue-50 dark:bg-blue-950/40 rounded-xl border border-blue-200 dark:border-blue-900 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Download size={16} className="text-blue-600 dark:text-blue-400" />
                <span className="font-bold text-blue-900 dark:text-blue-200 text-xs sm:text-sm">
                  Step 1: Download Backup
                </span>
              </div>
              {hasExportedBackup && (
                <span className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-100 dark:bg-emerald-950/60 px-2 py-0.5 rounded-full">
                  <CheckCircle2 size={12} /> Backup Created
                </span>
              )}
            </div>
            <p className="text-[11px] text-blue-800 dark:text-blue-300">
              Saves one JSON file with all {preview.productItemsCount} products (names, prices, sizes, photos), plus orders and settings. Keep this file safe: it is the only way to get deleted products back.
            </p>
            <button
              type="button"
              onClick={handleExport}
              disabled={exportBusy}
              className="w-full py-2 px-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold rounded-lg flex items-center justify-center gap-2 cursor-pointer shadow-xs active:scale-98 transition-all"
            >
              <Download size={14} />
              <span>
                {exportBusy ? 'Preparing backup…' : 'Download Backup JSON File'}
              </span>
            </button>
            {exportBusy && <ProgressBar progress={exportProgress} label="Packing your shop into the backup file" color="bg-blue-600" />}
            {exportResult?.ok && (
              <div className="space-y-1.5">
                <p className={`text-[11px] font-bold ${exportResult.missing ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300'}`}>
                  Backup file created: {exportResult.products} products and {exportResult.photos} photos ({formatMB(exportResult.bytes || 0)}).
                  {exportResult.missing
                    ? ` Warning: ${exportResult.missing} photos could not be read from the server and are NOT in this file.`
                    : ' All photos are inside the file.'}
                </p>
                {/* Some browsers and preview frames silently block automatic downloads, so a manual link is always shown */}
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Check your Downloads folder. If no file appeared, the browser blocked it:{' '}
                  {exportResult.url && (
                    <a
                      href={exportResult.url}
                      download={exportResult.fileName}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold underline text-blue-700 dark:text-blue-400"
                    >
                      tap here to save the file
                    </a>
                  )}
                  {typeof window !== 'undefined' && window.self !== window.top && (
                    <>
                      {' '}or{' '}
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bold underline text-blue-700 dark:text-blue-400"
                      >
                        open the shop in its own browser tab
                      </a>{' '}
                      and export again (downloads are usually blocked inside a preview frame).
                    </>
                  )}
                </p>
              </div>
            )}
            {exportResult && !exportResult.ok && (
              <p className="text-[11px] font-bold text-red-600 dark:text-red-400">
                The backup could not be created. Please try again before deleting anything.
              </p>
            )}
          </div>

          {/* Restore products from a backup file */}
          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl border border-emerald-200 dark:border-emerald-900 space-y-2">
            <div className="flex items-center gap-2">
              <Upload size={16} className="text-emerald-600 dark:text-emerald-400" />
              <span className="font-bold text-emerald-900 dark:text-emerald-200 text-xs sm:text-sm">
                Restore Products from Backup File
              </span>
            </div>
            <p className="text-[11px] text-emerald-800 dark:text-emerald-300">
              Choose the JSON file you downloaded. Every product comes back with the same name, price, sizes and photos, on all devices. Also accepts the emailed customers/orders backup: it adds missing customers and pending orders without deleting anything.
            </p>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleRestoreFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              disabled={restoreBusy}
              className="w-full py-2 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold rounded-lg flex items-center justify-center gap-2 cursor-pointer shadow-xs active:scale-98 transition-all"
            >
              <Upload size={14} />
              <span>
                {restoreBusy ? 'Restoring…' : 'Choose Backup File to Restore'}
              </span>
            </button>
            {pendingRestore && !restoreBusy && (
              <div className="p-2.5 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 space-y-2">
                <p className="text-[11px] font-bold text-amber-900 dark:text-amber-200">
                  Restore from "{pendingRestore.file.name}" ({formatMB(pendingRestore.file.size)})? A product backup replaces your current products. An emailed customers/orders backup only adds missing customers and pending orders; nothing is deleted.
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={confirmRestore} className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg cursor-pointer">
                    Yes, restore
                  </button>
                  <button type="button" onClick={() => setPendingRestore(null)} className="flex-1 py-1.5 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold rounded-lg cursor-pointer">
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {mismatch && !restoreBusy && (
              <div className="p-2.5 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 dark:border-red-800 space-y-2">
                <p className="text-[11px] font-bold text-red-800 dark:text-red-200">{mismatch.error} Restore it anyway?</p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => { const t = mismatch.text; setMismatch(null); runRestore(t, true); }} className="flex-1 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg cursor-pointer">
                    Restore anyway
                  </button>
                  <button type="button" onClick={() => setMismatch(null)} className="flex-1 py-1.5 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold rounded-lg cursor-pointer">
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {restoreBusy && <ProgressBar progress={restoreProgress} label={restoreStage} color="bg-emerald-600" percentOnly />}
            {restoreMsg && (
              <p className={`text-[11px] font-bold ${restoreMsg.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'}`}>
                {restoreMsg.text}
              </p>
            )}
          </div>

          {/* Shrink photos uploaded before automatic shrinking existed */}
          <div className="p-3 bg-violet-50 dark:bg-violet-950/30 rounded-xl border border-violet-200 dark:border-violet-900 space-y-2">
            <span className="font-bold text-violet-900 dark:text-violet-200 text-xs sm:text-sm">
              Shrink Existing Photos
            </span>
            <p className="text-[11px] text-violet-800 dark:text-violet-300">
              Makes large old photos small so the shop loads faster and never runs out of storage. Photos still look sharp.
            </p>
            <button
              type="button"
              onClick={handleShrinkPhotos}
              disabled={shrinkBusy}
              className="w-full py-2 px-3 bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white font-bold rounded-lg flex items-center justify-center gap-2 cursor-pointer shadow-xs active:scale-98 transition-all"
            >
              <span>{shrinkBusy ? 'Shrinking photos...' : 'Shrink All Photos Now'}</span>
            </button>
            {shrinkMsg && (
              <p className="text-[11px] font-bold text-violet-700 dark:text-violet-300">{shrinkMsg}</p>
            )}
          </div>

          {/* What will be deleted */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
              What "Delete All Products" removes
            </span>

            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
                <div className="p-1.5 rounded-lg bg-teal-100 dark:bg-teal-900/40 text-teal-600 dark:text-teal-400">
                  <Package size={16} />
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Products, groups &amp; photos</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white font-mono">
                    {preview.productItemsCount} items / {preview.productGroupsCount} groups
                  </div>
                </div>
              </div>

              <div className="p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
                <div className="p-1.5 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400">
                  <ShoppingBag size={16} />
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Orders (kept)</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white font-mono">
                    {preview.ordersCount} orders
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Protected systems (never deleted) */}
          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl border border-emerald-200 dark:border-emerald-900 space-y-1.5">
            <span className="font-bold text-emerald-900 dark:text-emerald-200 text-xs flex items-center gap-1.5">
              <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" />
              Not deleted
            </span>
            <ul className="text-[11px] text-emerald-800 dark:text-emerald-300 space-y-0.5 list-disc list-inside">
              <li>Orders and customers (photos shown inside old orders are kept too)</li>
              <li>Owner account, passwords and passkeys</li>
              <li>Store settings, logo, banner, discount and theme</li>
              <li>Category titles and custom tiles</li>
            </ul>
          </div>

          {/* Delete all products */}
          {resetCompleted ? (
            <div className="p-3 bg-emerald-100 dark:bg-emerald-900/60 rounded-xl border border-emerald-300 dark:border-emerald-700 text-center space-y-1">
              <CheckCircle2 size={24} className="text-emerald-600 dark:text-emerald-400 mx-auto" />
              <div className="font-bold text-xs text-emerald-900 dark:text-emerald-100">
                All products deleted permanently
              </div>
              <p className="text-[11px] text-emerald-800 dark:text-emerald-200">
                Deleted {resetCompleted.products} products ({resetCompleted.groups} groups) and {resetCompleted.photos} photo files from the server. To bring them back, use "Restore Products from Backup File".
              </p>
            </div>
          ) : (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/40 rounded-xl border border-amber-300 dark:border-amber-800 space-y-2">
              <div className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300 font-bold text-xs">
                <AlertTriangle size={15} />
                <span>Step 2: Delete All Products</span>
              </div>
              <p className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                Deletes every product and its photos for good, on every device. This cannot be undone except by restoring a backup file. A 60-second timer must finish first.
              </p>
              {!hasExportedBackup && preview.productItemsCount > 0 && (
                <p className="text-[11px] font-bold text-red-700 dark:text-red-300">
                  You have not downloaded a backup in this window yet. Do Step 1 first, or the products will be lost.
                </p>
              )}

              {hasExportedBackup && exportResult?.missing ? (
                <p className="text-[11px] font-bold text-red-700 dark:text-red-300">
                  Your backup is missing {exportResult.missing} photos. Deleting now would lose those photos for good.
                </p>
              ) : null}

              {!countdownRunning ? (
                <button
                  type="button"
                  onClick={handleStartDelete}
                  disabled={deleteBusy || preview.productItemsCount === 0}
                  className="w-full py-2 px-3 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-bold rounded-lg text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Trash2 size={13} />
                  <span>{preview.productItemsCount === 0 ? 'No products to delete' : 'Delete All Products (starts 60-second timer)'}</span>
                </button>
              ) : (
                <div className="p-2.5 bg-red-100 dark:bg-red-950/80 rounded-lg border border-red-300 dark:border-red-800 space-y-2">
                  <p className="text-[11px] font-bold text-red-800 dark:text-red-200 text-center">
                    {deleteReady
                      ? `Ready. This will permanently delete ${preview.productItemsCount} products and their photos.`
                      : `Please wait... you can still cancel. Delete unlocks in ${secondsLeft}s.`}
                  </p>
                  {!deleteReady && (
                    <div className="flex items-center justify-center gap-1.5 text-red-700 dark:text-red-300 font-mono font-bold text-lg">
                      <Timer size={16} />
                      <span>{secondsLeft}s</span>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleCancelDelete}
                      className="flex-1 py-1.5 bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold rounded text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleExecuteReset}
                      disabled={!deleteReady || deleteBusy}
                      className="flex-1 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold rounded text-xs cursor-pointer shadow-xs"
                    >
                      {deleteBusy ? 'Deleting...' : deleteReady ? 'Delete Forever' : `Locked (${secondsLeft}s)`}
                    </button>
                  </div>
                </div>
              )}
              {deleteError && (
                <p className="text-[11px] font-bold text-red-700 dark:text-red-300">{deleteError}</p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end">
          <button
            type="button"
            onClick={() => setIsDataResetModalOpen(false)}
            className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold rounded-lg cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
