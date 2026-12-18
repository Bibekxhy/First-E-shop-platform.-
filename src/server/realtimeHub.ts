// Real-time Server-Sent Events (SSE) hub with single-use 30s stream tickets,
// session-revocation socket termination, role/customer scoping, and throttled presence broadcasts.

import crypto from 'node:crypto';
import type express from 'express';
import type { ServerSession } from './sessionTypes.ts';

export interface SseClient {
  res: express.Response;
  role: 'owner' | 'service' | 'customer' | 'guest';
  customerNumber: string;
  sessionToken?: string;
  close?: () => void;
}

export interface SyncBroadcastPayload {
  gv?: number;
  sv?: number;
  ov?: number;
  mv?: number;
  cv?: number;
  fv?: number;
  type?: string;
  orderId?: string;
  targetCustomerNumbers?: string[];
  targetStaffRoles?: Array<'owner' | 'service'>;
  staffOnly?: boolean;
  ownerOnly?: boolean;
}

interface SseTicketRecord {
  role: 'owner' | 'service' | 'customer';
  customerNumber: string;
  sessionToken: string;
  expiresAt: number;
}

export const SSE_TICKET_TTL_MS = 30_000;
const MAX_SSE_TICKETS = 30_000;
export const SSE_PAD = ' '.repeat(2048);
const PRESENCE_THROTTLE_MS = 2000;

export interface RealtimeHubDeps {
  getSession: (token: string) => ServerSession | undefined;
  hasSession: (token: string) => boolean;
  findCustomerByNumber: (customerNumber: unknown) => any | null;
  isCustomerBlacklisted: (acct: any) => boolean;
  registerSessionRevokeListener?: (listener: (token: string) => void) => void;
}

export function createRealtimeHub(deps: RealtimeHubDeps) {
  const rawClients = new Set<SseClient>();
  const customerBuckets = new Map<string, Set<SseClient>>();
  const staffClients = new Set<SseClient>();
  const ownerClients = new Set<SseClient>();
  const guestClients = new Set<SseClient>();
  const sessionBuckets = new Map<string, Set<SseClient>>();

  const indexAdd = (client: SseClient) => {
    if (client.role === 'owner') {
      staffClients.add(client);
      ownerClients.add(client);
    } else if (client.role === 'service') {
      staffClients.add(client);
    } else if (client.role === 'customer' && client.customerNumber) {
      let set = customerBuckets.get(client.customerNumber);
      if (!set) {
        set = new Set<SseClient>();
        customerBuckets.set(client.customerNumber, set);
      }
      set.add(client);
    } else {
      guestClients.add(client);
    }
    if (client.sessionToken) {
      let sset = sessionBuckets.get(client.sessionToken);
      if (!sset) {
        sset = new Set<SseClient>();
        sessionBuckets.set(client.sessionToken, sset);
      }
      sset.add(client);
    }
  };

  const indexDelete = (client: SseClient) => {
    staffClients.delete(client);
    ownerClients.delete(client);
    guestClients.delete(client);
    if (client.customerNumber) {
      const set = customerBuckets.get(client.customerNumber);
      if (set) {
        set.delete(client);
        if (set.size === 0) customerBuckets.delete(client.customerNumber);
      }
    }
    if (client.sessionToken) {
      const sset = sessionBuckets.get(client.sessionToken);
      if (sset) {
        sset.delete(client);
        if (sset.size === 0) sessionBuckets.delete(client.sessionToken);
      }
    }
  };

  // Expose a Set-compatible wrapper so existing callers using sseClients.add/delete/size/iteration keep buckets synchronized
  const sseClients = {
    get size() { return rawClients.size; },
    add(client: SseClient) {
      if (!rawClients.has(client)) {
        rawClients.add(client);
        indexAdd(client);
      }
      return sseClients;
    },
    delete(client: SseClient) {
      const had = rawClients.delete(client);
      if (had) indexDelete(client);
      return had;
    },
    clear() {
      rawClients.clear();
      customerBuckets.clear();
      staffClients.clear();
      ownerClients.clear();
      guestClients.clear();
      sessionBuckets.clear();
    },
    has(client: SseClient) { return rawClients.has(client); },
    [Symbol.iterator]() { return rawClients.values(); }
  } as unknown as Set<SseClient>;

  const sseTickets = new Map<string, SseTicketRecord>();
  let lastPresenceBroadcastAt = 0;
  let pendingPresenceTimer: NodeJS.Timeout | null = null;

  function pruneSseTickets(now = Date.now()) {
    for (const [k, rec] of sseTickets) {
      if (rec.expiresAt <= now) sseTickets.delete(k);
    }
    while (sseTickets.size >= MAX_SSE_TICKETS) {
      const oldest = sseTickets.keys().next().value;
      if (!oldest) break;
      sseTickets.delete(oldest);
    }
  }

  function issueSseTicket(sess: ServerSession): string {
    const now = Date.now();
    if (sseTickets.size >= MAX_SSE_TICKETS) pruneSseTickets(now);
    const ticket = crypto.randomBytes(24).toString('hex');
    sseTickets.set(ticket, {
      role: sess.role,
      customerNumber: sess.role === 'customer' ? String(sess.customerNumber || '') : '',
      sessionToken: sess.token,
      expiresAt: now + SSE_TICKET_TTL_MS
    });
    return ticket;
  }

  function consumeSseTicket(
    rawTicket: unknown
  ): { role: 'owner' | 'service' | 'customer'; customerNumber: string; sessionToken: string } | null {
    const key = typeof rawTicket === 'string' ? rawTicket.trim() : '';
    if (!/^[a-f0-9]{48}$/i.test(key)) return null;
    const rec = sseTickets.get(key);
    if (!rec) return null;
    // Single-use: always consume immediately so tickets cannot be replayed
    sseTickets.delete(key);
    if (rec.expiresAt <= Date.now()) return null;
    if (!rec.sessionToken.startsWith('api:')) {
      const liveSess = deps.getSession(rec.sessionToken);
      if (!liveSess || liveSess.expiresAt <= Date.now()) return null;
      if (liveSess.role === 'customer') {
        const acct = liveSess.customerNumber ? deps.findCustomerByNumber(liveSess.customerNumber) : null;
        if (!acct || deps.isCustomerBlacklisted(acct)) return null;
      }
    }
    return {
      role: rec.role,
      customerNumber: rec.customerNumber,
      sessionToken: rec.sessionToken
    };
  }

  function revokeSseForSession(sessionToken: string) {
    if (!sessionToken) return;
    for (const [k, rec] of sseTickets) {
      if (rec.sessionToken === sessionToken) sseTickets.delete(k);
    }
    const matching = sessionBuckets.get(sessionToken);
    if (!matching) return;
    for (const client of Array.from(matching)) {
      if (client.close) client.close();
      else {
        sseClients.delete(client);
        try { client.res.end(); } catch { /* ignore */ }
      }
    }
  }

  deps.registerSessionRevokeListener?.(revokeSseForSession);

  function sendToClient(client: SseClient, frame: string) {
    if (client.sessionToken && !client.sessionToken.startsWith('api:') && !deps.hasSession(client.sessionToken)) {
      if (client.close) client.close();
      else sseClients.delete(client);
      return;
    }
    try {
      client.res.write(frame);
    } catch {
      if (client.close) client.close();
      else sseClients.delete(client);
    }
  }

  function writeSsePayload(payload: SyncBroadcastPayload) {
    const { targetCustomerNumbers, targetStaffRoles, staffOnly, ownerOnly, ...wirePayload } = payload;
    const data = JSON.stringify(wirePayload);
    const frame =
      wirePayload.type === 'orders' || wirePayload.type === 'chat'
        ? `data: ${data}\n\n: ${SSE_PAD}\n\n`
        : `data: ${data}\n\n`;
    const custList =
      Array.isArray(targetCustomerNumbers) && targetCustomerNumbers.length > 0
        ? targetCustomerNumbers.map((x) => String(x)).filter(Boolean)
        : null;
    const staffSet =
      ownerOnly
        ? new Set<'owner' | 'service'>(['owner'])
        : Array.isArray(targetStaffRoles) && targetStaffRoles.length > 0
          ? new Set<'owner' | 'service'>(targetStaffRoles)
          : new Set<'owner' | 'service'>(['owner', 'service']);
    const signedInOnly =
      wirePayload.type === 'orders' ||
      wirePayload.type === 'messages' ||
      wirePayload.type === 'chat' ||
      wirePayload.type === 'presence' ||
      wirePayload.type === 'feedback' ||
      wirePayload.type === 'promos';

    // Fast path 1: owner-only or presence updates (only iterates owner sockets, O(1))
    if (ownerOnly || (wirePayload.type === 'presence' && !custList)) {
      for (const client of Array.from(ownerClients)) {
        sendToClient(client, frame);
      }
      return;
    }

    // Fast path 2: staff-only updates
    if (staffOnly) {
      for (const client of Array.from(staffClients)) {
        if (staffSet.has(client.role as 'owner' | 'service')) {
          sendToClient(client, frame);
        }
      }
      return;
    }

    // Fast path 3: customer-targeted order / message / chat events (O(target customers + staff), NOT O(all 10k users))
    if (custList) {
      for (const cn of new Set(custList)) {
        const bucket = customerBuckets.get(cn);
        if (bucket) {
          for (const client of Array.from(bucket)) {
            sendToClient(client, frame);
          }
        }
      }
      if (wirePayload.type !== 'messages') {
        for (const client of Array.from(staffClients)) {
          if (staffSet.has(client.role as 'owner' | 'service')) {
            sendToClient(client, frame);
          }
        }
      }
      return;
    }

    // Broadcast path (e.g. catalog/settings/global updates): skip guest sockets cleanly when signedInOnly
    if (signedInOnly || wirePayload.type === 'orders' || wirePayload.type === 'messages' || wirePayload.type === 'chat' || wirePayload.type === 'presence') {
      for (const client of Array.from(staffClients)) sendToClient(client, frame);
      for (const bucket of Array.from(customerBuckets.values())) {
        for (const client of Array.from(bucket)) sendToClient(client, frame);
      }
      return;
    }

    const guestWire: Record<string, unknown> = { ...wirePayload };
    delete guestWire.ov;
    const guestFrame = `data: ${JSON.stringify(guestWire)}\n\n`;
    for (const client of Array.from(rawClients)) {
      sendToClient(client, client.role === 'guest' ? guestFrame : frame);
    }
  }

  function broadcastRealtimeSync(payload: SyncBroadcastPayload) {
    if (payload.type === 'presence') {
      const now = Date.now();
      const waitMs = PRESENCE_THROTTLE_MS - (now - lastPresenceBroadcastAt);
      if (waitMs > 0) {
        if (!pendingPresenceTimer) {
          pendingPresenceTimer = setTimeout(() => {
            pendingPresenceTimer = null;
            lastPresenceBroadcastAt = Date.now();
            writeSsePayload({ type: 'presence', ownerOnly: true });
          }, waitMs);
          pendingPresenceTimer.unref?.();
        }
        return;
      }
      if (pendingPresenceTimer) {
        clearTimeout(pendingPresenceTimer);
        pendingPresenceTimer = null;
      }
      lastPresenceBroadcastAt = now;
      writeSsePayload({ ...payload, ownerOnly: true });
      return;
    }
    writeSsePayload(payload);
  }

  function closeAllClients() {
    if (pendingPresenceTimer) {
      clearTimeout(pendingPresenceTimer);
      pendingPresenceTimer = null;
    }
    for (const c of Array.from(rawClients)) {
      if (c.close) c.close();
      else {
        try { c.res.end(); } catch { /* ignore */ }
      }
    }
    sseClients.clear();
  }

  return {
    sseClients,
    SSE_TICKET_TTL_MS,
    issueSseTicket,
    consumeSseTicket,
    revokeSseForSession,
    broadcastRealtimeSync,
    closeAllClients
  };
}
