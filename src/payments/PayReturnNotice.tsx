// Shown when the customer comes back from eSewa / Khalti (the address ends in ?pay=ok|failed|pending&order=...).
// Removable: see PAYMENTS.md.
import React, { useEffect, useState } from 'react';
import { useStore } from '../context/StoreContext';

const TEXT: Record<string, { t: string; c: string }> = {
  ok: { t: 'Payment received. Thank you!', c: 'bg-emerald-600' },
  failed: { t: 'The payment did not go through. Try again or pay on delivery. If money left your account, tap "check payment" in My Orders or call the shop.', c: 'bg-red-600' },
  pending: { t: 'We are still waiting for the payment to be confirmed. Open My Orders and tap "check payment" in a minute.', c: 'bg-amber-600' }
};

export const PayReturnNotice: React.FC = () => {
  const { setIsCustomerOrdersOpen } = useStore();
  const [state, setState] = useState<string | null>(null);
  useEffect(() => {
    try {
      const u = new URL(window.location.href);
      const s = u.searchParams.get('pay');
      if (!s || !TEXT[s]) return;
      setState(s);
      setIsCustomerOrdersOpen(true);
      u.searchParams.delete('pay'); u.searchParams.delete('order');
      window.history.replaceState({}, '', u.pathname + (u.search || '') + u.hash);
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (!state) return; const t = setTimeout(() => setState(null), 9000); return () => clearTimeout(t); }, [state]);
  if (!state) return null;
  return (
    <div role="status" data-testid="pay-return-notice" onClick={() => setState(null)}
      className={`fixed top-3 left-1/2 -translate-x-1/2 z-[70] max-w-sm w-[92%] px-4 py-3 rounded-xl text-white text-sm font-bold shadow-xl cursor-pointer ${TEXT[state].c}`}>
      {TEXT[state].t}
    </div>
  );
};
