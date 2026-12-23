const WRONG_CREDENTIALS_RE =
  /(invalid login details|incorrect owner|invalid manager|incorrect password|incorrect id|wrong password|wrong id|invalid credentials)/i;

/**
 * Triggers a short double-pulse device vibration exclusively when a user enters
 * an incorrect ID or password during sign-in.
 * Safely no-ops on unsupported browsers/devices, server errors, rate-limit
 * messages, or when the user prefers reduced motion.
 */
export function vibrateOnWrongCredentials(errorMessage?: string): boolean {
  if (typeof window === 'undefined') return false;
  if (errorMessage && !WRONG_CREDENTIALS_RE.test(errorMessage)) return false;
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
    return navigator.vibrate([70, 50, 120]);
  } catch {
    return false;
  }
}
