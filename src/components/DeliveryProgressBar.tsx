import React, { useEffect, useRef, useState } from 'react';
import { XCircle, RotateCcw, Check } from 'lucide-react';
import type { CustomerOrder, OrderStatus } from '../types/store';
import { orderStatusInfo } from '../utils/orderStatus';

export interface DeliveryProgressBarProps {
  status: OrderStatus | string | undefined;
  assignedRider?: string;
  /** The order is accepted and the shop is packing it (the order's packingAt marker is set). */
  packing?: boolean;
  /** The order(s) shown: gives the time of each step. Optional: without it the steps show no times. */
  orders?: Array<Pick<CustomerOrder, 'createdAt' | 'acceptedAt' | 'packingAt' | 'dispatchedAt' | 'completedAt'>>;
  /** 'dots' = the small row on an order box, 'journey' = the full list for staff, 'customer' = the full list in plain words. compact = dots. */
  variant?: 'dots' | 'journey' | 'customer';
  compact?: boolean;
  className?: string;
}

interface StageMeta {
  key: 'placed' | 'accepted' | 'packing' | 'out_for_delivery' | 'completed';
  label: string;
  percent: number;
}

const DELIVERY_STAGES: StageMeta[] = [
  { key: 'placed', label: 'Placed', percent: 20 },
  { key: 'accepted', label: 'Accepted', percent: 40 },
  { key: 'packing', label: 'Packing', percent: 60 },
  { key: 'out_for_delivery', label: 'On the Way', percent: 80 },
  { key: 'completed', label: 'Delivered', percent: 100 },
];

const getStageIndex = (status: string | undefined, packing = false): number => {
  if (status === 'completed') return 4;
  if (status === 'out_for_delivery') return 3;
  if (status === 'accepted') return packing ? 2 : 1;
  return 0;
};

// one colour per step, the same in the manager hub, the customer's bag and the app
const STAGE_STYLE = [
  { bg: 'bg-amber-500', ring: 'ring-amber-400/30', halo: 'border-amber-400/60', text: 'text-amber-700 dark:text-amber-300', border: 'border-amber-500', line: 'bg-amber-500' },
  { bg: 'bg-teal-500', ring: 'ring-teal-400/30', halo: 'border-teal-400/60', text: 'text-teal-700 dark:text-teal-300', border: 'border-teal-500', line: 'bg-teal-500' },
  { bg: 'bg-indigo-500', ring: 'ring-indigo-400/30', halo: 'border-indigo-400/60', text: 'text-indigo-700 dark:text-indigo-300', border: 'border-indigo-500', line: 'bg-indigo-500' },
  { bg: 'bg-sky-500', ring: 'ring-sky-400/30', halo: 'border-sky-400/60', text: 'text-sky-700 dark:text-sky-300', border: 'border-sky-500', line: 'bg-sky-500' },
  { bg: 'bg-emerald-500', ring: 'ring-emerald-400/30', halo: 'border-emerald-400/60', text: 'text-emerald-700 dark:text-emerald-300', border: 'border-emerald-500', line: 'bg-emerald-500' },
] as const;

const CUSTOMER_SAYS = [
  'We got your order and the shop is checking it.',
  'Accepted. The shop will pack it next.',
  'We are packing your order.',
  'On its way. Follow the delivery person on the map.',
  'Delivered. Thank you for shopping with us.',
];

/** earliest non-empty time of one kind across the orders of a batch */
const firstTime = (list: NonNullable<DeliveryProgressBarProps['orders']>, key: 'createdAt' | 'acceptedAt' | 'packingAt' | 'dispatchedAt' | 'completedAt'): number => {
  let best = 0;
  for (const o of list) {
    const t = Date.parse(String((o as any)[key] || ''));
    if (t && (!best || t < best)) best = t;
  }
  return best;
};

const formatStepTime = (ms: number, now: number): string => {
  if (!ms) return '';
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
};

const minutesText = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
};

export const DeliveryProgressBar: React.FC<DeliveryProgressBarProps> = ({
  status,
  assignedRider,
  packing = false,
  orders,
  variant,
  compact = false,
  className = '',
}) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, []);

  const normalized = typeof status === 'string' && status ? status : 'pending';
  const isCancelled = normalized === 'cancelled';
  const isRejected = normalized === 'rejected';
  const isReturned = normalized === 'returned';
  const isHalted = isCancelled || isRejected || isReturned;
  const kind: 'dots' | 'journey' | 'customer' = variant || (compact ? 'dots' : 'journey');

  const stageIdx = getStageIndex(normalized, packing);
  const info = normalized === 'accepted' && packing ? { ...orderStatusInfo(normalized), label: 'Packing', short: 'Packing' } : orderStatusInfo(normalized);
  const progressPercent = isHalted ? 100 : DELIVERY_STAGES[stageIdx].percent;
  const style = STAGE_STYLE[stageIdx];

  // Track live stage transitions so step pops & settle rings play only when status advances
  const prevStageRef = useRef<number>(stageIdx);
  const [transitionTick, setTransitionTick] = useState<number>(0);

  useEffect(() => {
    if (isHalted) {
      prevStageRef.current = stageIdx;
      return;
    }
    if (prevStageRef.current !== stageIdx) {
      prevStageRef.current = stageIdx;
      setTransitionTick((n) => n + 1);
    }
  }, [stageIdx, isHalted]);

  const justTransitioned = transitionTick > 0;

  const list = orders || [];
  const times = [
    firstTime(list, 'createdAt'),
    firstTime(list, 'acceptedAt'),
    firstTime(list, 'packingAt'),
    firstTime(list, 'dispatchedAt'),
    firstTime(list, 'completedAt'),
  ];
  const sinceStep = times[stageIdx] ? now - times[stageIdx] : 0;
  // a step that takes too long turns amber so a stuck order is seen without opening it
  const slow = !isHalted && stageIdx < 3 && sinceStep > 30 * 60000;

  const haltedText = isRejected ? 'Not accepted' : isCancelled ? 'Cancelled' : 'Returned';
  const haltedClass = isReturned ? 'text-slate-600 dark:text-slate-300' : 'text-rose-600 dark:text-rose-400';

  if (isHalted) {
    return (
      <div className={`flex items-center gap-1.5 text-xs font-bold ${haltedClass} ${className}`} role="status" data-testid="delivery-progress-bar">
        {isReturned ? <RotateCcw size={13} className="shrink-0" /> : <XCircle size={13} className="shrink-0" />}
        <span>{haltedText}</span>
      </div>
    );
  }

  const aria = { role: 'progressbar' as const, 'aria-label': `Delivery stage: ${info.label}`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': progressPercent, 'data-testid': 'delivery-progress-bar' };

  if (kind === 'dots') {
    return (
      <div className={`space-y-1.5 ${className}`} {...aria}>
        <div className="grid grid-cols-5 items-start">
          {DELIVERY_STAGES.map((stage, i) => {
            const done = i < stageIdx;
            const now_ = i === stageIdx;
            const justCompleted = justTransitioned && i === stageIdx - 1;
            const st = STAGE_STYLE[stageIdx];
            const segmentFilled = i <= stageIdx;
            return (
              <div key={stage.key} className="relative flex flex-col items-center gap-1 min-w-0">
                {i > 0 && (
                  <span aria-hidden="true" className="absolute top-[6px] right-1/2 w-full h-0.5 bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <span
                      className={`block w-full h-full origin-left np-stage-fill ${st.line}`}
                      style={{ transform: `scaleX(${segmentFilled ? 1 : 0})` }}
                    />
                  </span>
                )}
                <span className="relative z-10 inline-flex items-center justify-center">
                  {now_ && justTransitioned && (
                    <span
                      key={`dot-halo-${transitionTick}`}
                      aria-hidden="true"
                      className={`absolute inset-0 rounded-full border-2 pointer-events-none np-stage-ring-settle ${st.halo}`}
                    />
                  )}
                  <span
                    key={justCompleted ? `dot-done-${transitionTick}` : undefined}
                    aria-hidden="true"
                    className={`w-3.5 h-3.5 rounded-full border-2 transition-colors duration-300 ${
                      done
                        ? `${st.bg} ${st.border} ${justCompleted ? 'np-stage-step-pop' : ''}`
                        : now_
                        ? `bg-white dark:bg-slate-900 ${st.border} ring-4 ${st.ring}`
                        : 'bg-slate-200 dark:bg-slate-700 border-slate-200 dark:border-slate-700'
                    }`}
                  />
                </span>
                <span className={`text-[11px] leading-tight text-center transition-colors duration-300 ${now_ ? 'font-extrabold text-slate-900 dark:text-white' : 'font-semibold text-slate-500 dark:text-slate-400'}`}>
                  {stage.label}
                </span>
              </div>
            );
          })}
        </div>
        <p
          key={justTransitioned ? `dots-status-${stageIdx}-${transitionTick}` : undefined}
          className={`text-[11px] font-semibold ${justTransitioned ? 'np-stage-badge-in' : ''} ${slow ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}`}
        >
          {stageIdx === 4
            ? `Delivered${times[4] ? ' · ' + formatStepTime(times[4], now) : ''}`
            : `${info.label}${times[stageIdx] ? ' · ' + minutesText(sinceStep) + ' in this step' : ''}${stageIdx === 3 && assignedRider ? ' · ' + assignedRider : ''}`}
        </p>
      </div>
    );
  }

  // the full journey: smooth horizontal fill track + step-by-step animated timeline
  return (
    <div className={`rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/70 p-3.5 ${className}`} {...aria}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0">Order Journey</p>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
          <span
            key={`journey-stage-${stageIdx}-${transitionTick}`}
            className={`text-xs font-bold truncate ${justTransitioned ? 'np-stage-badge-in' : ''} ${style.text}`}
          >
            {DELIVERY_STAGES[stageIdx].label}
          </span>
        </div>
        <span className="text-[11px] font-mono font-bold tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
          {progressPercent}%
        </span>
      </div>

      {/* Smooth compositor-driven horizontal progress fill */}
      <div className="relative h-1.5 w-full rounded-full bg-slate-200/90 dark:bg-slate-700/80 overflow-hidden mb-3.5">
        <div
          className={`relative h-full w-full origin-left rounded-full np-stage-fill transition-colors duration-300 ${style.line}`}
          style={{ transform: `scaleX(${progressPercent / 100})` }}
        >
          {stageIdx < 4 && (
            <span aria-hidden="true" className="absolute inset-y-0 left-0 np-delivery-stream pointer-events-none" />
          )}
        </div>
      </div>

      <ol className="space-y-0">
        {DELIVERY_STAGES.map((stage, i) => {
          const done = i < stageIdx;
          const current = i === stageIdx;
          const justCompleted = justTransitioned && i === stageIdx - 1;
          const st = STAGE_STYLE[i];
          const when = i <= stageIdx ? formatStepTime(times[i], now) : '';
          const says =
            kind === 'customer'
              ? i <= stageIdx
                ? i === 3 && assignedRider
                  ? `${CUSTOMER_SAYS[3]} Delivery contact: ${assignedRider}`
                  : CUSTOMER_SAYS[i]
                : ''
              : i === 3 && i <= stageIdx && assignedRider
              ? `Rider ${assignedRider}`
              : current && slow
              ? `${minutesText(sinceStep)} in this step`
              : '';
          return (
            <li key={stage.key} className="relative grid grid-cols-[22px_1fr] gap-2.5 pb-3 last:pb-0">
              {i < DELIVERY_STAGES.length - 1 && (
                <span aria-hidden="true" className="absolute left-[10px] top-5 -bottom-0.5 w-0.5 bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <span
                    className={`block w-full h-full origin-top np-stage-fill ${st.line}`}
                    style={{ transform: `scaleY(${done ? 1 : 0})` }}
                  />
                </span>
              )}
              <span className="relative z-10 inline-flex items-center justify-center w-[22px] h-[22px]">
                {current && justTransitioned && (
                  <span
                    key={`journey-halo-${i}-${transitionTick}`}
                    aria-hidden="true"
                    className={`absolute inset-0 rounded-full border-2 pointer-events-none np-stage-ring-settle ${st.halo}`}
                  />
                )}
                <span
                  key={justCompleted ? `journey-done-${i}-${transitionTick}` : undefined}
                  aria-hidden="true"
                  className={`w-[22px] h-[22px] rounded-full border-2 grid place-items-center text-[11px] font-extrabold transition-all duration-300 ${
                    done
                      ? `${st.bg} ${st.border} text-white ${justCompleted ? 'np-stage-step-pop' : ''}`
                      : current
                      ? `bg-white dark:bg-slate-900 ${st.border} ${st.text} ring-4 ${st.ring}`
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-400'
                  }`}
                >
                  {done ? <Check size={12} strokeWidth={3} /> : i + 1}
                </span>
              </span>
              <div className="min-w-0">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`text-[13px] transition-colors duration-300 ${i <= stageIdx ? 'font-extrabold text-slate-900 dark:text-white' : 'font-semibold text-slate-400 dark:text-slate-500'}`}>{stage.label}</span>
                  {when && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0 np-stage-badge-in">
                      {when}
                    </span>
                  )}
                </div>
                {says && <p className={`text-[11px] mt-0.5 ${current && slow ? 'text-amber-600 dark:text-amber-400 font-semibold' : 'text-slate-500 dark:text-slate-400'}`}>{says}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
