// In-memory session token bridge for standalone API callers (feedback, profile photo, tracking, reports).
// Keeps the Bearer token out of sessionStorage/localStorage on top-level windows while remaining accessible across components.

let inMemorySessionToken = '';

export function setClientSessionToken(token: string | null | undefined): void {
  inMemorySessionToken = typeof token === 'string' ? token.trim() : '';
}

export function getClientSessionToken(): string | null {
  if (inMemorySessionToken) return inMemorySessionToken;
  try {
    const stored = sessionStorage.getItem('np_session_token');
    if (stored && stored.trim()) return stored.trim();
  } catch {
    /* sessionStorage blocked or unavailable */
  }
  return null;
}

export interface PendingFeedbackTarget {
  productId: string;
  write?: boolean;
}

let pendingFeedbackTarget: PendingFeedbackTarget | null = null;

export function queuePendingFeedbackOpen(productId: string, write = true): void {
  const id = String(productId || '').trim();
  if (!id) return;
  pendingFeedbackTarget = { productId: id, write };
}

export function consumePendingFeedbackOpen(): PendingFeedbackTarget | null {
  const next = pendingFeedbackTarget;
  pendingFeedbackTarget = null;
  return next;
}
