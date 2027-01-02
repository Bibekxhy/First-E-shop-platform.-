import type { HydratedSupabaseState } from './supabaseRepo.ts';

export interface LiveHydrationApplyResult {
  appliedLiveStore: boolean;
  shouldPushInFlightGroups: boolean;
  shouldPushInFlightSettings: boolean;
  effectiveResetAt?: string;
}

/**
 * Applies hydrated live Supabase state onto the in-memory server store.
 *
 * CRITICAL PRECEDENCE POLICY (Live-Shop-First):
 * Whenever the live online shop database already contains data (`hyd.hasLiveStore === true`),
 * the live database is 100% authoritative over any bundled AI Studio workspace snapshot on disk:
 * - Conflicts: live database wins unconditionally, even if bundled local `gv`/`sv` counters are higher.
 * - Deletions: empty live sections (products, promos, orders, customers, reports, feedback, messages,
 *   direct chats, sales ledger, blacklists) stay empty instead of resurrecting bundled AI Studio items.
 * - The ONLY case where in-memory state is pushed back to Supabase during boot is if a real live
 *   owner HTTP edit arrived *after* `bootBaseline` while hydration was in flight.
 */
export function applyLiveSupabaseHydration(
  shared: Record<string, any>,
  hyd: Pick<HydratedSupabaseState, 'hasLiveStore' | 'shared'>,
  bootBaseline: { localGvBefore: number; localSvBefore: number }
): LiveHydrationApplyResult {
  if (!hyd.shared || !hyd.hasLiveStore) {
    return {
      appliedLiveStore: false,
      shouldPushInFlightGroups: false,
      shouldPushInFlightSettings: false,
      effectiveResetAt: shared.settings?.salesResetAt || undefined
    };
  }

  const remoteGv = Number(hyd.shared.gv) || 0;
  const remoteSv = Number(hyd.shared.sv) || 0;
  const ownerEditedGroupsDuringBoot = (Number(shared.gv) || 0) > bootBaseline.localGvBefore;
  const ownerEditedSettingsDuringBoot = (Number(shared.sv) || 0) > bootBaseline.localSvBefore;

  // 1. Catalog: live online shop always wins (including when empty because owner deleted all products)
  let shouldPushInFlightGroups = false;
  if (!ownerEditedGroupsDuringBoot) {
    shared.groups = Array.isArray(hyd.shared.groups) ? hyd.shared.groups : [];
  } else {
    shouldPushInFlightGroups = true;
  }

  // 2. Settings (including custom domains, SEO, sales campaigns, theme, store info):
  // live online shop always wins unless an in-flight owner edit arrived during boot.
  let shouldPushInFlightSettings = false;
  const remoteResetAt = String(hyd.shared.settings?.salesResetAt || '');
  const localResetAt = String(shared.settings?.salesResetAt || '');
  let effectiveResetAt: string | undefined = remoteResetAt || undefined;

  if (ownerEditedSettingsDuringBoot) {
    shouldPushInFlightSettings = true;
    effectiveResetAt = localResetAt || remoteResetAt || undefined;
    if (effectiveResetAt && shared.settings) shared.settings.salesResetAt = effectiveResetAt;
  } else if (hyd.shared.settings && typeof hyd.shared.settings === 'object') {
    shared.settings = {
      ...hyd.shared.settings,
      ...(remoteResetAt ? { salesResetAt: remoteResetAt } : {})
    };
  }

  // 3. All transactional, customer, promo, messaging, feedback, report & blacklist collections:
  // live online shop always replaces local arrays 1:1 (empty stays empty!).
  shared.orders = Array.isArray(hyd.shared.orders) ? hyd.shared.orders : [];

  const liveCustomers = Array.isArray(hyd.shared.customers) ? hyd.shared.customers : [];
  const localPrefsByNum = new Map<string, any>();
  for (const existingCust of shared.customers || []) {
    if (existingCust?.customerNumber && existingCust.preferences) {
      localPrefsByNum.set(String(existingCust.customerNumber), existingCust.preferences);
    }
  }
  shared.customers = liveCustomers.map((c: any) => {
    if (c?.customerNumber && !c.preferences && localPrefsByNum.has(String(c.customerNumber))) {
      return { ...c, preferences: localPrefsByNum.get(String(c.customerNumber)) };
    }
    return c;
  });

  shared.messages = Array.isArray(hyd.shared.messages) ? hyd.shared.messages : [];
  shared.directChats = Array.isArray(hyd.shared.directChats) ? hyd.shared.directChats : [];
  shared.salesLedger = Array.isArray(hyd.shared.salesLedger) ? hyd.shared.salesLedger : [];
  shared.feedback = Array.isArray(hyd.shared.feedback) ? hyd.shared.feedback : [];
  shared.reports = Array.isArray(hyd.shared.reports) ? hyd.shared.reports : [];
  shared.blacklistedPhones = Array.isArray(hyd.shared.blacklistedPhones) ? hyd.shared.blacklistedPhones : [];
  shared.blacklistedEmails = Array.isArray(hyd.shared.blacklistedEmails) ? hyd.shared.blacklistedEmails : [];
  shared.promos = Array.isArray(hyd.shared.promos) ? hyd.shared.promos : [];

  // 4. Version counters match live Supabase directly (only preserve bumped counter if in-flight edit occurred)
  shared.gv = ownerEditedGroupsDuringBoot ? Math.max(Number(shared.gv) || 0, remoteGv) : remoteGv;
  shared.sv = ownerEditedSettingsDuringBoot ? Math.max(Number(shared.sv) || 0, remoteSv) : remoteSv;
  shared.ov = Number(hyd.shared.ov) || 0;
  shared.mv = Number(hyd.shared.mv) || 0;
  shared.cv = Number(hyd.shared.cv) || 0;
  shared.pv = Number(hyd.shared.pv) || 0;

  return {
    appliedLiveStore: true,
    shouldPushInFlightGroups,
    shouldPushInFlightSettings,
    effectiveResetAt
  };
}
