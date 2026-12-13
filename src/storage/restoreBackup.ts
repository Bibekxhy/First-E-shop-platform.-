/**
 * Turns a downloaded / emailed shop backup back into the server's store.
 * Log-in secrets are not in a backup, so the shop's current ones (owner / manager hashes) are kept.
 */
export function applyBackup(current: any, backup: any): any {
  if (!backup || backup.kind !== 'shop-backup' || !Array.isArray(backup.customers) || !Array.isArray(backup.orders)) {
    throw new Error('This file is not a shop backup.');
  }
  const cur = current || {};
  const settings = { ...(backup.settings || {}) };
  for (const k of ['ownerId', 'ownerPasswordHash', 'serviceId', 'servicePasskeyHash']) {
    if (cur.settings?.[k] !== undefined) settings[k] = cur.settings[k];
  }
  return {
    ...cur,
    gv: Math.max(Number(cur.gv) || 0, 0) + 1,
    sv: Math.max(Number(cur.sv) || 0, 0) + 1,
    ov: Math.max(Number(cur.ov) || 0, 0) + 1,
    groups: Array.isArray(backup.groups) ? backup.groups : cur.groups ?? null,
    settings,
    orders: backup.orders,
    customers: backup.customers
  };
}
