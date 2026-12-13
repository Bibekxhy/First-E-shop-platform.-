import React from 'react';
import { ShieldBan } from 'lucide-react';

interface BlacklistNoticeBannerProps {
  message?: string;
  reason?: string;
  attemptedVia?: 'email' | 'phone' | 'signup';
  identifier?: string;
}

export const BlacklistNoticeBanner: React.FC<BlacklistNoticeBannerProps> = ({
  message,
  reason,
  attemptedVia,
  identifier
}) => {
  const channelText =
    attemptedVia === 'email'
      ? `Sign-in using ${identifier ? `"${identifier}"` : 'this email address'} is disabled.`
      : attemptedVia === 'phone'
        ? `Sign-in using ${identifier ? `"${identifier}"` : 'this mobile number'} is disabled.`
        : attemptedVia === 'signup'
          ? 'Creating an account or verifying with these details is disabled.'
          : null;

  return (
    <div
      role="alert"
      data-testid="blacklist-notice"
      className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/45 border border-red-200 dark:border-red-800/80 text-left"
    >
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-red-100 dark:bg-red-900/60 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0 mt-0.5">
          <ShieldBan size={16} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <h4 className="text-xs font-bold text-red-800 dark:text-red-200">
            Account Restricted
          </h4>
          <p className="text-xs text-red-700 dark:text-red-300 leading-relaxed">
            {message ||
              'Your account is restricted because this account, phone number, or email address has been blacklisted by the shop owner.'}
          </p>
          {channelText && (
            <p className="text-xs font-medium text-red-800 dark:text-red-200 leading-snug break-all">
              {channelText}
            </p>
          )}
          {reason && (
            <p className="text-xs text-red-800 dark:text-red-200 font-medium pt-0.5">
              Reason: <span className="font-normal">{reason}</span>
            </p>
          )}
          <p className="text-[11px] text-red-600/90 dark:text-red-400 pt-0.5">
            If you believe this restriction is a mistake, please contact the shop owner.
          </p>
        </div>
      </div>
    </div>
  );
};
