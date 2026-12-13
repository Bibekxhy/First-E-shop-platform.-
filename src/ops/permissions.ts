// The three permission levels for the operations agents. Every automatic action must be listed here.
//   READ      look at logs, metrics and status
//   SAFE      retry, refresh and back up: can be repeated without any risk to shop data
//   APPROVAL  only after the owner clearly says yes (a typed confirmation in the Operations Center)
export type Level = 'READ' | 'SAFE' | 'APPROVAL';

export const ACTIONS: Record<string, { level: Level; what: string }> = {
  'status.read':            { level: 'READ',     what: 'Read health, metrics, errors and backup status' },
  'scan.data':              { level: 'READ',     what: 'Scan customers and orders for problems (changes nothing)' },
  'mirror.sync':            { level: 'SAFE',     what: 'Copy changes to the durable cloud store (add / update only)' },
  'mirror.reconcile':       { level: 'SAFE',     what: 'Safely reconcile a paused cloud sync by backing up locally, merging cloud data additively, advancing stale version counters, and syncing' },
  'backup.create':          { level: 'SAFE',     what: 'Create a new backup file' },
  'backup.verify':          { level: 'SAFE',     what: 'Restore a backup into a temporary folder and check it (never touches the shop)' },
  'backup.retention':       { level: 'SAFE',     what: 'Remove old backup FILES beyond the retention rule (never shop records)' },
  'email.retry':            { level: 'SAFE',     what: 'Retry a failed e-mail' },
  'cache.clear':            { level: 'SAFE',     what: 'Clear a temporary cache (leftover half-written .tmp files only)' },
  'recovery.run':           { level: 'SAFE',     what: 'Run the safe recovery steps: clean temp files, sync the cloud copy, re-scan the data, retry failed e-mails' },
  'safemode.clear':         { level: 'SAFE',     what: 'End crash-loop safe mode (turns the paused background jobs back on)' },
  'repair.photos':          { level: 'SAFE',     what: 'Fetch a photo that is missing on this server back from the cloud copy (adds a file, changes no record)' },
  'repair.file':            { level: 'SAFE',     what: 'Re-write a shop data file that vanished from the disk, from the copy in memory' },
  'repair.cache':           { level: 'SAFE',     what: 'Drop temporary files and old in-memory log entries (never shop records)' },
  'repair.sentinel':        { level: 'SAFE',     what: 'Owner-approved standing rule: when customer accounts have gone missing or the owner/manager login is back to the default while the cloud copy has the real ones, add the missing accounts/orders and the saved login back from the cloud copy (add-only, never overwrites newer data)' },
  'repair.catalog':         { level: 'SAFE',     what: 'Owner-approved standing rule: fix the SHAPE of product photo data only (old front/back format, empty photo entries, mismatched back photos). Never changes a name, price, size, order or customer, never deletes a product or photo; each run is written to the recovery history' },
  'repair.dbqueue':         { level: 'SAFE',     what: 'Flush stalled or retrying cloud database write queue items and re-sync cleanly without dropping mutations' },
  'repair.keys':            { level: 'SAFE',     what: 'Restore missing integration tokens or driver keys from the encrypted cloud keys backup and refresh the keys backup' },
  'repair.hygiene':         { level: 'SAFE',     what: 'Prune expired sessions, stale online presence, expired temporary messages/chats, and already-expired promo codes' },
  'repair.realtime':        { level: 'SAFE',     what: 'Prune dead/hung live-sync SSE connections and reset stale post-job latency windows while keeping error counts intact' },
  'repair.ai':              { level: 'SAFE',     what: 'Prune stale or corrupt chatbot reply cache entries and verify assistant readiness without touching customer chats' },
  'repair.integrity':       { level: 'SAFE',     what: 'Refresh customer/catalog indexes, reprice unaccepted open orders, and safely heal mismatched order totals, duplicated line items, missing customer/order fields, and duplicate IDs without deleting real records' },
  'trash.recover':          { level: 'SAFE',     what: 'Owner clicks Recover: put a deleted product/group back in the shop (add-only)' },
  'head.run':               { level: 'SAFE',     what: 'Owner presses Fix everything: the Head Agent runs every safe repair, a cloud copy, a backup and a restore test (never deletes or overwrites)' },
  'head.escalate':          { level: 'SAFE',     what: 'Head Agent escalated recovery across agents (clear false safe mode, reconcile paused sync, heal photos, flush disk files, retry failed e-mails, clean temp files)' },
  'head.auto':              { level: 'SAFE',     what: '24/7 autonomous Head Agent watchdog sweep triggered automatically when agents hit repeated or multi-area problems' },
  'trash.purge':            { level: 'APPROVAL', what: 'Delete a recycle-bin item forever (owner clicks Delete and confirms)' },
  'mirror.release':         { level: 'APPROVAL', what: 'Let this shop overwrite the cloud copy even though the cloud copy looks newer' },
  'restore.production':     { level: 'APPROVAL', what: 'Restore data from the cloud copy into the live shop' },
  'records.delete':         { level: 'APPROVAL', what: 'Delete any customer, order or product record' },
  'schema.change':          { level: 'APPROVAL', what: 'Change the shape of stored data' },
  'credentials.change':     { level: 'APPROVAL', what: 'Change owner / manager passwords or IDs' },
  'orders.modify':          { level: 'APPROVAL', what: 'Change an order, a payment or stock record' },
  'deploy.code':            { level: 'APPROVAL', what: 'Deploy or change code' }
};

export const levelOf = (action: string): Level => ACTIONS[action]?.level ?? 'APPROVAL'; // unknown = needs approval
export const mayRunAutomatically = (action: string): boolean => levelOf(action) !== 'APPROVAL';
