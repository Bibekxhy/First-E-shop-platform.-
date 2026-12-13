import React from 'react';
import { AlertCircle } from 'lucide-react';
import { LiveLockText } from './LiveLockText';
import type { ParsedSmtpError } from '../ops/smtpErrorParser';

interface EmailErrorBannerProps {
  errorText?: string;
  detail?: ParsedSmtpError | null;
  kind?: 'owner' | 'manager' | 'customer';
  className?: string;
}

export const EmailErrorBanner: React.FC<EmailErrorBannerProps> = ({
  errorText,
  detail,
  kind = 'owner',
  className = ''
}) => {
  const text = (detail?.message || errorText || '').trim();
  if (!text && !detail) return null;

  const hasStructured = Boolean(detail && (detail.title || detail.smtpCode || detail.actionHint));

  return (
    <div
      role="alert"
      className={`p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-xl text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2.5 text-left ${className}`}
    >
      <AlertCircle size={16} className="shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
      <div className="min-w-0 flex-1 space-y-1">
        {hasStructured && detail?.title && (
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-bold text-rose-800 dark:text-rose-200 leading-snug">
              {detail.title}
            </span>
            {detail.smtpCode && (
              <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 border border-rose-200/80 dark:border-rose-800/80 shrink-0">
                {detail.smtpCode}
              </span>
            )}
          </div>
        )}
        <div className={hasStructured ? 'text-rose-700/95 dark:text-rose-300/95 leading-relaxed break-words' : 'font-medium leading-relaxed break-words'}>
          <LiveLockText text={text} kind={kind} />
        </div>
        {detail?.actionHint && (
          <p className="text-[11px] text-rose-600/90 dark:text-rose-300/80 leading-snug pt-0.5 border-t border-rose-200/60 dark:border-rose-900/50">
            {detail.actionHint}
          </p>
        )}
      </div>
    </div>
  );
};
