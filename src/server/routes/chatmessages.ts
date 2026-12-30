// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { sendCustomerDirectPush } from '../../push/serverPush.ts';
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import { upsertDirectChatMessageInSupabase, markDirectChatReadInSupabase } from '../../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';
import {
  cleanDirectChatText,
  customerCanDirectChat,
  appendDirectChatMessage,
  customerOrderNumbers,
  findThreadForCustomer,
  markDirectChatRead as markDirectChatThreadRead,
  normalizeDirectChatChannel
} from '../directChat.ts';

import type { ChatMessageRoutesDeps } from '../routeTypes.ts';
export type { ChatMessageRoutesDeps };

export function registerChatMessageRoutes(app: any, deps: ChatMessageRoutesDeps): void {
  const { requireSignedIn, getSessionFromRequest, shared, flushShared, flushSharedAsync, broadcastRealtimeSync, persistShared, findCustomerByNumber } = deps;
  const saveDiskAsync = async (): Promise<boolean> =>
    typeof flushSharedAsync === 'function' ? await flushSharedAsync() : Boolean(flushShared());
  const lookupCustomerByNumber = (num: string) =>
    typeof findCustomerByNumber === 'function'
      ? findCustomerByNumber(num)
      : (shared.customers || []).find((c: any) => c && c.customerNumber === num) || null;
  const CHAT_RATE_WINDOW_MS = 60_000;
  const CHAT_MAX_PER_CUSTOMER_PER_MIN = 20;
  const customerChatHits = new Map<string, number[]>();
  const allowCustomerChatSend = (custNum: string): boolean => {
    const now = Date.now();
    const recent = (customerChatHits.get(custNum) || []).filter((t) => now - t < CHAT_RATE_WINDOW_MS);
    if (recent.length >= CHAT_MAX_PER_CUSTOMER_PER_MIN) {
      customerChatHits.set(custNum, recent);
      return false;
    }
    recent.push(now);
    customerChatHits.set(custNum, recent);
    if (customerChatHits.size > 5000) {
      for (const [k, list] of customerChatHits) {
        if (!list.some((t) => now - t < CHAT_RATE_WINDOW_MS)) customerChatHits.delete(k);
      }
    }
    return true;
  };
  app.post('/api/chat/messages', requireSignedIn, async (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    if (!session) return res.status(401).json({ ok: false, error: 'Please sign in first.' });

    const clean = cleanDirectChatText(req.body?.text);
    if (!clean) return res.status(400).json({ ok: false, error: 'Please type a message.' });

    const rawOrderNum = req.body?.orderNumber;
    const orderNumber = Number.isFinite(Number(rawOrderNum)) && Number(rawOrderNum) > 0 ? Number(rawOrderNum) : undefined;
    const requestedChannel = normalizeDirectChatChannel(req.body?.channel);

    if (session.role === 'customer') {
      const custNum = String(session.customerNumber || '').trim();
      if (!custNum) return res.status(401).json({ ok: false, error: 'Customer session missing. Please sign in again.' });
      if (!customerCanDirectChat(shared.orders, shared.directChats, custNum)) {
        return res.status(403).json({ ok: false, error: 'Please sign in to your customer account to send messages.' });
      }
      if (!allowCustomerChatSend(custNum)) {
        return res.status(429).json({ ok: false, error: 'You are sending messages too quickly. Please wait a moment and try again.' });
      }
      const acct = lookupCustomerByNumber(custNum);
      if (!acct?.loginPinHash) {
        return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.' });
      }
      const added = appendDirectChatMessage(shared.directChats, {
        channel: requestedChannel,
        customerNumber: custNum,
        customerName: String(acct?.name || custNum),
        customerPhone: String(acct?.phone || ''),
        district: String(acct?.district || ''),
        orderNumbers: customerOrderNumbers(shared.orders, custNum),
        senderRole: 'customer',
        senderLabel: String(acct?.name || 'Customer'),
        text: clean,
        orderNumber
      });
      if (!added) return res.status(400).json({ ok: false, error: 'Could not send message.' });
      const prevThreads = shared.directChats;
      const prevCv = shared.cv;
      shared.directChats = added.threads;
      shared.cv = (shared.cv || 0) + 1;
      if (!(await saveDiskAsync())) {
        shared.directChats = prevThreads;
        shared.cv = prevCv;
        return res.status(500).json({ ok: false, error: 'Could not save message right now. Please try again.' });
      }
      if (isSupabaseConfigured()) {
        try {
          await upsertDirectChatMessageInSupabase(added.thread, added.message, shared.cv);
        } catch (e) {
          console.error('[supabase] chat message failed:', sanitizeErr(e));
          shared.directChats = prevThreads;
          shared.cv = prevCv;
          await saveDiskAsync();
          return res.status(500).json({ ok: false, error: 'Could not save message right now. Please try again.' });
        }
      }
      broadcastRealtimeSync({
        cv: shared.cv,
        type: 'chat',
        targetCustomerNumbers: [custNum],
        ...(requestedChannel === 'owner' ? { targetStaffRoles: ['owner'] } : {})
      });
      return res.json({ ok: true, cv: shared.cv, thread: added.thread, message: added.message });
    }

    if (session.role === 'service' || session.role === 'owner') {
      const targetCustNum = String(req.body?.customerNumber || '').trim();
      if (!targetCustNum) return res.status(400).json({ ok: false, error: 'Select a customer to reply to.' });
      const staffRole = session.role === 'owner' ? 'owner' : 'manager';
      const staffChannel = staffRole;
      const acct = lookupCustomerByNumber(targetCustNum);
      const existing = findThreadForCustomer(shared.directChats, targetCustNum, Date.now(), staffChannel);
      if (!acct && !existing) return res.status(404).json({ ok: false, error: 'Customer profile not found.' });
      const senderLabel = session.role === 'owner' ? 'Store Owner' : 'Authorized Manager';
      const added = appendDirectChatMessage(shared.directChats, {
        channel: staffChannel,
        customerNumber: targetCustNum,
        customerName: String(acct?.name || existing?.customerName || targetCustNum),
        customerPhone: String(acct?.phone || existing?.customerPhone || ''),
        district: String(acct?.district || existing?.district || ''),
        orderNumbers: customerOrderNumbers(shared.orders, targetCustNum),
        senderRole: staffRole,
        senderLabel,
        text: clean,
        orderNumber
      });
      if (!added) return res.status(400).json({ ok: false, error: 'Could not send reply.' });
      const prevThreads = shared.directChats;
      const prevCv = shared.cv;
      shared.directChats = added.threads;
      shared.cv = (shared.cv || 0) + 1;
      if (!(await saveDiskAsync())) {
        shared.directChats = prevThreads;
        shared.cv = prevCv;
        return res.status(500).json({ ok: false, error: 'Could not save reply right now. Please try again.' });
      }
      if (isSupabaseConfigured()) {
        try {
          await upsertDirectChatMessageInSupabase(added.thread, added.message, shared.cv);
        } catch (e) {
          console.error('[supabase] chat reply failed:', sanitizeErr(e));
          shared.directChats = prevThreads;
          shared.cv = prevCv;
          await saveDiskAsync();
          return res.status(500).json({ ok: false, error: 'Could not save reply right now. Please try again.' });
        }
      }
      broadcastRealtimeSync({
        cv: shared.cv,
        type: 'chat',
        targetCustomerNumbers: [targetCustNum],
        ...(staffChannel === 'owner' ? { targetStaffRoles: ['owner'] } : {})
      });
      sendCustomerDirectPush({
        customerNumber: targetCustNum,
        title: `Message from ${senderLabel}`,
        body: clean.slice(0, 140),
        tag: `chat:${targetCustNum}:${staffChannel}`,
        url: '/'
      }).catch(() => undefined);
      return res.json({ ok: true, cv: shared.cv, thread: added.thread, message: added.message });
    }

    return res.status(403).json({ ok: false, error: 'Direct messaging is only available to customers and store managers.' });
  });

  app.post('/api/chat/read', requireSignedIn, async (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    if (!session) return res.status(401).json({ ok: false, error: 'Please sign in first.' });

    const isStaff = session.role === 'service' || session.role === 'owner';
    if (!isStaff && session.role !== 'customer') {
      return res.status(403).json({ ok: false, error: 'Direct messaging is only available to customers and store managers.' });
    }
    const targetCustNum = isStaff
      ? String(req.body?.customerNumber || '').trim()
      : String(session.customerNumber || '').trim();
    if (!targetCustNum) return res.status(400).json({ ok: false, error: 'Customer number is required.' });
    if (!isStaff) {
      const acct = lookupCustomerByNumber(targetCustNum);
      if (acct && !acct.loginPinHash) {
        return res.status(403).json({ ok: false, code: 'pin_setup_required', error: 'Please set your 6-digit login PIN first.' });
      }
    }

    const staffRole = session.role === 'owner' ? 'owner' : 'manager';
    const targetChannel = isStaff ? staffRole : normalizeDirectChatChannel(req.body?.channel);
    const out = markDirectChatThreadRead(shared.directChats, targetCustNum, isStaff ? staffRole : 'customer', targetChannel);
    if (out.changed) {
      shared.directChats = out.threads;
      shared.cv = (shared.cv || 0) + 1;
      persistShared();
      if (isSupabaseConfigured()) {
        const threadSnap = out.thread;
        const readerRole = isStaff ? 'staff' : 'customer';
        const cvSnap = shared.cv;
        enqueueSupabaseWrite(
          `chat:read:${targetCustNum}:${targetChannel}:${readerRole}`,
          () => markDirectChatReadInSupabase(threadSnap, readerRole, cvSnap),
          { label: `chat read ${targetCustNum}` }
        );
      }
      broadcastRealtimeSync({
        cv: shared.cv,
        type: 'chat',
        targetCustomerNumbers: [targetCustNum],
        ...(targetChannel === 'owner' ? { targetStaffRoles: ['owner'] } : {})
      });
    }
    return res.json({ ok: true, cv: shared.cv || 0, thread: out.thread });
  });

  // AI shopping assistant (read-only access to the live catalog; limits and Gemini live in src/chatbot/server)
}
