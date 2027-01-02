// A customer is told "your order is placed" (and a manager "order accepted / delivered") only after the change is in the cloud copy (or a few seconds have passed).
// Why: the cloud copy normally follows a save after 3 to 10 seconds. If the host restarted inside that window, an order the
// customer had already been told about could be lost. Holding the answer for the (usually well under one second) cloud write closes
// that window. If the cloud is slow or down, the customer is NOT kept waiting: after `waitMs` the answer goes out as before,
// and the order is still saved on this server and picked up by the normal cloud sync.
import type { NextFunction, Request, Response } from 'express';

export interface CloudHoldDeps {
  /** the live orders (read only) */
  getOrders: () => Array<{ id?: string }>;
  /** writes to the cloud copy right now; resolves with ok=false (never throws) when there is no cloud copy or it failed */
  pushNow: (why: string) => Promise<{ ok: boolean; note?: string }>;
  /** the orders version counter: it goes up whenever any order changes (accepted, delivered, cancelled …), so those are held too */
  getVersion?: () => number;
  /** returns true when orders are already committed transactionally to an authoritative cloud DB (e.g. Supabase PostgreSQL RPCs) */
  isAlreadyDurable?: () => boolean;
  /** longest wait in milliseconds before the answer goes out anyway */
  waitMs: number;
  log?: (message: string) => void;
}

export const createOrderCloudHold = (deps: CloudHoldDeps) => (req: Request, res: Response, next: NextFunction): void => {
  // Fast path: skip O(N) orders Set allocation and mirror wait when hold is disabled
  // or when the route commits orders transactionally directly into Supabase PostgreSQL.
  if (deps.waitMs <= 0 || deps.isAlreadyDurable?.()) {
    next();
    return;
  }
  const before = new Set(deps.getOrders().map((o) => String(o?.id)));
  const versionBefore = deps.getVersion ? deps.getVersion() : null;
  const sendJson = res.json.bind(res);
  (res as any).json = (body: any) => {
    (res as any).json = sendJson; // only the first answer is held
    if ((res as any).locals?.cloudCommitted === true) {
      return sendJson(body);
    }
    let created = false;
    if (body && body.ok && deps.waitMs > 0) {
      try { created = deps.getOrders().some((o) => !before.has(String(o?.id))) || (versionBefore !== null && deps.getVersion!() !== versionBefore); } catch { created = false; }
    }
    if (!created) return sendJson(body);
    let sent = false;
    const send = (note?: string) => {
      if (sent) return;
      sent = true; clearTimeout(timer);
      if (note) deps.log?.(`[orders] a new order is saved here, but the cloud copy is not confirmed yet (${note}); the normal sync will retry`);
      sendJson(body);
    };
    const timer = setTimeout(() => send(`no answer after ${deps.waitMs} ms`), deps.waitMs);
    (timer as any).unref?.();
    let pushed: Promise<{ ok: boolean; note?: string }>;
    try { pushed = Promise.resolve(deps.pushNow('order saved')); } catch (e: any) { pushed = Promise.resolve({ ok: false, note: String(e?.message || e) }); }
    pushed.then((r) => send(r?.ok ? undefined : (r?.note === 'no cloud copy' ? undefined : String(r?.note || 'not saved'))), (e) => send(String(e?.message || e)));
    return res;
  };
  next();
};
