// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import { deleteAuthSessionsInSupabase, saveBlacklistStateInSupabase, upsertRevokedSessionInSupabase } from '../../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';

/** Everything the routes need from server.ts (loosely typed on purpose in this first pass). */
export type OwnerCustomerRoutesDeps = Record<string, any>;

export function registerOwnerCustomerRoutes(app: any, deps: OwnerCustomerRoutesDeps): void {
  const { requireNotBlacklisted, getSessionFromRequest, presence, cleanCid, broadcastRealtimeSync, tokenOfRequest, sessions, requireRole, customerStatsNow, shared, findBlacklistPhoneEntry, findBlacklistEmailEntry, normalizePhoneKey, normalizeEmailKey, blacklistedTokenInfo, persistSessions, persistBlacklistedTokens, prunePresence, digitsOf, flushShared, flushSharedAsync, findCustomerByNumber, invalidateCustomerIndex } = deps;
  const saveDiskAsync = async (): Promise<boolean> =>
    typeof flushSharedAsync === 'function' ? await flushSharedAsync() : Boolean(flushShared());
  const lookupCustomerByNumber = (num: string) =>
    typeof findCustomerByNumber === 'function'
      ? findCustomerByNumber(num)
      : (shared.customers || []).find((c: any) => c.customerNumber === num) || null;
  const MAX_TABS_PER_CUSTOMER = 15;
  const PRESENCE_TAB_TTL_MS = 120_000;
  const PRESENCE_PING_WINDOW_MS = 60_000;
  const MAX_PRESENCE_PINGS_PER_MIN = 60;
  const presencePingHits = new Map<string, number[]>();
  const allowPresencePing = (customerNumber: string, now: number): boolean => {
    const recent = (presencePingHits.get(customerNumber) || []).filter((t) => now - t < PRESENCE_PING_WINDOW_MS);
    if (recent.length >= MAX_PRESENCE_PINGS_PER_MIN) {
      presencePingHits.set(customerNumber, recent);
      return false;
    }
    recent.push(now);
    presencePingHits.set(customerNumber, recent);
    if (presencePingHits.size > 5000) {
      for (const [k, list] of presencePingHits) {
        if (!list.some((t) => now - t < PRESENCE_PING_WINDOW_MS)) presencePingHits.delete(k);
      }
    }
    return true;
  };
  app.use('/api/presence/ping', requireNotBlacklisted);
  app.post('/api/presence/ping', (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    if (!session || session.role !== 'customer' || !session.customerNumber) return res.status(401).json({ ok: false });
    const num = String(session.customerNumber), now = Date.now();
    if (!allowPresencePing(num, now)) return res.status(429).json({ ok: false });
    const had = presence.has(num);
    const p = presence.get(num) || { since: now, lastSeen: now, tabs: new Map<string, number>() };
    const cid = cleanCid(req.body?.cid);
    for (const [k, ts] of p.tabs) {
      if (now - ts > PRESENCE_TAB_TTL_MS) p.tabs.delete(k);
    }
    if (!p.tabs.has(cid) && p.tabs.size >= MAX_TABS_PER_CUSTOMER) {
      let oldestKey = '';
      let oldestTs = Infinity;
      for (const [k, ts] of p.tabs) {
        if (ts < oldestTs) {
          oldestTs = ts;
          oldestKey = k;
        }
      }
      if (oldestKey) p.tabs.delete(oldestKey);
    }
    p.lastSeen = now;
    p.tabs.set(cid, now);
    presence.set(num, p);
    if (!had) broadcastRealtimeSync({ type: 'presence' });
    return res.json({ ok: true });
  });
  app.post('/api/presence/leave', (req: any, res: any) => {
    // sendBeacon cannot set headers, so the session may arrive in the body
    const token = tokenOfRequest(req) || String(req.body?.token || '');
    const sess: any = token ? sessions.get(token) : null;
    const activeSess = sess && (!sess.expiresAt || Number(sess.expiresAt) > Date.now()) ? sess : null;
    const num = activeSess?.role === 'customer' ? String(activeSess.customerNumber || '') : '';
    const p = num ? presence.get(num) : undefined;
    if (p) {
      p.tabs.delete(cleanCid(req.body?.cid));
      if (p.tabs.size === 0) { presence.delete(num); broadcastRealtimeSync({ type: 'presence' }); }
    }
    return res.json({ ok: true });
  });
  app.get('/api/owner/customers-live', requireRole('owner'), (req: any, res: any) => {
    const stats = customerStatsNow();
    const byNum = new Map<string, any>((shared.customers || []).map((c: any) => [String(c.customerNumber), c]));
    const rawQuery = String(req.query.q || '').trim().toLowerCase();
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(req.query.limit) || 50)));

    let entries = [...presence.entries()].map(([num, p]) => ({
      customerNumber: num,
      name: String(byNum.get(num)?.name || 'Customer'),
      since: p.since,
      lastSeen: p.lastSeen,
      tabs: p.tabs.size
    }));

    if (rawQuery) {
      entries = entries.filter(
        (c) =>
          c.name.toLowerCase().includes(rawQuery) ||
          c.customerNumber.toLowerCase().includes(rawQuery)
      );
    }

    entries.sort((a, b) => b.lastSeen - a.lastSeen);
    const totalMatching = entries.length;
    const totalPages = Math.max(1, Math.ceil(totalMatching / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const activeList = entries.slice(start, start + limit);

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      ...stats,
      activeList,
      page: safePage,
      limit,
      totalMatching,
      totalPages
    });
  });

  // ── Owner Hub: Registered Customers & Blacklist Management ───────────────────
  const ownerCustomerView = (c: any, orderCountByNum: Map<string, number>) => {
    const num = String(c?.customerNumber || '');
    const phoneEntry = findBlacklistPhoneEntry(c?.phone);
    const emailEntry = findBlacklistEmailEntry(c?.email);
    const accountBlacklisted = Boolean(c?.blacklisted);
    const phoneBlacklisted = Boolean(phoneEntry);
    const emailBlacklisted = Boolean(emailEntry);
    return {
      customerNumber: num,
      username: String(c?.username || ''),
      name: String(c?.name || 'Customer'),
      phone: String(c?.phone || ''),
      district: String(c?.district || ''),
      municipality: String(c?.municipality || ''),
      wardNo: String(c?.wardNo || ''),
      place: String(c?.place || ''),
      email: String(c?.email || ''),
      emailVerified: Boolean(c?.emailVerified),
      createdAt: String(c?.createdAt || ''),
      online: presence.has(num),
      orderCount: orderCountByNum.get(num) || 0,
      blacklisted: accountBlacklisted || phoneBlacklisted || emailBlacklisted,
      accountBlacklisted,
      phoneBlacklisted,
      emailBlacklisted,
      blacklistedAt: c?.blacklistedAt || phoneEntry?.blacklistedAt || emailEntry?.blacklistedAt || null,
      blacklistReason: String(c?.blacklistReason || phoneEntry?.reason || emailEntry?.reason || '')
    };
  };

  const revokeCustomerSessionsAndPresence = (
    customerNumber?: string,
    phone?: unknown,
    email?: unknown,
    reason?: string
  ): number => {
    const targetPhoneKey = normalizePhoneKey(phone);
    const targetEmailKey = normalizeEmailKey(email);
    const matchingNums = new Set<string>();
    if (customerNumber) matchingNums.add(String(customerNumber));
    for (const c of shared.customers || []) {
      if (!c?.customerNumber) continue;
      if (
        (targetPhoneKey && normalizePhoneKey(c?.phone) === targetPhoneKey) ||
        (targetEmailKey && normalizeEmailKey(c?.email) === targetEmailKey)
      ) {
        matchingNums.add(String(c.customerNumber));
      }
    }
    let revoked = 0;
    const revokedTokens: string[] = [];
    const nowMs = Date.now();
    const reasonStr = String(reason || '').trim();
    for (const [tok, s] of sessions.entries()) {
      if (s.role === 'customer' && s.customerNumber && matchingNums.has(String(s.customerNumber))) {
        sessions.delete(tok);
        blacklistedTokenInfo.set(tok, { at: nowMs, reason: reasonStr });
        revokedTokens.push(tok);
        revoked++;
      }
    }
    if (revoked > 0) {
      persistSessions();
      persistBlacklistedTokens();
      if (isSupabaseConfigured()) {
        const batch = [...revokedTokens];
        enqueueSupabaseWrite(`blacklist_del_sessions:${nowMs}`, () => deleteAuthSessionsInSupabase(batch), { label: 'blacklistDeleteSessions' });
        for (const tok of batch) {
          enqueueSupabaseWrite(`session_revoked:${tok}`, () => upsertRevokedSessionInSupabase(tok, 'blacklisted', nowMs, reasonStr), { label: 'blacklistRevokeSession' });
        }
      }
    }
    let presenceChanged = false;
    for (const num of matchingNums) {
      if (presence.delete(num)) presenceChanged = true;
    }
    if (presenceChanged) broadcastRealtimeSync({ type: 'presence' });
    return revoked;
  };

  app.get('/api/owner/customers', requireRole('owner'), (req: any, res: any) => {
    prunePresence();
    const rawQuery = String(req.query.q || '').trim().toLowerCase();
    const queryDigits = digitsOf(rawQuery);
    const filter = String(req.query.filter || 'all').toLowerCase();
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(req.query.limit) || 30)));

    const orderCountByNum = new Map<string, number>();
    for (const o of shared.orders || []) {
      const num = String(o?.customerNumber || '');
      if (num) orderCountByNum.set(num, (orderCountByNum.get(num) || 0) + 1);
    }

    const allCustomers = (shared.customers || [])
      .filter((c: any) => c && c.customerNumber)
      .map((c: any) => ownerCustomerView(c, orderCountByNum));

    const registeredPhoneKeys = new Set(
      allCustomers.map((c: any) => normalizePhoneKey(c.phone)).filter(Boolean)
    );
    const standalonePhones = (shared.blacklistedPhones || [])
      .filter((e: any) => {
        const k = normalizePhoneKey(e?.phone);
        return Boolean(k) && !registeredPhoneKeys.has(k);
      })
      .map((e: any) => ({
        phone: String(e.phone || ''),
        customerNumber: String(e.customerNumber || ''),
        name: String(e.name || ''),
        reason: String(e.reason || ''),
        blacklistedAt: String(e.blacklistedAt || '')
      }));

    const registeredEmailKeys = new Set(
      allCustomers.map((c: any) => normalizeEmailKey(c.email)).filter(Boolean)
    );
    const standaloneEmails = (shared.blacklistedEmails || [])
      .filter((e: any) => {
        const k = normalizeEmailKey(e?.email);
        return Boolean(k) && !registeredEmailKeys.has(k);
      })
      .map((e: any) => ({
        email: String(e.email || ''),
        customerNumber: String(e.customerNumber || ''),
        name: String(e.name || ''),
        reason: String(e.reason || ''),
        blacklistedAt: String(e.blacklistedAt || '')
      }));

    const blacklistedCount =
      allCustomers.filter((c: any) => c.blacklisted).length + standalonePhones.length + standaloneEmails.length;
    const activeCustomersCount = allCustomers.filter((c: any) => !c.blacklisted).length;

    let filtered = allCustomers;
    if (filter === 'blacklisted') {
      filtered = filtered.filter((c: any) => c.blacklisted);
    } else if (filter === 'active') {
      filtered = filtered.filter((c: any) => !c.blacklisted);
    }

    if (rawQuery) {
      filtered = filtered.filter((c: any) => {
        const hay = [
          c.name,
          c.customerNumber,
          c.phone,
          c.username,
          c.email,
          c.district,
          c.municipality,
          c.wardNo,
          c.place
        ]
          .join(' ')
          .toLowerCase();
        if (hay.includes(rawQuery)) return true;
        if (queryDigits.length >= 3) {
          const phoneDigits = digitsOf(c.phone);
          const npDigits = digitsOf(c.customerNumber);
          if (phoneDigits.includes(queryDigits) || npDigits.includes(queryDigits)) return true;
        }
        return false;
      });
    }

    filtered.sort((a: any, b: any) => {
      if (a.blacklisted !== b.blacklisted) return a.blacklisted ? -1 : 1;
      const tb = Date.parse(b.createdAt || '') || 0;
      const ta = Date.parse(a.createdAt || '') || 0;
      return tb - ta;
    });

    let matchedStandalone = filter === 'active' ? [] : standalonePhones;
    if (rawQuery && matchedStandalone.length > 0) {
      matchedStandalone = matchedStandalone.filter((e: any) => {
        const hay = [e.phone, e.customerNumber, e.name, e.reason].join(' ').toLowerCase();
        if (hay.includes(rawQuery)) return true;
        if (queryDigits.length >= 3 && digitsOf(e.phone).includes(queryDigits)) return true;
        return false;
      });
    }

    let matchedStandaloneEmails = filter === 'active' ? [] : standaloneEmails;
    if (rawQuery && matchedStandaloneEmails.length > 0) {
      matchedStandaloneEmails = matchedStandaloneEmails.filter((e: any) => {
        const hay = [e.email, e.customerNumber, e.name, e.reason].join(' ').toLowerCase();
        return hay.includes(rawQuery);
      });
    }

    const totalMatching = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalMatching / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const customers = filtered.slice(start, start + limit);

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      totalCustomers: allCustomers.length,
      activeCustomersCount,
      blacklistedCount,
      totalMatching,
      page: safePage,
      limit,
      totalPages,
      customers,
      standalonePhones: matchedStandalone,
      standaloneEmails: matchedStandaloneEmails
    });
  });

  app.post('/api/owner/blacklist', requireRole('owner'), async (req: any, res: any) => {
    const customerNumber = String(req.body?.customerNumber ?? '').trim();
    const rawPhone = String(req.body?.phone ?? '').trim();
    const rawEmail = String(req.body?.email ?? '').trim().toLowerCase();
    const blockPhone = req.body?.blockPhone !== false;
    const blockEmail = req.body?.blockEmail !== false;
    const reason = String(req.body?.reason ?? '').trim().slice(0, 240);

    if (!customerNumber && !rawPhone && !rawEmail) {
      return res.status(400).json({ ok: false, error: 'Customer number, phone number, or email is required.' });
    }

    const now = new Date().toISOString();
    let targetAcct: any = null;
    if (customerNumber) {
      targetAcct = lookupCustomerByNumber(customerNumber);
      if (!targetAcct) {
        return res.status(404).json({ ok: false, error: 'Customer account not found.' });
      }
    } else {
      if (rawPhone) {
        const k = normalizePhoneKey(rawPhone);
        if (!k) {
          return res.status(400).json({ ok: false, error: 'Enter a valid phone number (at least 8 digits).' });
        }
        targetAcct = (shared.customers || []).find((c: any) => normalizePhoneKey(c?.phone) === k) || null;
      }
      if (!targetAcct && rawEmail) {
        const ek = normalizeEmailKey(rawEmail);
        if (!ek) {
          return res.status(400).json({ ok: false, error: 'Enter a valid email address.' });
        }
        targetAcct = (shared.customers || []).find((c: any) => normalizeEmailKey(c?.email) === ek) || null;
      }
    }

    const prevPhones = JSON.parse(JSON.stringify(shared.blacklistedPhones || []));
    const prevEmails = JSON.parse(JSON.stringify(shared.blacklistedEmails || []));
    const prevAcct = targetAcct ? { ...targetAcct } : null;

    if (targetAcct) {
      targetAcct.blacklisted = true;
      targetAcct.blacklistedAt = now;
      if (reason) targetAcct.blacklistReason = reason;
      else delete targetAcct.blacklistReason;
    }

    const phoneToBlock = rawPhone || String(targetAcct?.phone || '').trim();
    const phoneKey = normalizePhoneKey(phoneToBlock);
    if ((blockPhone || !targetAcct) && phoneKey) {
      if (!Array.isArray(shared.blacklistedPhones)) shared.blacklistedPhones = [];
      const existing = shared.blacklistedPhones.find((e: any) => normalizePhoneKey(e?.phone) === phoneKey);
      if (existing) {
        existing.phone = phoneToBlock || existing.phone;
        if (targetAcct?.customerNumber) existing.customerNumber = targetAcct.customerNumber;
        if (targetAcct?.name) existing.name = targetAcct.name;
        if (reason) existing.reason = reason;
        existing.blacklistedAt = now;
      } else {
        shared.blacklistedPhones.push({
          phone: phoneToBlock,
          ...(targetAcct?.customerNumber ? { customerNumber: targetAcct.customerNumber } : {}),
          ...(targetAcct?.name ? { name: targetAcct.name } : {}),
          ...(reason ? { reason } : {}),
          blacklistedAt: now
        });
      }
    }

    const emailToBlock = rawEmail || normalizeEmailKey(targetAcct?.email);
    const emailKey = normalizeEmailKey(emailToBlock);
    if ((blockEmail || !targetAcct) && emailKey) {
      if (!Array.isArray(shared.blacklistedEmails)) shared.blacklistedEmails = [];
      const existingEmail = shared.blacklistedEmails.find((e: any) => normalizeEmailKey(e?.email) === emailKey);
      if (existingEmail) {
        existingEmail.email = emailKey;
        if (targetAcct?.customerNumber) existingEmail.customerNumber = targetAcct.customerNumber;
        if (targetAcct?.name) existingEmail.name = targetAcct.name;
        if (reason) existingEmail.reason = reason;
        existingEmail.blacklistedAt = now;
      } else {
        shared.blacklistedEmails.push({
          email: emailKey,
          ...(targetAcct?.customerNumber ? { customerNumber: targetAcct.customerNumber } : {}),
          ...(targetAcct?.name ? { name: targetAcct.name } : {}),
          ...(reason ? { reason } : {}),
          blacklistedAt: now
        });
      }
    }

    const rollbackBlacklist = () => {
      shared.blacklistedPhones = prevPhones;
      shared.blacklistedEmails = prevEmails;
      if (targetAcct && prevAcct) {
        for (const k of Object.keys(targetAcct)) delete targetAcct[k];
        Object.assign(targetAcct, prevAcct);
      }
    };

    invalidateCustomerIndex?.();
    if (!(await saveDiskAsync())) {
      rollbackBlacklist();
      invalidateCustomerIndex?.();
      return res.status(500).json({ ok: false, error: 'Could not save blacklist change to disk.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await saveBlacklistStateInSupabase(shared, targetAcct ? [targetAcct] : []);
      } catch (e) {
        console.error('[supabase] blacklist save failed:', sanitizeErr(e));
        rollbackBlacklist();
        invalidateCustomerIndex?.();
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save blacklist change to database.' });
      }
    }

    const revokedSessions = revokeCustomerSessionsAndPresence(
      targetAcct?.customerNumber,
      phoneToBlock,
      emailKey || undefined,
      reason
    );
    const orderCountByNum = new Map<string, number>();
    if (targetAcct) {
      for (const o of shared.orders || []) {
        if (o?.customerNumber === targetAcct.customerNumber) {
          orderCountByNum.set(targetAcct.customerNumber, (orderCountByNum.get(targetAcct.customerNumber) || 0) + 1);
        }
      }
    }

    return res.json({
      ok: true,
      revokedSessions,
      customer: targetAcct ? ownerCustomerView(targetAcct, orderCountByNum) : null
    });
  });

  app.post('/api/owner/unblacklist', requireRole('owner'), async (req: any, res: any) => {
    const customerNumber = String(req.body?.customerNumber ?? '').trim();
    const rawPhone = String(req.body?.phone ?? '').trim();
    const rawEmail = String(req.body?.email ?? '').trim().toLowerCase();

    if (!customerNumber && !rawPhone && !rawEmail) {
      return res.status(400).json({ ok: false, error: 'Customer number, phone number, or email is required.' });
    }

    let targetAcct: any = null;
    if (customerNumber) {
      targetAcct = lookupCustomerByNumber(customerNumber);
    } else {
      if (rawPhone) {
        const k = normalizePhoneKey(rawPhone);
        if (k) {
          targetAcct = (shared.customers || []).find((c: any) => normalizePhoneKey(c?.phone) === k) || null;
        }
      }
      if (!targetAcct && rawEmail) {
        const ek = normalizeEmailKey(rawEmail);
        if (ek) {
          targetAcct = (shared.customers || []).find((c: any) => normalizeEmailKey(c?.email) === ek) || null;
        }
      }
    }

    const phoneKey = normalizePhoneKey(rawPhone || targetAcct?.phone);
    const emailKey = normalizeEmailKey(rawEmail || targetAcct?.email);
    let changed = false;

    const prevPhones = JSON.parse(JSON.stringify(shared.blacklistedPhones || []));
    const prevEmails = JSON.parse(JSON.stringify(shared.blacklistedEmails || []));
    const prevAcct = targetAcct ? { ...targetAcct } : null;

    if (targetAcct && targetAcct.blacklisted) {
      delete targetAcct.blacklisted;
      delete targetAcct.blacklistedAt;
      delete targetAcct.blacklistReason;
      changed = true;
    }

    if (phoneKey && Array.isArray(shared.blacklistedPhones)) {
      const before = shared.blacklistedPhones.length;
      shared.blacklistedPhones = shared.blacklistedPhones.filter((e: any) => normalizePhoneKey(e?.phone) !== phoneKey);
      if (shared.blacklistedPhones.length !== before) changed = true;
    }

    if (emailKey && Array.isArray(shared.blacklistedEmails)) {
      const before = shared.blacklistedEmails.length;
      shared.blacklistedEmails = shared.blacklistedEmails.filter((e: any) => normalizeEmailKey(e?.email) !== emailKey);
      if (shared.blacklistedEmails.length !== before) changed = true;
    }

    if (!changed && !targetAcct && !phoneKey && !emailKey) {
      return res.status(404).json({ ok: false, error: 'Blacklist entry not found.' });
    }

    const rollbackUnblacklist = () => {
      shared.blacklistedPhones = prevPhones;
      shared.blacklistedEmails = prevEmails;
      if (targetAcct && prevAcct) {
        for (const k of Object.keys(targetAcct)) delete targetAcct[k];
        Object.assign(targetAcct, prevAcct);
      }
    };

    invalidateCustomerIndex?.();
    if (!(await saveDiskAsync())) {
      rollbackUnblacklist();
      invalidateCustomerIndex?.();
      return res.status(500).json({ ok: false, error: 'Could not save blacklist change to disk.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await saveBlacklistStateInSupabase(shared, targetAcct ? [targetAcct] : []);
      } catch (e) {
        console.error('[supabase] unblacklist save failed:', sanitizeErr(e));
        rollbackUnblacklist();
        invalidateCustomerIndex?.();
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save blacklist change to database.' });
      }
    }

    const orderCountByNum = new Map<string, number>();
    if (targetAcct) {
      for (const o of shared.orders || []) {
        if (o?.customerNumber === targetAcct.customerNumber) {
          orderCountByNum.set(targetAcct.customerNumber, (orderCountByNum.get(targetAcct.customerNumber) || 0) + 1);
        }
      }
    }

    return res.json({
      ok: true,
      customer: targetAcct ? ownerCustomerView(targetAcct, orderCountByNum) : null
    });
  });
}
