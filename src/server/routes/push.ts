// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import {
  getVapidKeysForOwner,
  getVapidPublicKey,
  addSubscription,
  removeSubscription,
  getPushSubscriberStats,
  sendSaleBroadcastPush,
  isSafePushEndpoint,
  isValidPushKeys,
  verifyPushEndpointDns
} from '../../push/serverPush.ts';
import { categorySaleLabel, categorySaleLive, formatSaleCountdown } from '../../utils/pricing.ts';
import { resolveCategories } from '../../data/categories.ts';

import type { PushRoutesDeps } from '../routeTypes.ts';
export type { PushRoutesDeps };

export function registerPushRoutes(app: any, deps: PushRoutesDeps): void {
  const { requireRole, getSessionFromRequest, rejectIfBlacklistedSession, findCustomerByNumber, shared } = deps;
  const lookupCustomerByNumber = (num: string): any | null =>
    typeof findCustomerByNumber === 'function'
      ? findCustomerByNumber(num)
      : (shared?.customers || []).find((c: any) => String(c?.customerNumber) === String(num)) || null;
  const requireCustomerPushSession = (req: any, res: any): any | null => {
    if (rejectIfBlacklistedSession?.(req, res)) return null;
    const session = getSessionFromRequest(req);
    if (!session || session.role !== 'customer' || !session.customerNumber) {
      res.status(401).json({ ok: false, error: 'Customer sign-in required.' });
      return null;
    }
    const acct = lookupCustomerByNumber(String(session.customerNumber));
    if (acct && !acct.loginPinHash) {
      res.status(403).json({ ok: false, code: 'pin_setup_required', error: 'Please set your 6-digit login PIN first.' });
      return null;
    }
    return session;
  };
  // ─────────────────────────────────────────────────────────────────────────────
  // Real Web Push Notification Routes
  // ─────────────────────────────────────────────────────────────────────────────

  // Owner only: the push keys this shop uses, so they can be copied into the Secrets (then they never change after a deploy)
  app.get('/api/owner/push-keys', requireRole('owner'), (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const k = getVapidKeysForOwner();
    if (!k) return res.status(503).json({ ok: false, error: 'Push notifications are not ready yet. Try again in a minute.' });
    if (String(req.query?.status || '') === '1') {
      return res.json({ ok: true, fromSecrets: k.fromSecrets, hasKeys: Boolean(k.publicKey) });
    }
    return res.json({ ok: true, ...k });
  });

  // Owner only: subscriber counts for push broadcast previews
  app.get('/api/owner/push/stats', requireRole('owner'), (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const stats = getPushSubscriberStats();
    return res.json({ ok: true, ...stats });
  });

  // Owner only: broadcast a live Category Sale launch or "Last 2 Hours" reminder to subscribed customers
  app.post('/api/owner/push/sale-broadcast', requireRole('owner'), async (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const kind = req.body?.kind === 'ending_soon' ? 'ending_soon' : 'launch';
    const settings = shared?.settings || {};
    const sale = settings?.categorySale;
    if (!categorySaleLive(sale)) {
      return res.status(400).json({ ok: false, error: 'Turn the Category Sale ON first before notifying subscribers.' });
    }
    const shopName = String(settings?.shopName || 'Our Shop').trim();
    const { big, small } = categorySaleLabel(sale);
    const offerText = small === 'ONLY' ? `Rs. ${big} Only` : `${big} Off`;
    const cats = resolveCategories(settings);
    const scopeText = sale.allCategories
      ? 'All Categories'
      : (Array.isArray(sale.categoryIds) ? sale.categoryIds : [])
          .map((id: string) => cats.find((c) => String(c.id) === String(id))?.name || id)
          .filter(Boolean)
          .slice(0, 3)
          .join(', ') || 'Selected Categories';

    const msLeft = sale.endsAt ? Math.max(0, Number(sale.endsAt) - Date.now()) : 0;
    const leftText = msLeft > 0 ? ` Ends in ${formatSaleCountdown(msLeft)}.` : '';

    const customTitle = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
    const customBody = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 220) : '';

    const title =
      customTitle ||
      (kind === 'ending_soon'
        ? `Last chance: ${offerText} at ${shopName}`
        : `${offerText} Sale is Live at ${shopName}`);
    const body =
      customBody ||
      (kind === 'ending_soon'
        ? `Final hours on ${scopeText}.${leftText} Tap to shop before prices return to normal.`
        : `Save on ${scopeText} right now.${leftText} Tap to browse discounted items.`);

    const result = await sendSaleBroadcastPush({
      title,
      body,
      tag: kind === 'ending_soon' ? `sale-ending-${sale.endsAt || Date.now()}` : `sale-live-${sale.startedAt || Date.now()}`,
      url: '/?sale=1'
    });
    return res.json({ ok: true, kind, ...result });
  });

  // Public VAPID key
  app.get('/api/push/key', (_req: any, res: any) => {
    const key = getVapidPublicKey();
    res.set('Cache-Control', 'no-store').json({ ok: true, publicKey: key });
  });

  // Register or update push subscription for authenticated customer
  app.post('/api/push/subscribe', async (req: any, res: any) => {
    const session = requireCustomerPushSession(req, res);
    if (!session) return;
    const subscription = req.body?.subscription;
    if (!subscription || !isSafePushEndpoint(subscription.endpoint) || !isValidPushKeys(subscription.keys)) {
      return res.status(400).json({ ok: false, error: 'Valid public HTTPS push subscription required.' });
    }
    const dnsSafe = await verifyPushEndpointDns(subscription.endpoint);
    if (!dnsSafe) {
      return res.status(400).json({ ok: false, error: 'Push subscription endpoint could not be verified as a public host.' });
    }
    const userAgent = String(req.headers['user-agent'] || '');
    const ok = addSubscription(session.customerNumber, subscription, userAgent);
    if (!ok) {
      return res.status(400).json({ ok: false, error: 'Could not save push subscription.' });
    }
    return res.json({ ok });
  });

  // Unsubscribe a device
  app.post('/api/push/unsubscribe', (req: any, res: any) => {
    const session = requireCustomerPushSession(req, res);
    if (!session) return;
    const endpoint = String(req.body?.endpoint || '').trim();
    if (!endpoint) {
      return res.status(400).json({ ok: false, error: 'Endpoint is required.' });
    }
    const ok = removeSubscription(session.customerNumber, endpoint);
    return res.json({ ok });
  });

}
