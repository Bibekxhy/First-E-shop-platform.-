import React from 'react';

/**
 * Consistent bottom gray notice shown inside any edit modal/form when nothing has been modified yet.
 */
export const NoChangesNotice: React.FC<{ show: boolean; className?: string }> = ({ show, className = '' }) => {
  if (!show) return null;
  return (
    <p
      data-testid="nothing-changed-notice"
      className={`text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 rounded-lg px-3 py-1.5 text-center ${className}`}
    >
      Nothing is changed
    </p>
  );
};
