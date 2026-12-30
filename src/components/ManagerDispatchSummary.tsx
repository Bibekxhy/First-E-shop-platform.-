import React, { useMemo } from 'react';
import { Banknote, Check, ChevronDown, Copy, Phone, Truck, Wallet } from 'lucide-react';
import { summarizeBatchPayment, type OrderBatch } from '../utils/orderBatch';
import { telHref } from '../utils/dispatchLinks';

export interface WaitTimeMeta {
  label: string;
  shortLabel: string;
  minutes: number;
  urgency: 'normal' | 'warn' | 'overdue';
  urgencyLabel: string;
}

export function formatOrderWaitTime(
  isoString: string | undefined,
  nowMs: number,
  isAwaitingAccept: boolean
): WaitTimeMeta {
  const ts = isoString ? Date.parse(isoString) : NaN;
  if (!Number.isFinite(ts)) {
    return { label: '—', shortLabel: '—', minutes: 0, urgency: 'normal', urgencyLabel: '' };
  }
  const diffMin = Math.max(0, Math.floor((nowMs - ts) / 60_000));
  let label: string;
  let shortLabel: string;
  if (diffMin < 1) {
    label = 'Just now';
    shortLabel = 'Now';
  } else if (diffMin < 60) {
    label = `${diffMin}m ago`;
    shortLabel = `${diffMin}m`;
  } else if (diffMin < 24 * 60) {
    const hrs = Math.floor(diffMin / 60);
    const rem = diffMin % 60;
    label = rem > 0 && hrs < 6 ? `${hrs}h ${rem}m ago` : `${hrs}h ago`;
    shortLabel = `${hrs}h`;
  } else {
    const days = Math.floor(diffMin / (24 * 60));
    label = `${days}d ago`;
    shortLabel = `${days}d`;
  }

  let urgency: 'normal' | 'warn' | 'overdue' = 'normal';
  let urgencyLabel = '';
  if (isAwaitingAccept) {
    if (diffMin >= 90) {
      urgency = 'overdue';
      urgencyLabel = 'Overdue';
    } else if (diffMin >= 30) {
      urgency = 'warn';
      urgencyLabel = 'Waiting';
    }
  }
  return { label, shortLabel, minutes: diffMin, urgency, urgencyLabel };
}

export interface RiderCodRow {
  phone: string;
  outCount: number;
  outCod: number;
  deliveredTodayCount: number;
  deliveredTodayCod: number;
}

export interface ShiftCodSummary {
  outWithRidersCount: number;
  outWithRidersCod: number;
  collectedTodayCount: number;
  collectedTodayCod: number;
  onlinePaidToday: number;
  awaitingPackCod: number;
  awaitingPackCount: number;
  riders: RiderCodRow[];
}

function isSameLocalDay(isoString: string | undefined, nowMs: number): boolean {
  if (!isoString) return false;
  const ts = Date.parse(isoString);
  if (!Number.isFinite(ts)) return false;
  const a = new Date(ts);
  const b = new Date(nowMs);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function batchCashToCollect(batch: OrderBatch): { codAmount: number; onlinePaid: number } {
  const pay = summarizeBatchPayment(batch.orders);
  const onlinePaid = Math.max(0, Number(pay.paidAmount) || 0);
  if (pay.allPaid) return { codAmount: 0, onlinePaid };
  const codAmount = Math.max(0, (Number(batch.toPay) || 0) - onlinePaid);
  return { codAmount, onlinePaid };
}

export function computeShiftCodSummary(batches: OrderBatch[], nowMs: number): ShiftCodSummary {
  let outWithRidersCount = 0;
  let outWithRidersCod = 0;
  let collectedTodayCount = 0;
  let collectedTodayCod = 0;
  let onlinePaidToday = 0;
  let awaitingPackCod = 0;
  let awaitingPackCount = 0;

  const riderMap = new Map<string, RiderCodRow>();
  const ensureRider = (phone: string): RiderCodRow => {
    let row = riderMap.get(phone);
    if (!row) {
      row = {
        phone,
        outCount: 0,
        outCod: 0,
        deliveredTodayCount: 0,
        deliveredTodayCod: 0
      };
      riderMap.set(phone, row);
    }
    return row;
  };

  for (const batch of batches) {
    const { codAmount, onlinePaid } = batchCashToCollect(batch);

    if (batch.status === 'accepted') {
      awaitingPackCount += 1;
      awaitingPackCod += codAmount;
      if (onlinePaid > 0 && isSameLocalDay(batch.latestCreatedAt, nowMs)) {
        onlinePaidToday += onlinePaid;
      }
      continue;
    }

    if (batch.status === 'out_for_delivery') {
      outWithRidersCount += 1;
      outWithRidersCod += codAmount;
      if (onlinePaid > 0 && isSameLocalDay(batch.latestCreatedAt, nowMs)) {
        onlinePaidToday += onlinePaid;
      }
      const riderPhone = (batch.assignedRider || '').trim() || 'Unassigned';
      const r = ensureRider(riderPhone);
      r.outCount += 1;
      r.outCod += codAmount;
      continue;
    }

    if (batch.status === 'completed') {
      const doneIso =
        batch.leadOrder.completedAt ||
        batch.leadOrder.updatedAt ||
        batch.latestCreatedAt;
      if (isSameLocalDay(doneIso, nowMs)) {
        collectedTodayCount += 1;
        collectedTodayCod += codAmount;
        onlinePaidToday += onlinePaid;
        const riderPhone = (batch.assignedRider || '').trim();
        if (riderPhone) {
          const r = ensureRider(riderPhone);
          r.deliveredTodayCount += 1;
          r.deliveredTodayCod += codAmount;
        }
      }
    }
  }

  const riders = Array.from(riderMap.values()).sort(
    (a, b) =>
      b.outCount - a.outCount ||
      b.outCod - a.outCod ||
      b.deliveredTodayCod - a.deliveredTodayCod ||
      a.phone.localeCompare(b.phone)
  );

  return {
    outWithRidersCount,
    outWithRidersCod,
    collectedTodayCount,
    collectedTodayCod,
    onlinePaidToday,
    awaitingPackCod,
    awaitingPackCount,
    riders
  };
}

interface ManagerDispatchSummaryProps {
  batches: OrderBatch[];
  nowMs: number;
  expanded: boolean;
  onToggle: () => void;
  copiedField: string | null;
  onCopy: (key: string, text: string) => void;
  onFilterRider: (riderPhone: string) => void;
}

export const ManagerDispatchSummary: React.FC<ManagerDispatchSummaryProps> = ({
  batches,
  nowMs,
  expanded,
  onToggle,
  copiedField,
  onCopy,
  onFilterRider
}) => {
  const summary = useMemo(() => computeShiftCodSummary(batches, nowMs), [batches, nowMs]);

  return (
    <div
      className="pt-3 border-t border-slate-100 dark:border-slate-800/90"
      data-testid="mgr-cod-summary"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums min-w-0">
          <div className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-slate-500 dark:text-slate-400 font-medium">Out with riders</span>
            <span className="font-mono font-bold text-sky-700 dark:text-sky-300">
              Rs. {summary.outWithRidersCod.toLocaleString()}
            </span>
            <span className="text-slate-400 dark:text-slate-500 font-mono">
              ({summary.outWithRidersCount})
            </span>
          </div>
          <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
            ·
          </span>
          <div className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-slate-500 dark:text-slate-400 font-medium">COD collected today</span>
            <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
              Rs. {summary.collectedTodayCod.toLocaleString()}
            </span>
            <span className="text-slate-400 dark:text-slate-500 font-mono">
              ({summary.collectedTodayCount})
            </span>
          </div>
          {summary.onlinePaidToday > 0 && (
            <>
              <span className="hidden md:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <div className="hidden md:inline-flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="text-slate-500 dark:text-slate-400 font-medium">Online paid today</span>
                <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                  Rs. {summary.onlinePaidToday.toLocaleString()}
                </span>
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          data-testid="mgr-cod-toggle"
          className="min-h-8 px-2.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
        >
          <Wallet size={13} className="text-sky-600 dark:text-sky-400 shrink-0" />
          <span>{expanded ? 'Hide rider sheet' : 'Rider & COD sheet'}</span>
          <ChevronDown
            size={13}
            className={`text-slate-400 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
          />
        </button>
      </div>

      {expanded && (
        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-3">
          {/* Flat 3-column tabular KPI row (no nested cards) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0 sm:divide-x sm:divide-slate-200/80 dark:sm:divide-slate-800">
            <div className="sm:pr-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Ready / Packing COD
              </p>
              <p className="text-base font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                Rs. {summary.awaitingPackCod.toLocaleString()}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {summary.awaitingPackCount} active {summary.awaitingPackCount === 1 ? 'batch' : 'batches'} at desk
              </p>
            </div>

            <div className="sm:px-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Cash Out With Riders
              </p>
              <p className="text-base font-extrabold font-mono tabular-nums text-sky-700 dark:text-sky-300 mt-0.5">
                Rs. {summary.outWithRidersCod.toLocaleString()}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {summary.outWithRidersCount} on the way now
              </p>
            </div>

            <div className="sm:pl-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Collected Today (COD + Online)
              </p>
              <p className="text-base font-extrabold font-mono tabular-nums text-emerald-700 dark:text-emerald-300 mt-0.5">
                Rs. {(summary.collectedTodayCod + summary.onlinePaidToday).toLocaleString()}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                COD Rs. {summary.collectedTodayCod.toLocaleString()} · Online Rs. {summary.onlinePaidToday.toLocaleString()}
              </p>
            </div>
          </div>

          {/* Per-rider reconciliation table */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                <Banknote size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Rider Cash Reconciliation</span>
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500">
                Tap a rider to filter their orders
              </span>
            </div>

            {summary.riders.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                No rider dispatches or deliveries recorded today yet. Assign a rider when moving a packing order to On the Way.
              </p>
            ) : (
              <div className="overflow-x-auto -mx-1 px-1">
                <table className="w-full text-xs border-collapse min-w-[460px]">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold">
                      <th className="py-1.5 pr-3 text-left font-semibold">Rider</th>
                      <th className="py-1.5 px-2 text-right font-semibold">Out Now</th>
                      <th className="py-1.5 px-2 text-right font-semibold">COD Out</th>
                      <th className="py-1.5 px-2 text-right font-semibold">Done Today</th>
                      <th className="py-1.5 pl-2 text-right font-semibold">COD Collected</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {summary.riders.map((rider) => {
                      const isAssignable = rider.phone !== 'Unassigned';
                      const copyKey = `rider-sum-${rider.phone}`;
                      return (
                        <tr
                          key={rider.phone}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                        >
                          <td className="py-2 pr-3">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => isAssignable && onFilterRider(rider.phone)}
                                disabled={!isAssignable}
                                className="font-mono font-bold text-slate-900 dark:text-white hover:text-sky-700 dark:hover:text-sky-300 inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-default whitespace-nowrap"
                                title={isAssignable ? `Filter orders for rider ${rider.phone}` : undefined}
                              >
                                <Truck size={12} className="text-sky-600 dark:text-sky-400 shrink-0" />
                                <span>{rider.phone}</span>
                              </button>
                              {isAssignable && (
                                <span className="inline-flex items-center gap-1">
                                  <a
                                    href={telHref(rider.phone)}
                                    aria-label={`Call rider ${rider.phone}`}
                                    title="Call rider"
                                    className="p-1 rounded text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                                  >
                                    <Phone size={11} />
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => onCopy(copyKey, rider.phone)}
                                    aria-label={`Copy rider ${rider.phone}`}
                                    title="Copy rider phone"
                                    className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer transition-colors"
                                  >
                                    {copiedField === copyKey ? (
                                      <Check size={11} className="text-emerald-600" />
                                    ) : (
                                      <Copy size={11} />
                                    )}
                                  </button>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {rider.outCount}
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-bold tabular-nums text-sky-700 dark:text-sky-300">
                            Rs. {rider.outCod.toLocaleString()}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {rider.deliveredTodayCount}
                          </td>
                          <td className="py-2 pl-2 text-right font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                            Rs. {rider.deliveredTodayCod.toLocaleString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
