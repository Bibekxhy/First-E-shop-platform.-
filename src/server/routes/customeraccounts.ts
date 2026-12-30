// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { checkPin, checkEmail, LEGACY_DEFAULT_PIN, maskEmail as maskCustomerEmail } from '../customerAuth.ts';
import { verifyFirebaseGoogleIdToken } from '../firebaseTokenVerify.ts';
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import { deleteAuthSessionsInSupabase, upsertCustomerInSupabase, saveVolatileNamespaceInSupabase } from '../../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';
import { cleanPin } from '../../utils/deliveryPin.ts';
import { bcryptCompare, bcryptHash } from '../bcryptPool.ts';
import crypto from 'crypto';
import express from 'express';

/** Everything the routes need from server.ts (loosely typed on purpose in this first pass). */
export type CustomerAccountRoutesDeps = Record<string, any>;

export function registerCustomerAccountRoutes(app: any, deps: CustomerAccountRoutesDeps): void {
  const { guardIds, loginGuard, accountPinGuard, lockedReply, isNepalMobile, customerCodes, codeProblem, shared, samePhone, flushShared, flushSharedAsync, persistShared, pushCustomerNow, createSession, revokeCallerSession, setSessionCookie, clearSessionCookie, publicCustomer, digitsOf, nudgeSentinelNow, customerAcctOfSession, ipMayAskForCode, mailCustomerCode, getSessionFromRequest, isPhoneBlacklisted, isEmailBlacklisted, isCustomerBlacklisted, getBlacklistInfo, BLACKLIST_BLOCK_MSG, findCustomerByNumber, findCustomerByPhone: findCustomerByPhoneDep, findCustomerByEmail: findCustomerByEmailDep, invalidateCustomerIndex, broadcastRealtimeSync, sessions, persistSessions } = deps;
  const revokeCustomerSessions = (customerNumber: string, keepToken?: string) => {
    if (!sessions || typeof sessions.entries !== 'function' || !customerNumber) return;
    const revoked: string[] = [];
    for (const [tok, sess] of Array.from(sessions.entries()) as Array<[string, any]>) {
      if (sess?.role === 'customer' && sess?.customerNumber === customerNumber && tok !== keepToken) {
        if (sessions.delete(tok)) revoked.push(tok);
      }
    }
    if (revoked.length > 0) {
      persistSessions?.();
      if (isSupabaseConfigured()) {
        const batch = [...revoked];
        enqueueSupabaseWrite(`cust_revoke_sessions:${customerNumber}:${Date.now()}`, () => deleteAuthSessionsInSupabase(batch), { label: 'revokeCustomerSessions' });
      }
    }
  };
  const saveDiskAsync = async (): Promise<boolean> =>
    typeof flushSharedAsync === 'function' ? await flushSharedAsync() : Boolean(flushShared());
  const lookupByNum = (num: string) =>
    typeof findCustomerByNumber === 'function'
      ? findCustomerByNumber(num)
      : (shared.customers || []).find((c: any) => c.customerNumber === num) || null;
  const lookupByPhone = (phone: string) =>
    typeof findCustomerByPhoneDep === 'function'
      ? findCustomerByPhoneDep(phone)
      : (shared.customers || []).find((c: any) => samePhone(c.phone, phone)) || null;
  const blacklistReply = (res: any, reason?: string) => {
    try { clearSessionCookie?.(res); } catch { /* ignore */ }
    return res.status(403).json({ ok: false, blacklisted: true, ...(reason ? { blacklistReason: reason } : {}), error: BLACKLIST_BLOCK_MSG });
  };
  const findCustomerByEmail = (email: string) =>
    typeof findCustomerByEmailDep === 'function'
      ? findCustomerByEmailDep(email)
      : (shared.customers || []).find((c: any) => String(c?.email || '').trim().toLowerCase() === email.toLowerCase()) || null;
  /** checks the customer's current PIN (when they have one) with the lock-out timers; returns an error reply or null */
  async function wrongCurrentPin(req: express.Request, res: express.Response, acct: any): Promise<boolean> {
    if (!acct.loginPinHash) return false;
    const gids = guardIds(req, acct.customerNumber);
    const dkey = gids.device || (gids.ip ? `ip:${gids.ip}` : '');
    const waitNow = Math.max(loginGuard.check('customer', gids), accountPinGuard.check(acct.customerNumber, dkey));
    if (waitNow > 0) { lockedReply(res, waitNow); return true; }
    const given = String(req.body?.currentPin ?? '').trim();
    if (given && given.length <= 72 && await bcryptCompare(given, acct.loginPinHash)) return false;
    const w = Math.max(loginGuard.fail('customer', gids), accountPinGuard.fail(acct.customerNumber, dkey));
    if (w > 0) lockedReply(res, w); else res.status(401).json({ ok: false, error: 'Your current password / PIN is not correct.' });
    return true;
  }

  const REG_RATE_WINDOW_MS = 15 * 60_000;
  const MAX_REG_PER_IP_WINDOW = 12;
  const regAttemptsByIp = new Map<string, number[]>();
  const allowRegistrationAttempt = (ip: string): boolean => {
    const key = ip || 'unknown';
    const now = Date.now();
    const recent = (regAttemptsByIp.get(key) || []).filter((t) => now - t < REG_RATE_WINDOW_MS);
    if (recent.length >= MAX_REG_PER_IP_WINDOW) {
      regAttemptsByIp.set(key, recent);
      return false;
    }
    recent.push(now);
    regAttemptsByIp.set(key, recent);
    if (regAttemptsByIp.size > 5000) {
      for (const [k, list] of regAttemptsByIp) {
        if (!list.some((t) => now - t < REG_RATE_WINDOW_MS)) regAttemptsByIp.delete(k);
      }
    }
    return true;
  };

  app.post('/api/customers/register', async (req: any, res: any) => {
    const regIp = String(guardIds?.(req, '')?.ip || req.ip || req.socket?.remoteAddress || 'unknown');
    if (!allowRegistrationAttempt(regIp)) {
      return res.status(429).json({ ok: false, error: 'Too many sign-up attempts from this connection. Please wait a few minutes and try again.' });
    }
    const p = req.body?.profile || {};
    const name = String(p.name ?? '').trim();
    const phone = String(p.phone ?? '').trim();
    const password = String(p.password ?? '').trim();

    if (!name || !isNepalMobile(phone)) {
      return res.status(400).json({ ok: false, error: 'Name and a valid 10-digit phone number (starting 97 or 98) are required.' });
    }
    if (isPhoneBlacklisted(phone)) {
      const bl = getBlacklistInfo({ phone });
      return blacklistReply(res, bl.reason);
    }
    if (password && password.length < 8) {
      return res.status(400).json({ ok: false, error: 'Password must be at least 8 characters.' });
    }

    // a login PIN and a recovery e-mail are compulsory for every new account
    const pinC = checkPin(req.body?.pin);
    if (!pinC.ok) return res.status(400).json({ ok: false, error: pinC.error });

    let resolvedEmail = '';
    let emailVerified = false;
    const rawGoogleToken = typeof req.body?.googleIdToken === 'string' ? req.body.googleIdToken.trim() : '';

    if (rawGoogleToken) {
      // Primary flow: direct Gmail selection via Google Sign-In (cryptographically verified server-side)
      const verified = await verifyFirebaseGoogleIdToken(rawGoogleToken);
      if (!verified.ok) {
        return res.status(401).json({ ok: false, error: verified.error });
      }
      resolvedEmail = verified.email;
      emailVerified = true;
    } else {
      // Fallback flow: manual e-mail + 6-digit verification code (kept on backend as fallback)
      const emC = checkEmail(req.body?.email);
      if (!emC.ok) return res.status(400).json({ ok: false, error: emC.error });
      resolvedEmail = emC.email;
    }

    const emailAcct = findCustomerByEmail(resolvedEmail);
    if (isEmailBlacklisted(resolvedEmail) || (emailAcct && isCustomerBlacklisted(emailAcct))) {
      const bl = getBlacklistInfo({ acct: emailAcct, email: resolvedEmail });
      return blacklistReply(res, bl.reason);
    }
    const existingPhoneAcct = lookupByPhone(phone);
    if (existingPhoneAcct && isCustomerBlacklisted(existingPhoneAcct)) {
      const bl = getBlacklistInfo({ acct: existingPhoneAcct, phone });
      return blacklistReply(res, bl.reason);
    }
    if (existingPhoneAcct) {
      return res.json({ ok: false, error: 'Account already exists with this phone number. Please log in.' });
    }
    if (emailAcct) {
      return res.status(409).json({ ok: false, error: 'Another account already uses this e-mail address. Please sign in or use a different e-mail.' });
    }

    if (!rawGoogleToken) {
      if (req.body?.emailCode) {
        const v = customerCodes.verify('signup', resolvedEmail, req.body.emailCode);
        if (v !== 'ok') return res.status(400).json({ ok: false, error: codeProblem(v) });
        emailVerified = true;
      } else if (req.body?.skipVerify === true && customerCodes.sendFailedRecently('signup', resolvedEmail)) {
        emailVerified = false; // the shop's mail was down when the code was asked for: the e-mail is saved unverified
      } else {
        return res.status(400).json({ ok: false, error: 'Please select your Gmail account to verify your e-mail.' });
      }
    }

    // hash first (slow), then re-check + save in one go so two simultaneous sign-ups cannot create the same number or email twice
    const passHash = password ? await bcryptHash(password, 10) : '';
    const loginPinHash = await bcryptHash(pinC.pin, 10);

    if (lookupByPhone(phone)) {
      return res.json({ ok: false, error: 'Account already exists with this phone number. Please log in.' });
    }
    if (findCustomerByEmail(resolvedEmail)) {
      return res.status(409).json({ ok: false, error: 'Another account already uses this e-mail address. Please sign in or use a different e-mail.' });
    }

    let num = crypto.randomInt(100000, 1000000);
    while (lookupByNum(`NP-${num}`)) {
      num = crypto.randomInt(100000, 1000000);
    }

    let base = String(p.username ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!base) {
      const nm = name.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 10) || 'cust';
      base = `${nm}_${crypto.randomInt(100, 1000)}`;
    }
    let username = base;
    let i = 1;
    while (shared.customers.some((c: any) => String(c.username || '').toLowerCase() === username.toLowerCase())) {
      username = `${base}_${i++}`;
    }

    const customerNumber = `NP-${num}`;
    const acct: any = {
      customerNumber,
      username,
      name,
      phone,
      district: String(p.district ?? ''),
      municipality: String(p.municipality ?? ''),
      wardNo: String(p.wardNo ?? ''),
      place: p.place ? String(p.place) : undefined,
      loginPinHash,
      email: resolvedEmail,
      emailVerified,
      preferences: {
        closeGridPopup: true,
        gridAnimations: false,
        gridMusic: false,
        gridColumns: 4
      },
      createdAt: new Date().toISOString()
    };

    if (passHash) {
      acct.passHash = passHash;
    }

    shared.customers.push(acct);
    invalidateCustomerIndex?.();
    // Saved to disk BEFORE we tell the customer "registered" (no 0.3s window where a restart loses the account)
    if (!(await saveDiskAsync())) {
      shared.customers = shared.customers.filter((c: any) => c !== acct);
      invalidateCustomerIndex?.();
      return res.status(500).json({ ok: false, error: 'Could not save your account right now. Please try again in a moment.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await upsertCustomerInSupabase(acct);
      } catch (e) {
        console.error('[supabase] customer register failed:', sanitizeErr(e));
        shared.customers = shared.customers.filter((c: any) => c !== acct);
        invalidateCustomerIndex?.();
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save your account right now. Please try again in a moment.' });
      }
    }
    pushCustomerNow('new customer account'); // to the cloud copy at once

    // Revoke any prior caller session before creating the new customer session
    revokeCallerSession?.(req);
    const session = createSession('customer', customerNumber, { username, customerNumber });
    setSessionCookie(res, session.token);
    deps.noteCustomerSignIn?.(req, customerNumber, { silent: true }); // a brand-new account: its first device is remembered without an e-mail

    return res.json({
      ok: true,
      token: session.token,
      customer: publicCustomer(acct)
    });
  });

  // Customer Login
  // Customer login guessing limit: 10 wrong tries per account name per 10 minutes
  app.post('/api/customers/login', async (req: any, res: any) => {
    const identifier = String(req.body?.identifier ?? '').trim();
    const pinGiven = req.body?.pin === undefined || req.body?.pin === null ? '' : String(req.body.pin).trim();

    if (!identifier) return res.status(400).json({ ok: false, error: 'Login identifier is required.' });

    const low = identifier.toLowerCase();
    const isEmailInput = low.includes('@');
    const digits = digitsOf(identifier);
    if (!isEmailInput && digits.length >= 8 && isPhoneBlacklisted(digits)) {
      const bl = getBlacklistInfo({ phone: digits });
      return blacklistReply(res, bl.reason);
    }
    if (isEmailInput) {
      const emailAcct = findCustomerByEmail(low);
      if (isEmailBlacklisted(low) || (emailAcct && isCustomerBlacklisted(emailAcct))) {
        const bl = getBlacklistInfo({ acct: emailAcct, email: low });
        return blacklistReply(res, bl.reason);
      }
      return res.status(400).json({ ok: false, error: 'Please enter your 10-digit registered mobile number to log in.' });
    }
    const gids = guardIds(req, digits || low);
    const waitNow = loginGuard.check('customer', gids);
    if (waitNow > 0) return lockedReply(res, waitNow);
    const acct = digits.length >= 10 ? lookupByPhone(digits) : null;

    if (!acct) {
      nudgeSentinelNow(); // a customer that should exist may have been lost: the Login Sentinel checks the cloud copy at once
      const w = loginGuard.fail('customer', gids); // guessing phone numbers earns a timer too
      if (w > 0) return lockedReply(res, w);
      return res.status(404).json({ ok: false, error: 'Account not found.' });
    }
    if (isCustomerBlacklisted(acct)) {
      const bl = getBlacklistInfo({ acct });
      return blacklistReply(res, bl.reason);
    }

    // Accounts with a PIN need it. Accounts made before the PIN existed log in once with the number alone and must then set a PIN.
    const dkey = gids.device || (gids.ip ? `ip:${gids.ip}` : '');
    if (acct.loginPinHash) {
      const accWait = accountPinGuard.check(acct.customerNumber, dkey);
      if (accWait > 0) return lockedReply(res, accWait);
      if (!pinGiven) return res.status(401).json({ ok: false, needsPin: true, error: 'Please enter your password / PIN.' });
      if (pinGiven.length > 72 || !(await bcryptCompare(pinGiven, acct.loginPinHash))) {
        const w = Math.max(loginGuard.fail('customer', gids), accountPinGuard.fail(acct.customerNumber, dkey));
        if (w > 0) return lockedReply(res, w);
        return res.status(401).json({ ok: false, error: 'Incorrect password / PIN. If you forgot it, tap "Forgot password / PIN?".' });
      }
      accountPinGuard.clear(acct.customerNumber);
    } else {
      // old account without a password/PIN: if it already has a verified recovery e-mail, require Forgot Password so a phone number alone cannot sign in.
      if (acct.email && acct.emailVerified === true) {
        return res.status(401).json({ ok: false, needsPin: true, error: 'Please tap "Forgot password / PIN?" to set your password using your verified recovery e-mail.' });
      }
      // old account without a password/PIN or verified e-mail: an empty box or the temporary PIN works once; the setup screen then forces a real password/PIN.
      // Anything else typed is a wrong try (same timers as everywhere).
      const accWait = accountPinGuard.check(acct.customerNumber, dkey);
      if (accWait > 0) return lockedReply(res, accWait);
      if (pinGiven && pinGiven !== LEGACY_DEFAULT_PIN) {
        const w = Math.max(loginGuard.fail('customer', gids), accountPinGuard.fail(acct.customerNumber, dkey));
        if (w > 0) return lockedReply(res, w);
        return res.status(401).json({ ok: false, error: 'Incorrect password / PIN. If you made your account before passwords existed, type 1234 or leave the box empty.' });
      }
    }
    loginGuard.success('customer', gids);
    revokeCallerSession?.(req);

    const session = createSession('customer', acct.customerNumber, {
      username: acct.username,
      customerNumber: acct.customerNumber
    });
    setSessionCookie(res, session.token);
    if (acct.loginPinHash) {
      deps.noteCustomerSignIn?.(req, acct.customerNumber);
    }

    return res.json({
      ok: true,
      token: session.token,
      customer: publicCustomer(acct, { redactUntilPinSet: true }),
      needsSetup: !acct.loginPinHash || !acct.email
    });
  });

  // A code to the customer's e-mail: 'signup' (new account) or 'email' (adding / changing the recovery e-mail while signed in)
  app.post('/api/customers/email-code', async (req: any, res: any) => {
    const purpose = String(req.body?.purpose || '');
    if (purpose !== 'signup' && purpose !== 'email') return res.status(400).json({ ok: false, error: 'Unknown request.' });
    const emC = checkEmail(req.body?.email);
    if (!emC.ok) return res.status(400).json({ ok: false, error: emC.error });
    const emailAcct = findCustomerByEmail(emC.email);
    if (isEmailBlacklisted(emC.email) || (emailAcct && isCustomerBlacklisted(emailAcct))) {
      const bl = getBlacklistInfo({ acct: emailAcct, email: emC.email });
      return blacklistReply(res, bl.reason);
    }
    if (purpose === 'signup' && emailAcct) {
      return res.status(409).json({ ok: false, error: 'Another account already uses this e-mail address. Please sign in or use a different e-mail.' });
    }
    if (purpose === 'email') {
      const sessionAcct = customerAcctOfSession(req);
      if (!sessionAcct) return res.status(401).json({ ok: false, error: 'Please log in first.' });
      if (isCustomerBlacklisted(sessionAcct)) {
        const bl = getBlacklistInfo({ acct: sessionAcct });
        return blacklistReply(res, bl.reason);
      }
      if (emailAcct && emailAcct !== sessionAcct) {
        return res.status(409).json({ ok: false, error: 'Another account already uses this e-mail address. Please use a different e-mail.' });
      }
    }
    if (!ipMayAskForCode(req)) return res.status(429).json({ ok: false, error: 'Too many codes were requested from this network. Please try again in an hour.' });
    const issued = customerCodes.issue(purpose, emC.email);
    if (!issued.ok) return res.status(429).json({ ok: false, error: issued.error, waitSeconds: issued.waitSeconds });
    const mailRes = await mailCustomerCode(emC.email, issued.code, purpose === 'signup' ? 'Use this code to finish creating your account.' : 'Use this code to confirm your recovery e-mail.', `customer_${purpose}`);
    if (!mailRes.sent) {
      customerCodes.markSendFailed(purpose, emC.email);
      return res.status(503).json({
        ok: false,
        canSkip: true,
        error: mailRes.errorDetail?.message || 'We could not send the e-mail right now. Check the address, or continue without verifying and verify later.',
        errorDetail: mailRes.errorDetail
      });
    }
    return res.json({ ok: true });
  });

  // Forgot PIN, step 1: a code goes to the recovery e-mail saved on the account
  app.post('/api/customers/forgot', async (req: any, res: any) => {
    const rawInput = String(req.body?.phone ?? '').trim();
    const low = rawInput.toLowerCase();
    const digits = digitsOf(rawInput);
    if (!low.includes('@') && digits.length >= 8 && isPhoneBlacklisted(digits)) {
      const bl = getBlacklistInfo({ phone: digits });
      return blacklistReply(res, bl.reason);
    }
    if (low.includes('@')) {
      const emailAcct = findCustomerByEmail(low);
      if (isEmailBlacklisted(low) || (emailAcct && isCustomerBlacklisted(emailAcct))) {
        const bl = getBlacklistInfo({ acct: emailAcct, email: low });
        return blacklistReply(res, bl.reason);
      }
    }
    const gids = guardIds(req, digits || low);
    const waitNow = loginGuard.check('customer', gids);
    if (waitNow > 0) return lockedReply(res, waitNow);
    const acct = digits.length >= 10 ? lookupByPhone(digits) : null;
    if (!acct) {
      const w = loginGuard.fail('customer', gids);
      if (w > 0) return lockedReply(res, w);
      return res.status(404).json({ ok: false, error: 'Account not found.' });
    }
    if (isCustomerBlacklisted(acct)) {
      const bl = getBlacklistInfo({ acct });
      return blacklistReply(res, bl.reason);
    }
    if (!acct.email) return res.status(409).json({ ok: false, error: 'This account has no recovery e-mail yet. Log in with your phone number (leave the password box empty) and add one.' });
    if (acct.emailVerified === false) {
      return res.status(409).json({ ok: false, error: 'The recovery e-mail on this account was not verified yet. Please sign in with your password / PIN to verify your e-mail or contact the shop.' });
    }
    if (!ipMayAskForCode(req)) return res.status(429).json({ ok: false, error: 'Too many codes were requested from this network. Please try again in an hour.' });
    const issued = customerCodes.issue('reset', acct.customerNumber);
    if (!issued.ok) return res.status(429).json({ ok: false, error: issued.error, waitSeconds: issued.waitSeconds });
    const mailRes = await mailCustomerCode(acct.email, issued.code, 'Use this code to set a new password / PIN for your account.', 'customer_forgot_pin');
    if (!mailRes.sent) {
      return res.status(503).json({
        ok: false,
        error: mailRes.errorDetail?.message || 'We could not send the e-mail right now. Please try again in a few minutes, or call the shop.',
        errorDetail: mailRes.errorDetail
      });
    }
    return res.json({ ok: true, maskedEmail: maskCustomerEmail(acct.email) });
  });

  // Forgot PIN, step 2: code + new PIN, and the customer goes straight into the shop
  app.post('/api/customers/reset-pin', async (req: any, res: any) => {
    const digits = digitsOf(req.body?.phone);
    if (digits.length >= 8 && isPhoneBlacklisted(digits)) {
      const bl = getBlacklistInfo({ phone: digits });
      return blacklistReply(res, bl.reason);
    }
    const gids = guardIds(req, digits);
    const waitNow = loginGuard.check('customer', gids);
    if (waitNow > 0) return lockedReply(res, waitNow);
    const acct = digits.length >= 10 ? lookupByPhone(digits) : null;
    if (!acct) return res.status(404).json({ ok: false, error: 'Account not found.' });
    if (isCustomerBlacklisted(acct)) {
      const bl = getBlacklistInfo({ acct });
      return blacklistReply(res, bl.reason);
    }
    const pinC = checkPin(req.body?.newPin);
    if (!pinC.ok) return res.status(400).json({ ok: false, error: pinC.error });
    const v = customerCodes.verify('reset', acct.customerNumber, req.body?.code);
    if (v !== 'ok') {
      const w = loginGuard.fail('customer', gids);
      if (w > 0) return lockedReply(res, w);
      return res.status(400).json({ ok: false, error: codeProblem(v) });
    }
    const prevHash = acct.loginPinHash, prevVerified = acct.emailVerified;
    acct.loginPinHash = await bcryptHash(pinC.pin, 10);
    acct.emailVerified = true; // the code reached the owner of that e-mail
    if (!(await saveDiskAsync())) { acct.loginPinHash = prevHash; acct.emailVerified = prevVerified; return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' }); }
    if (isSupabaseConfigured()) {
      try {
        await upsertCustomerInSupabase(acct);
      } catch (e) {
        console.error('[supabase] customer reset-pin failed:', sanitizeErr(e));
        acct.loginPinHash = prevHash;
        acct.emailVerified = prevVerified;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    pushCustomerNow('customer PIN reset');
    accountPinGuard.clear(acct.customerNumber);
    loginGuard.success('customer', gids);
    revokeCustomerSessions(acct.customerNumber);
    revokeCallerSession?.(req);
    const session = createSession('customer', acct.customerNumber, { username: acct.username, customerNumber: acct.customerNumber });
    setSessionCookie(res, session.token);
    deps.noteCustomerSignIn?.(req, acct.customerNumber);
    return res.json({ ok: true, token: session.token, customer: publicCustomer(acct) });
  });

  // Signed in: set or change the recovery e-mail (needs the current PIN when there is one, and a code sent to the NEW address)
  app.post('/api/customers/set-email', async (req: any, res: any) => {
    const acct = customerAcctOfSession(req);
    if (!acct) return res.status(401).json({ ok: false, error: 'Please log in first.' });
    if (isCustomerBlacklisted(acct)) return blacklistReply(res, getBlacklistInfo({ acct }).reason);
    const rawGoogleToken = typeof req.body?.googleIdToken === 'string' ? req.body.googleIdToken.trim() : '';
    let resolvedEmail = '';
    let verified = false;
    if (rawGoogleToken) {
      const gVerified = await verifyFirebaseGoogleIdToken(rawGoogleToken);
      if (!gVerified.ok) return res.status(401).json({ ok: false, error: gVerified.error });
      resolvedEmail = gVerified.email;
      verified = true;
    } else {
      const emC = checkEmail(req.body?.email);
      if (!emC.ok) return res.status(400).json({ ok: false, error: emC.error });
      resolvedEmail = emC.email;
    }
    const emailAcct = findCustomerByEmail(resolvedEmail);
    if (isEmailBlacklisted(resolvedEmail) || (emailAcct && isCustomerBlacklisted(emailAcct))) {
      return blacklistReply(res, getBlacklistInfo({ acct: emailAcct, email: resolvedEmail }).reason);
    }
    if (emailAcct && emailAcct !== acct) {
      return res.status(409).json({ ok: false, error: 'Another account already uses this e-mail address. Please use a different e-mail.' });
    }
    if (await wrongCurrentPin(req, res, acct)) return;
    if (!rawGoogleToken) {
      if (req.body?.code) {
        const v = customerCodes.verify('email', resolvedEmail, req.body.code);
        if (v !== 'ok') return res.status(400).json({ ok: false, error: codeProblem(v) });
        verified = true;
      } else if (req.body?.skipVerify === true && customerCodes.sendFailedRecently('email', resolvedEmail)) {
        verified = false;
      } else {
        return res.status(400).json({ ok: false, error: 'Please select your Gmail account or enter the 6-digit verification code.' });
      }
    }
    const duplicateNow = findCustomerByEmail(resolvedEmail);
    if (duplicateNow && duplicateNow !== acct) {
      return res.status(409).json({ ok: false, error: 'Another account already uses this e-mail address. Please use a different e-mail.' });
    }
    const prev = { e: acct.email, v: acct.emailVerified };
    acct.email = resolvedEmail; acct.emailVerified = verified;
    invalidateCustomerIndex?.();
    if (!(await saveDiskAsync())) { acct.email = prev.e; acct.emailVerified = prev.v; invalidateCustomerIndex?.(); return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' }); }
    if (isSupabaseConfigured()) {
      try {
        await upsertCustomerInSupabase(acct);
      } catch (e) {
        console.error('[supabase] customer set-email failed:', sanitizeErr(e));
        acct.email = prev.e;
        acct.emailVerified = prev.v;
        invalidateCustomerIndex?.();
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    pushCustomerNow('customer recovery e-mail');
    return res.json({ ok: true, customer: publicCustomer(acct, { redactUntilPinSet: true }) });
  });

  // Signed in: change (or, for an old account without one, first set) the login PIN
  app.post('/api/customers/change-pin', async (req: any, res: any) => {
    const acct = customerAcctOfSession(req);
    if (!acct) return res.status(401).json({ ok: false, error: 'Please log in first.' });
    if (isCustomerBlacklisted(acct)) return blacklistReply(res, getBlacklistInfo({ acct }).reason);
    const pinC = checkPin(req.body?.newPin);
    if (!pinC.ok) return res.status(400).json({ ok: false, error: pinC.error });
    if (await wrongCurrentPin(req, res, acct)) return;
    const prev = acct.loginPinHash;
    const wasFirstPin = !prev;
    acct.loginPinHash = await bcryptHash(pinC.pin, 10);
    if (!(await saveDiskAsync())) { acct.loginPinHash = prev; return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' }); }
    if (isSupabaseConfigured()) {
      try {
        await upsertCustomerInSupabase(acct);
      } catch (e) {
        console.error('[supabase] customer change-pin failed:', sanitizeErr(e));
        acct.loginPinHash = prev;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    pushCustomerNow('customer PIN changed');
    accountPinGuard.clear(acct.customerNumber);
    if (wasFirstPin) {
      deps.noteCustomerSignIn?.(req, acct.customerNumber, { silent: true });
    }
    const currentSession = getSessionFromRequest(req);
    revokeCustomerSessions(acct.customerNumber, currentSession?.token);
    return res.json({ ok: true, customer: publicCustomer(acct) });
  });

  // Customer Profile Update (Validates ownership)
  app.post('/api/customers/update', async (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }

    const targetNumber = String(req.body?.customerNumber ?? '').trim();
    // Strictly prevent accessing or altering other customer or staff data
    if (session.role !== 'customer' || session.customerNumber !== targetNumber) {
      return res.status(403).json({ ok: false, error: 'Unauthorized to modify another account.' });
    }

    const acct = lookupByNum(targetNumber);
    if (!acct) return res.status(404).json({ ok: false, error: 'Account not found.' });
    if (isCustomerBlacklisted(acct)) {
      return blacklistReply(res, getBlacklistInfo({ acct }).reason);
    }
    if (!acct.loginPinHash) {
      return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first before editing your profile details.' });
    }

    const data = req.body?.data || {};
    if (data.phone !== undefined) {
      // A phone number can only belong to one account, and must be a real mobile number
      if (!isNepalMobile(data.phone)) {
        return res.status(400).json({ ok: false, error: 'Phone number must be 10 digits starting with 97 or 98.' });
      }
      if (isPhoneBlacklisted(data.phone)) {
        return blacklistReply(res, getBlacklistInfo({ phone: data.phone }).reason);
      }
      const phoneHolder = lookupByPhone(data.phone);
      if (phoneHolder && phoneHolder !== acct) {
        return res.status(409).json({ ok: false, error: 'Another account already uses this phone number.' });
      }
    }
    const prevAcct = { ...acct };
    const FIELD_MAX: Record<string, number> = {
      name: 80,
      phone: 15,
      district: 60,
      municipality: 80,
      wardNo: 10,
      place: 160
    };
    for (const [k, maxLen] of Object.entries(FIELD_MAX)) {
      if (data[k] !== undefined) acct[k] = String(data[k]).trim().slice(0, maxLen);
    }
    if (data.pin !== undefined) { // the customer shares (or removes) an exact delivery spot
      const pin = cleanPin(data.pin);
      if (pin) acct.pin = pin; else delete acct.pin;
    }

    // Propagate pin (and updated landmark note) to this customer's active orders so riders & managers see it immediately
    const touchedActiveOrders: { order: any; prevPin: any; prevPlace: any }[] = [];
    if (data.pin !== undefined && Array.isArray(shared.orders)) {
      const ACTIVE_STATUSES = new Set(['pending', 'accepted', 'out_for_delivery']);
      for (const o of shared.orders) {
        if (!o || o.customerNumber !== acct.customerNumber) continue;
        if (!ACTIVE_STATUSES.has(String(o.status || ''))) continue;
        touchedActiveOrders.push({ order: o, prevPin: o.pin, prevPlace: o.place });
        if (acct.pin) o.pin = acct.pin;
        else delete o.pin;
        if (data.place !== undefined) o.place = acct.place;
      }
    }

    if (data.username !== undefined) {
      const u = String(data.username).trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40);
      if (u && !shared.customers.some((c: any) => c !== acct && String(c.username || '').toLowerCase() === u)) {
        acct.username = u;
      }
    }

    let passwordUpdated = false;
    if (data.password !== undefined && String(data.password).trim().length >= 8) {
      acct.passHash = await bcryptHash(String(data.password).trim(), 12);
      delete acct.passSalt;
      passwordUpdated = true;
    }

    const restoreAcct = () => {
      for (const k of Object.keys(acct)) delete acct[k];
      Object.assign(acct, prevAcct);
      for (const entry of touchedActiveOrders) {
        if (entry.prevPin !== undefined) entry.order.pin = entry.prevPin;
        else delete entry.order.pin;
        if (entry.prevPlace !== undefined) entry.order.place = entry.prevPlace;
        else delete entry.order.place;
      }
      invalidateCustomerIndex?.();
    };
    invalidateCustomerIndex?.();

    if (!(await saveDiskAsync())) {
      restoreAcct();
      return res.status(500).json({ ok: false, error: 'Could not save your changes right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await upsertCustomerInSupabase(acct);
      } catch (e) {
        console.error('[supabase] customer update failed:', sanitizeErr(e));
        restoreAcct();
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save your changes right now. Please try again.' });
      }
    }
    if (touchedActiveOrders.length > 0) {
      shared.ov = (Number(shared.ov) || 0) + 1;
      broadcastRealtimeSync?.({
        ov: shared.ov,
        type: 'orders',
        targetCustomerNumbers: [String(acct.customerNumber)]
      });
      for (const entry of touchedActiveOrders) {
        broadcastRealtimeSync?.({
          type: 'tracking',
          orderId: String(entry.order.id),
          targetCustomerNumbers: [String(acct.customerNumber)]
        });
      }
    }
    if (passwordUpdated) {
      revokeCustomerSessions(acct.customerNumber, session.token);
    }
    pushCustomerNow('customer profile updated');
    return res.json({ ok: true, customer: publicCustomer(acct) });
  });

  // Individualized per-account experience preferences (strictly scoped to the authenticated customer session)
  app.post('/api/customers/preferences', async (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      return res.status(401).json({ ok: false, error: 'Please sign in to save your account preferences.' });
    }
    if (session.role !== 'customer' || !session.customerNumber) {
      return res.status(403).json({ ok: false, error: 'Only signed-in customer accounts can update personal preferences.' });
    }

    const acct = lookupByNum(String(session.customerNumber));
    if (!acct) {
      return res.status(404).json({ ok: false, error: 'Account not found.' });
    }
    if (isCustomerBlacklisted(acct)) {
      return blacklistReply(res, getBlacklistInfo({ acct }).reason);
    }
    if (!acct.loginPinHash) {
      return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const hasClosePopup = Object.prototype.hasOwnProperty.call(body, 'closeGridPopup');
    const hasAnim = Object.prototype.hasOwnProperty.call(body, 'gridAnimations');
    const hasMusic = Object.prototype.hasOwnProperty.call(body, 'gridMusic');
    const hasGridColumns = Object.prototype.hasOwnProperty.call(body, 'gridColumns');
    if (!hasClosePopup && !hasAnim && !hasMusic && !hasGridColumns) {
      return res.status(400).json({ ok: false, error: 'No valid preference fields provided.' });
    }
    if (hasClosePopup && typeof body.closeGridPopup !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'closeGridPopup must be a boolean.' });
    }
    if (hasAnim && typeof body.gridAnimations !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'gridAnimations must be a boolean.' });
    }
    if (hasMusic && typeof body.gridMusic !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'gridMusic must be a boolean.' });
    }
    if (
      hasGridColumns &&
      (typeof body.gridColumns !== 'number' ||
        !Number.isInteger(body.gridColumns) ||
        body.gridColumns < 1 ||
        body.gridColumns > 4)
    ) {
      return res.status(400).json({ ok: false, error: 'gridColumns must be 1, 2, 3, or 4.' });
    }

    const currentClosePopup =
      typeof acct.preferences?.closeGridPopup === 'boolean'
        ? acct.preferences.closeGridPopup
        : true;
    const nextClosePopup = hasClosePopup ? body.closeGridPopup : currentClosePopup;

    if (
      nextClosePopup &&
      ((hasAnim && body.gridAnimations === true) || (hasMusic && body.gridMusic === true))
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Turn off Close Grid Pop-up first to enable animations or music.'
      });
    }

    const currentRawCols = Number(acct.preferences?.gridColumns);
    const currentGridColumns: 1 | 2 | 3 | 4 =
      currentRawCols === 1 || currentRawCols === 2 || currentRawCols === 3 || currentRawCols === 4
        ? currentRawCols
        : 4;
    const nextGridColumns: 1 | 2 | 3 | 4 = hasGridColumns
      ? (body.gridColumns as 1 | 2 | 3 | 4)
      : currentGridColumns;

    const prevClosePopup = currentClosePopup;
    const prevAnim = prevClosePopup ? false : Boolean(acct.preferences?.gridAnimations);
    const prevMusic = prevClosePopup ? false : Boolean(acct.preferences?.gridMusic);
    const prevGridColumns = currentGridColumns;

    const nextPrefs = {
      closeGridPopup: nextClosePopup,
      gridAnimations: nextClosePopup
        ? false
        : hasAnim
        ? body.gridAnimations
        : Boolean(acct.preferences?.gridAnimations),
      gridMusic: nextClosePopup
        ? false
        : hasMusic
        ? body.gridMusic
        : Boolean(acct.preferences?.gridMusic),
      gridColumns: nextGridColumns
    };

    const unchanged =
      acct.preferences &&
      prevClosePopup === nextPrefs.closeGridPopup &&
      prevAnim === nextPrefs.gridAnimations &&
      prevMusic === nextPrefs.gridMusic &&
      prevGridColumns === nextPrefs.gridColumns;

    if (unchanged) {
      return res.json({ ok: true, customer: publicCustomer(acct) });
    }

    acct.preferences = nextPrefs;

    // Non-blocking coalesced persistence: keeps high-traffic grid/preference bursts O(1)
    // so they never stall checkouts, block the event loop, or race on Supabase overwrites.
    if (typeof persistShared === 'function') {
      persistShared();
    } else {
      void saveDiskAsync();
    }

    if (isSupabaseConfigured()) {
      enqueueSupabaseWrite(
        'cust_prefs',
        async () => {
          const prefsMap: Record<
            string,
            { closeGridPopup: boolean; gridAnimations: boolean; gridMusic: boolean; gridColumns: 1 | 2 | 3 | 4 }
          > = {};
          for (const c of shared.customers || []) {
            if (!c?.customerNumber || !c.preferences) continue;
            const cp =
              typeof c.preferences.closeGridPopup === 'boolean' ? c.preferences.closeGridPopup : true;
            const ga = cp ? false : Boolean(c.preferences.gridAnimations);
            const gm = cp ? false : Boolean(c.preferences.gridMusic);
            const rawGc = Number(c.preferences.gridColumns);
            const gc: 1 | 2 | 3 | 4 =
              rawGc === 1 || rawGc === 2 || rawGc === 3 || rawGc === 4 ? rawGc : 4;
            // Store only accounts with non-default preferences to keep payload compact even at 10,000+ accounts
            if (!cp || ga || gm || gc !== 4) {
              prefsMap[String(c.customerNumber)] = {
                closeGridPopup: cp,
                gridAnimations: ga,
                gridMusic: gm,
                gridColumns: gc
              };
            }
          }
          await saveVolatileNamespaceInSupabase('__cust_prefs', prefsMap);
        },
        { label: 'customerPreferences' }
      );
    }

    return res.json({ ok: true, customer: publicCustomer(acct) });
  });
}
