const looksLikeEmail = (v: unknown) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v ?? '').trim());

/**
 * Which address is the shop's reset e-mail when the server starts.
 * The login file is written to disk BEFORE the owner is told "changed", so it is the most reliable record of the owner's last choice:
 * it wins over the copy inside the shop settings (which an older backup or cloud snapshot could bring back with the OLD address).
 */
export function pickRecoveryEmail(fromLoginFile: unknown, fromSettings: unknown, publicContact?: unknown): string {
  for (const c of [fromLoginFile, fromSettings, publicContact]) if (looksLikeEmail(c)) return String(c).trim().toLowerCase();
  return '';
}
