// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { backupFileName, backupSubject, formatFrom, cleanShopName } from '../../ops/mailIdentity.ts';
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import { restoreBackupPeopleToSupabase, saveSettingsAndVersionsToSupabase } from '../../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';
import { SmtpProbe, createMailSetup } from '../../ops/mailSetup.ts';
import { mergeFeedback } from '../feedback.ts';
import fs from 'fs';
import dnsPromises from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import path from 'path';

/** Everything the routes need from server.ts (loosely typed on purpose in this first pass). */
export type OwnerBackupAndMailRoutesDeps = Record<string, any>;

export function registerOwnerBackupAndMailRoutes(app: any, deps: OwnerBackupAndMailRoutesDeps): void {
  const { shared, requireRole, DATA_DIR, getMailTransporter, emailQueue, port, getCredentials, saveCredentials, emailVerificationCodes, emailCooldowns, pendingResetTokens, persistShared, flushShared, broadcastRealtimeSync } = deps;
  // ─────────────────────────────────────────────────────────────────────────────
  // Backups for the owner: download now, and a daily copy by email (only when email sending is set up)
  // ─────────────────────────────────────────────────────────────────────────────
  const buildBackup = (scope: 'full' | 'daily' = 'full') => {
    const settings: any = { ...(shared.settings || {}) };
    // The daily email carries every customer login, but only orders still being worked on (not completed / cancelled)
    const orders = scope === 'daily'
      ? shared.orders.filter((o: any) => o?.status === 'pending' || o?.status === 'accepted' || o?.status === 'out_for_delivery')
      : shared.orders;
    // log-in secrets are not part of a backup file (they live in credentials.json / Secrets)
    delete settings.ownerPassword;
    delete settings.ownerPasswordHash;
    delete settings.servicePasskey;
    delete settings.servicePasskeyHash;
    delete settings.mailAppPassword;
    return {
      kind: 'shop-backup',
      version: 2,
      scope,
      exportedAt: new Date().toISOString(),
      counts: { customers: shared.customers.length, orders: orders.length, groups: (shared.groups || []).length, sales: (shared.salesLedger || []).length, feedback: (shared.feedback || []).length },
      customers: shared.customers,
      orders,
      // the permanent sales history behind Total Sales / Sales insights (completed orders deleted after 24 h live only here)
      salesLedger: Array.isArray(shared.salesLedger) ? shared.salesLedger : [],
      feedback: Array.isArray(shared.feedback) ? shared.feedback : [], // customer reviews
      blacklistedPhones: Array.isArray(shared.blacklistedPhones) ? shared.blacklistedPhones : [],
      blacklistedEmails: Array.isArray(shared.blacklistedEmails) ? shared.blacklistedEmails : [],
      promos: Array.isArray(shared.promos) ? shared.promos : [],
      ...(scope === 'full' ? { groups: shared.groups } : {}),
      settings
    };
  };

  app.get('/api/owner/backup', requireRole('owner'), (_req: any, res: any) => {
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${backupFileName(shared.settings?.shopName, day)}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(buildBackup(), null, 1));
  });

  const BACKUP_MAIL_STAMP = path.join(DATA_DIR, '.last_backup_email');
  const emailBackup = async (force = false): Promise<{ ok: boolean; error?: string }> => {
    const transporter = getMailTransporter();
    const to = String(shared.settings?.recoveryEmail || shared.settings?.email || '').trim();
    if (!transporter) return { ok: false, error: 'Email sending is not set up on the server (SMTP_USER / SMTP_PASS).' };
    if (!to) return { ok: false, error: 'No recovery email is saved for the shop.' };
    try {
      if (!force && fs.existsSync(BACKUP_MAIL_STAMP) && Date.now() - fs.statSync(BACKUP_MAIL_STAMP).mtimeMs < (24 * 3600 - 300) * 1000) {
        return { ok: true };
      }
    } catch { /* send anyway */ }
    const b = buildBackup('daily');
    const day = b.exportedAt.slice(0, 10);
    // Gmail refuses attachments above 25 MB (a file grows by a third when mailed): warn clearly instead of failing every day
    const backupJson = JSON.stringify(b);
    if (backupJson.length > 17 * 1024 * 1024) {
      console.warn(`[backup] the daily backup is ${(backupJson.length / 1048576).toFixed(1)} MB: too large for e-mail`);
      return { ok: false, error: `The backup is ${(backupJson.length / 1048576).toFixed(0)} MB, too big to send by Gmail (limit about 17 MB). Use Owner Hub > 3 dots > Data Backup to download it. The cloud copy is not affected.` };
    }
    try {
      const q = emailQueue.enqueue({
        kind: 'backup',
        // one scheduled backup mail per day, however often this runs; the manual button always makes a new one
        key: force ? `backup-manual:${Date.now()}` : `backup:${day}`,
        to,
        subject: backupSubject(shared.settings?.shopName, day, b.counts.customers, b.counts.orders),
        text: 'Automatic 24-hour backup: all customer log-in data and only new / pending orders (completed and cancelled orders are left out). To bring it back: Owner Hub > 3 dots > Data Backup > Choose Backup File to Restore, and pick the attached file. Existing data is kept; only missing customers and orders are added. Keep this email safe.',
        attachments: [{ filename: backupFileName(shared.settings?.shopName, day), content: backupJson, contentType: 'application/json' }]
      });
      if (!q.duplicate) fs.writeFileSync(BACKUP_MAIL_STAMP, b.exportedAt);
      if (force) {
        // the button: try right now and tell the owner what happened (a failed one is retried automatically)
        const j = await emailQueue.attemptNow(q.id);
        if (j?.status === 'sent') return { ok: true };
        if (j?.status === 'bounced') return { ok: false, error: 'The mail server refused the recovery e-mail address. Check the address in the shop profile.' };
        return { ok: false, error: 'The backup email could not be sent right now. It will be retried automatically.' };
      }
      return { ok: true };
    } catch (e: any) {
      console.warn('[backup] email failed:', e?.message || e);
      return { ok: false, error: 'The backup email could not be sent.' };
    }
  };


  // ─────────────────────────────────────────────────────────────────────────────
  // Connect a Gmail (address + 16-letter App Password): real login test with progress, then it becomes the reset + backup e-mail
  // ─────────────────────────────────────────────────────────────────────────────
  const rawTestHost = String(process.env.MAIL_SETUP_TEST_SMTP_HOST || '').trim().toLowerCase();
  const rawTestPort = Number(process.env.MAIL_SETUP_TEST_SMTP_PORT || 0);
  const useLocalTestSmtp =
    (rawTestHost === '127.0.0.1' || rawTestHost === 'localhost') &&
    Number.isInteger(rawTestPort) &&
    rawTestPort >= 1024 &&
    rawTestPort <= 65535;
  const gmailTransport = (user: string, pass: string, port: number) => nodemailer.createTransport(
    useLocalTestSmtp
      ? {
          host: rawTestHost, port: rawTestPort, secure: false, ignoreTLS: true, auth: { user, pass },
          connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000
        }
      : {
          host: 'smtp.gmail.com', port, secure: port === 465, auth: { user, pass },
          connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000
        }
  );
  const realSmtpProbe: SmtpProbe = {
    lookup: async (host) => useLocalTestSmtp ? ['127.0.0.1'] : (await dnsPromises.lookup(host, { all: true })).map((a) => a.address),
    tcp: (host, port, ms) => new Promise<void>((resolve, reject) => {
      const sock = net.connect({ host: useLocalTestSmtp ? rawTestHost : host, port: useLocalTestSmtp ? rawTestPort : port });
      const timer = setTimeout(() => { sock.destroy(); reject(Object.assign(new Error('connection timed out'), { code: 'ETIMEDOUT' })); }, ms);
      sock.once('connect', () => { clearTimeout(timer); sock.destroy(); resolve(); });
      sock.once('error', (e) => { clearTimeout(timer); reject(e); });
    }),
    verify: async (user, pass, port) => { await gmailTransport(user, pass, port).verify(); },
    send: async (user, pass, port, to, subject, text) => { await gmailTransport(user, pass, port).sendMail({ from: formatFrom({ shopName: shared.settings?.shopName, savedUser: user }), to, subject, text }); }
  };
  /**
   * The ONE place that changes the reset e-mail. The old address is removed everywhere the server keeps it:
   * the private setting, the public contact e-mail (when it was the same address), the 3 credential copies and the cloud copy,
   * waiting mail, "bounced" marks, and unused codes. When a checked Gmail login is passed, it replaces the saved sender too.
   * (Backup files and old cloud history snapshots already written are history and are not rewritten.)
   */
  function changeResetEmail(nextRaw: string, sender?: { user: string; pass: string }): { old: string[]; retargeted: number } {
    const next = String(nextRaw || '').trim().toLowerCase();
    const old = new Set<string>();
    const add = (v: any) => { const a = String(v || '').trim().toLowerCase(); if (a && a !== next) old.add(a); };
    add(shared.settings?.recoveryEmail); add(getCredentials()?.recoveryEmail);
    if (sender) add(getCredentials()?.mailUser);
    const publicWasOld = !!shared.settings && (!shared.settings.email || old.has(String(shared.settings.email).trim().toLowerCase()));
    saveCredentials(sender ? { recoveryEmail: next, mailUser: sender.user, mailAppPassword: sender.pass } : { recoveryEmail: next });
    if (!shared.settings) shared.settings = {};
    shared.settings.recoveryEmail = next;
    if (publicWasOld) shared.settings.email = next; // a public contact e-mail the owner chose himself (a different address) is left alone
    let retargeted = 0;
    for (const o of old) {
      retargeted += emailQueue.retarget(o, next);
      for (const k of [...emailVerificationCodes.keys()]) if (k.endsWith(`:${o}`)) emailVerificationCodes.delete(k);
      for (const k of [...emailCooldowns.keys()]) if (k.endsWith(`:${o}`)) emailCooldowns.delete(k);
      for (const [k, v] of [...pendingResetTokens.entries()]) if (String(v.email).toLowerCase() === o) pendingResetTokens.delete(k);
    }
    shared.sv++;
    persistShared();
    if (isSupabaseConfigured()) {
      enqueueSupabaseWrite('settings_versions', () => saveSettingsAndVersionsToSupabase(shared), { label: 'ownerMailSettings' });
    }
    // the file that was saved just before keeps a ".bak" copy: a second save a moment later replaces it, so the old address is gone from disk too
    setTimeout(() => { flushShared(); }, 1500).unref();
    return { old: [...old], retargeted };
  }

  const mailSetup = createMailSetup({
    smtp: realSmtpProbe,
    requireCode: true,   // new Gmail is saved only after the owner types the 6-digit code that was e-mailed to it
    shopName: () => cleanShopName(shared.settings?.shopName),
    log: (m) => console.log(m),
    apply: (email, appPassword) => {
      // read BEFORE the change: after it the old address is gone everywhere
      const oldEmail = String(shared.settings?.recoveryEmail || (getCredentials() as any)?.recoveryEmail || '').trim().toLowerCase();
      // the Gmail becomes the reset e-mail (codes, backups) AND the sender; the old address and the old sender login are removed everywhere
      changeResetEmail(email, { user: email, pass: appPassword });
      // verify queue state & clear any stale auth_failed alerts right away
      void emailQueue.verifyAndRecover().then((vr: any) => { if (vr.ok) return emailQueue.tick(); });
      // the first backup goes to the new address now (best effort; it is retried automatically)
      setTimeout(() => { void emailBackup(true); }, 1500).unref();
      // tell the OLD address that it was replaced (security notice, best effort; the App Password is never in the text)
      if (oldEmail && oldEmail !== email) {
        setTimeout(() => {
          realSmtpProbe.send(email, appPassword, 587, oldEmail, 'Your shop reset e-mail was changed',
            `The reset e-mail of your shop was changed to ${email}.\nPassword-reset codes and backups now go there.\nIf this was not you, sign in to the Owner Hub and change it back.`)
            .catch(() => { /* the notice is a courtesy; the change itself is already saved */ });
        }, 2500).unref();
      }
    }
  });
  app.post('/api/owner/mail/connect', requireRole('owner'), (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const r = mailSetup.start(req.body?.email, req.body?.appPassword);
    if (!r.ok) return res.status(429).json(r);
    return res.json(r);
  });
  app.post('/api/owner/mail/connect/:id/confirm', requireRole('owner'), async (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const r = await mailSetup.confirm(String(req.params.id), req.body?.code);
    if (r.ok) return res.json({ ok: true, email: r.email });
    return res.status(r.final ? 410 : 400).json(r);
  });
  app.get('/api/owner/mail/connect/:id', requireRole('owner'), (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const j = mailSetup.get(String(req.params.id));
    if (!j) return res.status(404).json({ ok: false, error: 'This check is no longer available. Start it again.' });
    return res.json({ ok: true, job: j });
  });

  app.post('/api/owner/backup/email', requireRole('owner'), async (_req: any, res: any) => {
    const r = await emailBackup(true);
    res.status(r.ok ? 200 : 400).json(r);
  });

  // Every 24 hours: checked 2 minutes after start, then hourly (the 24-hour stamp keeps it to one email a day)
  setTimeout(() => { void emailBackup(); }, 2 * 60 * 1000).unref();
  setInterval(() => { void emailBackup(); }, 3600 * 1000).unref();

  // Restore customers + orders from a backup file (the emailed one or a full one). Adds what is missing, never
  // overwrites or deletes what the shop already has, so it is safe to run on a live shop.
  app.post('/api/owner/backup/restore-people', requireRole('owner'), async (req: any, res: any) => {
    const b = req.body?.backup;
    if (!b || b.kind !== 'shop-backup' || !Array.isArray(b.customers) || !Array.isArray(b.orders)) {
      return res.status(400).json({ ok: false, error: 'This file is not a customers / orders backup.' });
    }
    const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
    const stripUnsafeKeys = (val: any, depth = 0): any => {
      if (depth > 12 || val === null || typeof val !== 'object') return val;
      if (Array.isArray(val)) return val.map((item) => stripUnsafeKeys(item, depth + 1));
      const clean: Record<string, any> = {};
      for (const [k, v] of Object.entries(val)) {
        if (UNSAFE_KEYS.has(k)) continue;
        clean[k] = stripUnsafeKeys(v, depth + 1);
      }
      return clean;
    };
    const safeCustomers = b.customers.slice(0, 20_000);
    const safeOrders = b.orders.slice(0, 50_000);
    const safeSalesLedger = Array.isArray(b.salesLedger) ? b.salesLedger.slice(0, 50_000) : [];
    const safeFeedback = Array.isArray(b.feedback) ? b.feedback.slice(0, 10_000).map((f: any) => stripUnsafeKeys(f)) : [];
    const safeBlacklistedPhones = Array.isArray(b.blacklistedPhones) ? b.blacklistedPhones.slice(0, 5_000) : [];
    const safeBlacklistedEmails = Array.isArray(b.blacklistedEmails) ? b.blacklistedEmails.slice(0, 5_000) : [];
    const safePromos = Array.isArray(b.promos) ? b.promos.slice(0, 1_000) : [];

    const phoneKey = (p: any) => String(p || '').replace(/\D/g, '').slice(-10);
    const emailNorm = (em: any) => String(em || '').trim().toLowerCase();
    const haveNum = new Set(shared.customers.map((c: any) => c?.customerNumber));
    const havePhone = new Set(shared.customers.map((c: any) => phoneKey(c?.phone)).filter(Boolean));
    const haveUser = new Set(shared.customers.map((c: any) => String(c?.username || '').toLowerCase()).filter(Boolean));
    const haveEmail = new Set(shared.customers.map((c: any) => emailNorm(c?.email)).filter(Boolean));
    const prevCustomers = shared.customers, prevOrders = shared.orders;
    const addC: any[] = [];
    for (const rawC of safeCustomers) {
      if (!rawC || typeof rawC !== 'object' || Array.isArray(rawC) || typeof rawC.customerNumber !== 'string' || !rawC.customerNumber.trim() || haveNum.has(rawC.customerNumber)) continue;
      if (rawC.customerNumber.length > 48 || (rawC.name !== undefined && typeof rawC.name !== 'string')) continue;
      const ph = phoneKey(rawC.phone);
      const un = String(rawC.username || '').toLowerCase();
      const em = emailNorm(rawC.email);
      if ((ph && havePhone.has(ph)) || (un && haveUser.has(un)) || (em && haveEmail.has(em))) continue;
      const c = stripUnsafeKeys(rawC);
      if (typeof c.name === 'string') c.name = c.name.slice(0, 120);
      if (typeof c.email === 'string') c.email = em.slice(0, 254);
      addC.push(c); haveNum.add(c.customerNumber); if (ph) havePhone.add(ph); if (un) haveUser.add(un); if (em) haveEmail.add(em);
    }
    const haveOrd = new Set(shared.orders.map((o: any) => o?.id));
    const addO: any[] = [];
    for (const rawO of safeOrders) {
      if (!rawO || typeof rawO !== 'object' || Array.isArray(rawO) || typeof rawO.id !== 'string' || !rawO.id.trim() || rawO.id.length > 80 || haveOrd.has(rawO.id)) continue;
      if (!Array.isArray(rawO.items) || !Number.isFinite(Number(rawO.totalPrice)) || Number(rawO.totalPrice) < 0) continue;
      const o = stripUnsafeKeys(rawO);
      addO.push(o); haveOrd.add(o.id);
    }
    // sales history: add the lines this shop does not have yet (by id), never change or remove existing ones
    const prevLedger = shared.salesLedger;
    const haveSale = new Set((shared.salesLedger || []).map((x: any) => x?.id));
    const addS: any[] = [];
    for (const rawX of safeSalesLedger) {
      if (!rawX || typeof rawX !== 'object' || Array.isArray(rawX) || !rawX.id || !(Number(rawX.amount) >= 0) || !rawX.at || haveSale.has(rawX.id)) continue;
      const x = stripUnsafeKeys(rawX);
      addS.push(x); haveSale.add(x.id);
    }
    const prevFeedback = shared.feedback;
    shared.feedback = [...(shared.feedback || [])];
    const feedbackAdded = mergeFeedback(shared.feedback, safeFeedback);
    const prevBlacklisted = shared.blacklistedPhones;
    const haveBlPhone = new Set((shared.blacklistedPhones || []).map((e: any) => phoneKey(e?.phone)).filter(Boolean));
    const addBl: any[] = [];
    for (const rawE of safeBlacklistedPhones) {
      if (!rawE || typeof rawE !== 'object' || Array.isArray(rawE)) continue;
      const k = phoneKey(rawE?.phone);
      if (!k || haveBlPhone.has(k)) continue;
      addBl.push(stripUnsafeKeys(rawE)); haveBlPhone.add(k);
    }
    const emailKey = (em: any) => String(em || '').trim().toLowerCase();
    const prevBlacklistedEmails = shared.blacklistedEmails;
    const haveBlEmail = new Set((shared.blacklistedEmails || []).map((e: any) => emailKey(e?.email)).filter(Boolean));
    const addBlEmail: any[] = [];
    for (const rawE of safeBlacklistedEmails) {
      if (!rawE || typeof rawE !== 'object' || Array.isArray(rawE)) continue;
      const k = emailKey(rawE?.email);
      if (!k || !k.includes('@') || haveBlEmail.has(k)) continue;
      addBlEmail.push({ ...stripUnsafeKeys(rawE), email: k }); haveBlEmail.add(k);
    }
    const prevPromos = shared.promos;
    const havePromo = new Set((shared.promos || []).map((p: any) => String(p?.code || '').trim().toUpperCase()).filter(Boolean));
    const addP: any[] = [];
    for (const rawP of safePromos) {
      if (!rawP || typeof rawP !== 'object' || Array.isArray(rawP)) continue;
      const codeKey = String(rawP?.code || '').trim().toUpperCase();
      if (!codeKey || havePromo.has(codeKey)) continue;
      addP.push(stripUnsafeKeys(rawP)); havePromo.add(codeKey);
    }
    shared.blacklistedPhones = [...(shared.blacklistedPhones || []), ...addBl];
    shared.blacklistedEmails = [...(shared.blacklistedEmails || []), ...addBlEmail];
    shared.salesLedger = [...(shared.salesLedger || []), ...addS];
    shared.customers = [...shared.customers, ...addC];
    shared.orders = [...shared.orders, ...addO];
    shared.promos = [...(shared.promos || []), ...addP];
    if (addO.length) shared.ov++;
    if (addP.length) shared.pv = (Number(shared.pv) || 0) + 1;
    if (!flushShared()) {
      shared.customers = prevCustomers; shared.orders = prevOrders; shared.salesLedger = prevLedger; shared.feedback = prevFeedback; shared.blacklistedPhones = prevBlacklisted; shared.blacklistedEmails = prevBlacklistedEmails; shared.promos = prevPromos;
      if (addO.length) shared.ov--;
      if (addP.length) shared.pv = Math.max(0, (Number(shared.pv) || 1) - 1);
      return res.status(500).json({ ok: false, error: 'Could not save to disk. Nothing was changed.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await restoreBackupPeopleToSupabase({
          customers: addC,
          orders: addO,
          salesLedger: addS,
          feedback: feedbackAdded > 0 ? shared.feedback : [],
          blacklistedPhones: addBl,
          blacklistedEmails: addBlEmail,
          promos: addP,
          shared
        });
      } catch (e) {
        console.error('[supabase] restore-people failed:', sanitizeErr(e));
        shared.customers = prevCustomers; shared.orders = prevOrders; shared.salesLedger = prevLedger; shared.feedback = prevFeedback; shared.blacklistedPhones = prevBlacklisted; shared.blacklistedEmails = prevBlacklistedEmails; shared.promos = prevPromos;
        if (addO.length) shared.ov--;
        if (addP.length) shared.pv = Math.max(0, (Number(shared.pv) || 1) - 1);
        flushShared();
        return res.status(500).json({ ok: false, error: 'Could not save restored backup to database. Nothing was changed.' });
      }
    }
    if (addO.length) broadcastRealtimeSync({ ov: shared.ov, type: 'orders' });
    if (addP.length) broadcastRealtimeSync({ pv: shared.pv, type: 'promos' });
    res.json({
      ok: true,
      customersAdded: addC.length, customersSkipped: b.customers.length - addC.length,
      ordersAdded: addO.length, ordersSkipped: b.orders.length - addO.length,
      salesAdded: addS.length,
      feedbackAdded
    });
  });
}
