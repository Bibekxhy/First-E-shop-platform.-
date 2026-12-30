// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { LoginKind } from '../loginGuard.ts';
import { isSupabaseConfigured } from '../../db/supabaseAdmin.ts';
import { deleteAuthSessionsInSupabase, saveSettingsAndVersionsToSupabase, syncAllAuthSessionsToSupabase, upsertRevokedSessionInSupabase } from '../../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';
import { bcryptCompare, bcryptHash } from '../bcryptPool.ts';
import { LEGACY_DEFAULT_PIN, checkPin } from '../customerAuth.ts';
import crypto from 'crypto';

/** Everything the routes need from server.ts (loosely typed on purpose in this first pass). */
export type AuthRoutesDeps = Record<string, any>;

const safeHashEqual = (a: string, b: string): boolean => {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
};

export function registerAuthRoutes(app: any, deps: AuthRoutesDeps): void {
  const { digitsOf, guardIds, loginGuard, lockedReply, getCredentials, shared, samePhone, nudgeSentinelNow, noteHubSignIn, createSession, revokeCallerSession, setSessionCookie, getSessionFromRequest, sessions, persistSessions, clearSessionCookie, wasReplaced, wasBlacklistedReason, publicCustomer, emailVerificationCodes, codeCheckBlocked, noteWrongCode, requireRole, saveCredentials, persistShared, isCustomerBlacklisted, getBlacklistInfo, blacklistedTokenInfo, persistBlacklistedTokens, BLACKLIST_BLOCK_MSG, requireNotBlacklisted, findCustomerByNumber } = deps;
  const sessionBlacklistGuard = typeof requireNotBlacklisted === 'function' ? requireNotBlacklisted : (_req: any, _res: any, next: any) => next();
  const lookupCustomerByNumber = typeof findCustomerByNumber === 'function'
    ? findCustomerByNumber
    : (num: string) => (shared.customers || []).find((c: any) => c.customerNumber === num) || null;

  // Unified Confidential Login: authenticates Owner, Manager, or Customer through a single standard endpoint
  // with uniform error responses so no privileged roles or login paths are disclosed.
  app.post('/api/auth/unified-login', async (req: any, res: any) => {
    const identifier = String(req.body?.identifier ?? '').trim();
    const secretRaw = req.body?.password !== undefined && req.body?.password !== null ? req.body.password : req.body?.pin;
    const secret = secretRaw === undefined || secretRaw === null ? '' : String(secretRaw).trim();
    const backupCode = String(req.body?.backupCode ?? '').trim();
    const GENERIC_AUTH_ERROR = 'Invalid login details. Please check your credentials and try again.';

    if (!identifier) {
      return res.status(400).json({ ok: false, error: 'Please enter your mobile number or email.' });
    }

    const idLower = identifier.toLowerCase();
    const idDigits = digitsOf(identifier);
    const isEmailInput = idLower.includes('@');

    const finishOwnerAuth = (configuredOwnerId: string, gidsOwner: any) => {
      if (deps.ownerApprovalEnabled?.() && deps.knownDevices?.count('owner') > 0 && !deps.knownDevices.has('owner', deps.deviceInfoOf(req))) {
        if (backupCode) {
          if (!deps.ownerBackupCodes?.consume(backupCode)) {
            const w = loginGuard.fail('owner', gidsOwner);
            return w > 0 ? lockedReply(res, w) : res.status(401).json({ ok: false, error: 'That backup code is not right, or it was already used.' });
          }
        } else {
          const ask = deps.startOwnerApproval?.(req);
          if (ask?.ok) {
            loginGuard.success('owner', gidsOwner);
            return res.status(202).json({
              ok: false,
              pending: true,
              pendingId: ask.id,
              pollKey: ask.pollKey,
              expiresInSeconds: ask.expiresInSeconds,
              emailHint: ask.emailHint,
              message: `We sent a verification e-mail to ${ask.emailHint}. Open it and tap "Yes, it is me" to finish signing in.`
            });
          }
          if (ask?.reason === 'too-many') {
            return res.status(429).json({ ok: false, error: 'Too many sign-in requests from new devices this hour. Please wait a while, or use a backup code.' });
          }
        }
      }

      loginGuard.success('owner', gidsOwner);
      noteHubSignIn(req, 'owner');
      revokeCallerSession?.(req);
      const session = createSession('owner', configuredOwnerId);
      setSessionCookie(res, session.token);
      return res.json({
        ok: true,
        role: 'owner',
        token: session.token,
        user: { id: configuredOwnerId }
      });
    };

    // 1. Server-side check for administrator credentials
    const configuredOwnerId = String(getCredentials().ownerId || shared.settings?.ownerId || 'owner').trim().toLowerCase();
    const ownerHash = getCredentials().ownerPasswordHash || shared.settings?.ownerPasswordHash;
    const ownerPhones = [
      getCredentials().recoveryPhone,
      shared.settings?.recoveryPhone,
      shared.settings?.phone
    ].map((p) => digitsOf(String(p || ''))).filter((d) => d.length >= 8);
    const matchesOwnerId = Boolean(configuredOwnerId && idLower === configuredOwnerId);
    const matchesOwnerPhone = Boolean(!isEmailInput && idDigits.length >= 8 && ownerPhones.some((p) => samePhone(p, idDigits)));

    let failedOwnerPhoneGids: any = null;
    if (matchesOwnerId) {
      const gidsOwner = guardIds(req, idLower);
      const waitNow = loginGuard.check('owner', gidsOwner);
      if (waitNow > 0) return lockedReply(res, waitNow);
      if (ownerHash && secret && secret.length <= 72 && await bcryptCompare(secret, ownerHash)) {
        return finishOwnerAuth(configuredOwnerId, gidsOwner);
      }
      nudgeSentinelNow();
      const w = loginGuard.fail('owner', gidsOwner);
      return w > 0 ? lockedReply(res, w) : res.status(401).json({ ok: false, error: GENERIC_AUTH_ERROR });
    } else if (matchesOwnerPhone && ownerHash && secret && secret.length <= 72) {
      const gidsOwner = guardIds(req, configuredOwnerId || idDigits);
      if (loginGuard.check('owner', gidsOwner) === 0 && await bcryptCompare(secret, ownerHash)) {
        return finishOwnerAuth(configuredOwnerId, gidsOwner);
      }
      failedOwnerPhoneGids = gidsOwner;
    }

    // 2. Server-side check for manager credentials
    const configuredServiceId = String(getCredentials().serviceId || shared.settings?.serviceId || 'manager').trim().toLowerCase();
    const serviceHash = getCredentials().servicePasskeyHash || shared.settings?.servicePasskeyHash;
    const servicePhones = [
      shared.settings?.defaultDeliveryPhone,
      getCredentials().recoveryPhone,
      ...(Array.isArray(shared.settings?.deliveryDriverPhones) ? shared.settings.deliveryDriverPhones : [])
    ].map((p) => digitsOf(String(p || ''))).filter((d) => d.length >= 8);
    const matchesServiceId = Boolean(configuredServiceId && idLower === configuredServiceId);
    const matchesServicePhone = Boolean(!isEmailInput && idDigits.length >= 8 && servicePhones.some((p) => samePhone(p, idDigits)));

    let failedServicePhoneGids: any = null;
    if (matchesServiceId) {
      const gidsMgr = guardIds(req, idLower);
      const waitNow = loginGuard.check('manager', gidsMgr);
      if (waitNow > 0) return lockedReply(res, waitNow);
      if (serviceHash && secret && secret.length <= 72 && await bcryptCompare(secret, serviceHash)) {
        loginGuard.success('manager', gidsMgr);
        noteHubSignIn(req, 'manager');
        revokeCallerSession?.(req);
        const session = createSession('service', configuredServiceId);
        setSessionCookie(res, session.token);
        return res.json({
          ok: true,
          role: 'service',
          token: session.token,
          user: { id: configuredServiceId }
        });
      }
      const w = loginGuard.fail('manager', gidsMgr);
      return w > 0 ? lockedReply(res, w) : res.status(401).json({ ok: false, error: GENERIC_AUTH_ERROR });
    } else if (matchesServicePhone && serviceHash && secret && secret.length <= 72) {
      const gidsMgr = guardIds(req, configuredServiceId || idDigits);
      if (loginGuard.check('manager', gidsMgr) === 0 && await bcryptCompare(secret, serviceHash)) {
        loginGuard.success('manager', gidsMgr);
        noteHubSignIn(req, 'manager');
        revokeCallerSession?.(req);
        const session = createSession('service', configuredServiceId);
        setSessionCookie(res, session.token);
        return res.json({
          ok: true,
          role: 'service',
          token: session.token,
          user: { id: configuredServiceId }
        });
      }
      failedServicePhoneGids = gidsMgr;
    }

    const recordStaffPhoneFailures = (): number => {
      let wait = 0;
      if (failedOwnerPhoneGids) wait = Math.max(wait, loginGuard.fail('owner', failedOwnerPhoneGids));
      if (failedServicePhoneGids) wait = Math.max(wait, loginGuard.fail('manager', failedServicePhoneGids));
      return wait;
    };

    // 3. Standard customer account login
    const blacklistReply = (reason?: string) => {
      try { clearSessionCookie?.(res); } catch { /* ignore */ }
      return res.status(403).json({
        ok: false,
        blacklisted: true,
        ...(reason ? { blacklistReason: reason } : {}),
        error: BLACKLIST_BLOCK_MSG
      });
    };

    if (!isEmailInput && idDigits.length >= 8 && deps.isPhoneBlacklisted?.(idDigits)) {
      const bl = getBlacklistInfo ? getBlacklistInfo({ phone: idDigits }) : { reason: '' };
      return blacklistReply(bl.reason);
    }

    const findCustomerByPhone = (phone: string) =>
      typeof deps.findCustomerByPhone === 'function'
        ? deps.findCustomerByPhone(phone)
        : (shared.customers || []).find((c: any) => samePhone(c.phone, phone)) || null;
    const findCustomerByEmail = (email: string) =>
      typeof deps.findCustomerByEmail === 'function'
        ? deps.findCustomerByEmail(email)
        : (shared.customers || []).find((c: any) => String(c?.email || '').trim().toLowerCase() === email.toLowerCase()) || null;

    if (isEmailInput) {
      const emailAcct = findCustomerByEmail(idLower);
      if (deps.isEmailBlacklisted?.(idLower) || (emailAcct && isCustomerBlacklisted?.(emailAcct))) {
        const bl = getBlacklistInfo ? getBlacklistInfo({ acct: emailAcct, email: idLower }) : { reason: '' };
        return blacklistReply(bl.reason);
      }
    }

    const gidsCust = guardIds(req, (!isEmailInput && idDigits.length >= 10) ? idDigits : idLower);
    const waitCust = loginGuard.check('customer', gidsCust);
    if (waitCust > 0) return lockedReply(res, waitCust);

    let acct: any = null;
    if (isEmailInput) {
      acct = findCustomerByEmail(idLower);
    } else if (idDigits.length >= 10) {
      acct = findCustomerByPhone(idDigits);
    } else {
      acct = (shared.customers || []).find(
        (c: any) => String(c?.username || '').trim().toLowerCase() === idLower
      ) || null;
    }

    if (!acct) {
      nudgeSentinelNow();
      const w = Math.max(loginGuard.fail('customer', gidsCust), recordStaffPhoneFailures());
      if (w > 0) return lockedReply(res, w);
      return res.status(401).json({ ok: false, error: GENERIC_AUTH_ERROR });
    }

    if (isCustomerBlacklisted?.(acct)) {
      const bl = getBlacklistInfo ? getBlacklistInfo({ acct }) : { reason: '' };
      return blacklistReply(bl.reason);
    }

    const dkey = gidsCust.device || (gidsCust.ip ? `ip:${gidsCust.ip}` : '');
    const pinGuard = deps.accountPinGuard;
    if (acct.loginPinHash) {
      const accWait = pinGuard ? pinGuard.check(acct.customerNumber, dkey) : 0;
      if (accWait > 0) return lockedReply(res, accWait);
      if (!secret) {
        return res.status(401).json({ ok: false, needsPin: true, error: 'Please enter your password.' });
      }
      if (secret.length > 72 || !(await bcryptCompare(secret, acct.loginPinHash))) {
        const w = Math.max(
          loginGuard.fail('customer', gidsCust),
          pinGuard ? pinGuard.fail(acct.customerNumber, dkey) : 0,
          recordStaffPhoneFailures()
        );
        if (w > 0) return lockedReply(res, w);
        return res.status(401).json({ ok: false, error: GENERIC_AUTH_ERROR });
      }
      pinGuard?.clear(acct.customerNumber);
    } else {
      if (acct.email && acct.emailVerified === true) {
        return res.status(401).json({ ok: false, needsPin: true, error: 'Please use "Forgot password?" to set your password using your recovery e-mail.' });
      }
      const accWait = pinGuard ? pinGuard.check(acct.customerNumber, dkey) : 0;
      if (accWait > 0) return lockedReply(res, accWait);
      if (secret && secret !== LEGACY_DEFAULT_PIN) {
        const w = Math.max(
          loginGuard.fail('customer', gidsCust),
          pinGuard ? pinGuard.fail(acct.customerNumber, dkey) : 0,
          recordStaffPhoneFailures()
        );
        if (w > 0) return lockedReply(res, w);
        return res.status(401).json({ ok: false, error: GENERIC_AUTH_ERROR });
      }
    }

    loginGuard.success('customer', gidsCust);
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
      role: 'customer',
      token: session.token,
      customer: publicCustomer(acct, { redactUntilPinSet: true }),
      needsSetup: !acct.loginPinHash || !acct.email
    });
  });

  // Secure Staff & Owner Login (Verifies Bcrypt Hash & Issues HttpOnly Session)
  app.post('/api/auth/login', async (req: any, res: any) => {
    const role = String(req.body?.role || '').trim();
    const id = String(req.body?.id || '').trim();
    const password = String(req.body?.password || '').trim();

    if (!id || !password) {
      return res.status(400).json({ ok: false, error: 'ID/Phone and password are required.' });
    }

    const idLower = id.toLowerCase();
    const idDigits = digitsOf(id);

    // Lock-out timers per device, network address and account (see src/server/loginGuard.ts)
    const kind: LoginKind = role === 'service' ? 'manager' : 'owner';
    const gids = guardIds(req, idLower);
    const waitNow = loginGuard.check(kind, gids);
    if (waitNow > 0) return lockedReply(res, waitNow);
    const bad = (message: string) => {
      const w = loginGuard.fail(kind, gids);
      return w > 0 ? lockedReply(res, w) : res.status(401).json({ ok: false, error: message });
    };

    if (role === 'owner') {
      const configuredOwnerId = String(getCredentials().ownerId || shared.settings?.ownerId || 'owner').trim().toLowerCase();
      const hash = getCredentials().ownerPasswordHash || shared.settings?.ownerPasswordHash;

      const configuredPhones = [
        getCredentials().recoveryPhone,
        shared.settings?.recoveryPhone,
        shared.settings?.phone
      ].map((p) => digitsOf(String(p || ''))).filter((d) => d.length >= 8);

      const matchesId = Boolean(configuredOwnerId && idLower === configuredOwnerId);
      const matchesPhone = Boolean(idDigits.length >= 8 && configuredPhones.some((p) => samePhone(p, idDigits)));

      // Reject unregistered phone numbers or unrecognized IDs
      if (!matchesId && !matchesPhone) {
        nudgeSentinelNow(); // the saved login may have fallen back to the default: check the cloud copy now
        return bad('Incorrect Owner ID/Phone or Password.');
      }

      if (!hash) {
        return res.status(401).json({ ok: false, error: 'The owner password has not been set yet. Add OWNER_PASSWORD in your server environment settings, then restart the app.' });
      }

      const matches = await bcryptCompare(password, hash);
      if (!matches) {
        nudgeSentinelNow(); // the saved login may have fallen back to the default: check the cloud copy now
        return bad('Incorrect Owner ID/Phone or Password.');
      }

      // A device the shop has not seen before is not let in by the password alone (see src/server/ownerApproval.ts):
      // the owner approves it from an e-mail, or uses one of the paper backup codes. Known devices go straight in.
      if (deps.ownerApprovalEnabled?.() && deps.knownDevices.count('owner') > 0 && !deps.knownDevices.has('owner', deps.deviceInfoOf(req))) {
        const backup = String(req.body?.backupCode || '').trim();
        if (backup) {
          if (!deps.ownerBackupCodes.consume(backup)) return bad('That backup code is not right, or it was already used.');
        } else {
          const ask = deps.startOwnerApproval(req);
          if (ask.ok) {
            loginGuard.success(kind, gids); // the password was right: only the e-mail step is left
            return res.status(202).json({
              ok: false, pending: true, pendingId: ask.id, pollKey: ask.pollKey, expiresInSeconds: ask.expiresInSeconds, emailHint: ask.emailHint,
              message: `We sent an e-mail to ${ask.emailHint}. Open it and tap "Yes, it is me". This screen signs you in by itself.`
            });
          }
          if (ask.reason === 'too-many') return res.status(429).json({ ok: false, error: 'Too many sign-in requests from new devices this hour. Please wait a while, or use a backup code.' });
          // no owner e-mail is saved: there is nobody to ask, so the password decides (as before)
        }
      }

      loginGuard.success(kind, gids);
      noteHubSignIn(req, 'owner');
      revokeCallerSession?.(req);
      const session = createSession('owner', configuredOwnerId);
      setSessionCookie(res, session.token);
      return res.json({
        ok: true,
        token: session.token,
        role: 'owner',
        user: { id: configuredOwnerId }
      });
    }

    if (role === 'service') {
      const configuredServiceId = String(getCredentials().serviceId || shared.settings?.serviceId || 'manager').trim().toLowerCase();
      const hash = getCredentials().servicePasskeyHash || shared.settings?.servicePasskeyHash;

      const configuredPhones = [
        shared.settings?.defaultDeliveryPhone,
        getCredentials().recoveryPhone,
        ...(Array.isArray(shared.settings?.deliveryDriverPhones) ? shared.settings.deliveryDriverPhones : [])
      ].map((p) => digitsOf(String(p || ''))).filter((d) => d.length >= 8);

      const matchesId = Boolean(configuredServiceId && idLower === configuredServiceId);
      const matchesPhone = Boolean(idDigits.length >= 8 && configuredPhones.some((p) => samePhone(p, idDigits)));

      // Reject unregistered phone numbers or unrecognized IDs
      if (!matchesId && !matchesPhone) {
        return bad('Invalid Manager ID/Phone or Passkey.');
      }

      if (!hash) {
        return res.status(401).json({ ok: false, error: 'The manager passkey has not been set yet. The owner can set it, or add SERVICE_PASSKEY in your server environment settings.' });
      }

      const matches = await bcryptCompare(password, hash);
      if (!matches) {
        return bad('Invalid Manager ID/Phone or Passkey.');
      }

      loginGuard.success(kind, gids);
      noteHubSignIn(req, 'manager');
      revokeCallerSession?.(req);
      const session = createSession('service', configuredServiceId);
      setSessionCookie(res, session.token);
      return res.json({
        ok: true,
        token: session.token,
        role: 'service',
        user: { id: configuredServiceId }
      });
    }

    return res.status(400).json({ ok: false, error: 'Invalid login role specified.' });
  });

  // Logout endpoint (revokes both Bearer token and session cookie if both are present)
  app.post('/api/auth/logout', (req: any, res: any) => {
    const toRevoke = new Set<string>();
    const session = getSessionFromRequest(req);
    if (session && !session.token.startsWith('api:')) toRevoke.add(session.token);
    const authHeader = typeof req.header === 'function' ? req.header('authorization') : req.headers?.authorization;
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      const b = authHeader.slice(7).trim();
      if (b && !b.startsWith('int_') && sessions.has(b)) toRevoke.add(b);
    }
    const cookieTok = typeof req.cookies?.np_session === 'string' ? req.cookies.np_session.trim() : '';
    if (cookieTok && sessions.has(cookieTok)) toRevoke.add(cookieTok);

    const revoked: string[] = [];
    for (const tok of toRevoke) {
      if (sessions.delete(tok)) revoked.push(tok);
    }
    if (revoked.length > 0) {
      persistSessions();
      if (isSupabaseConfigured()) {
        enqueueSupabaseWrite(`session_del:${revoked[0]}`, () => deleteAuthSessionsInSupabase(revoked), { label: 'logoutDeleteSession' });
      }
    }
    clearSessionCookie(res);
    res.json({ ok: true, message: 'Logged out successfully.' });
  });

  // Check active session status (protected by sessionBlacklistGuard even when a token is present)
  app.use('/api/auth/session', sessionBlacklistGuard);
  app.get('/api/auth/session', (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      const bl = wasBlacklistedReason ? wasBlacklistedReason(req) : { blacklisted: false, reason: '' };
      const replaced = wasReplaced(req);
      if (bl.blacklisted || replaced) {
        try { clearSessionCookie(res); } catch { /* ignore */ }
      }
      return res.json({
        ok: true,
        authenticated: false,
        ...(replaced ? { replaced: true } : {}),
        ...(bl.blacklisted ? { blacklisted: true, ...(bl.reason ? { blacklistReason: bl.reason } : {}), ...(BLACKLIST_BLOCK_MSG ? { error: BLACKLIST_BLOCK_MSG } : {}) } : {})
      });
    }

    let customerData = null;
    if (session.role === 'customer') {
      const acct = session.customerNumber
        ? lookupCustomerByNumber(session.customerNumber)
        : null;
      if (!acct) {
        sessions.delete(session.token);
        persistSessions();
        if (isSupabaseConfigured()) {
          const tok = session.token;
          enqueueSupabaseWrite(`session_del:${tok}`, () => deleteAuthSessionsInSupabase([tok]), { label: 'missingAcctDeleteSession' });
        }
        try { clearSessionCookie(res); } catch { /* ignore */ }
        return res.json({ ok: true, authenticated: false });
      }
      if (isCustomerBlacklisted && isCustomerBlacklisted(acct)) {
        const bl = getBlacklistInfo ? getBlacklistInfo({ acct }) : { blocked: true, reason: '' };
        const nowMs = Date.now();
        sessions.delete(session.token);
        persistSessions();
        if (blacklistedTokenInfo) {
          blacklistedTokenInfo.set(session.token, { at: nowMs, reason: bl.reason || '' });
          persistBlacklistedTokens?.();
        }
        if (isSupabaseConfigured()) {
          const tok = session.token;
          const blReason = bl.reason || '';
          enqueueSupabaseWrite(`session_del:${tok}`, () => deleteAuthSessionsInSupabase([tok]), { label: 'blacklistedDeleteSession' });
          enqueueSupabaseWrite(`session_revoked:${tok}`, () => upsertRevokedSessionInSupabase(tok, 'blacklisted', nowMs, blReason), { label: 'blacklistedRevokeSession' });
        }
        try { clearSessionCookie(res); } catch { /* ignore */ }
        return res.json({
          ok: true,
          authenticated: false,
          blacklisted: true,
          ...(bl.reason ? { blacklistReason: bl.reason } : {}),
          ...(BLACKLIST_BLOCK_MSG ? { error: BLACKLIST_BLOCK_MSG } : {})
        });
      }
      customerData = publicCustomer(acct, { redactUntilPinSet: true });
    }

    return res.json({
      ok: true,
      authenticated: true,
      role: session.role,
      user: customerData || { id: session.userId, username: session.username, customerNumber: session.customerNumber },
      customer: customerData,
      session: {
        role: session.role,
        userId: session.userId,
        username: session.username,
        customerNumber: session.customerNumber,
        expiresAt: session.expiresAt
      }
    });
  });

  // Initial Owner Setup: switched off for good. Anyone who found a fresh or wiped server could otherwise claim the shop first.
  // The owner password comes from the server environment (OWNER_PASSWORD) or from a change made inside the app; there is no default.
  app.post('/api/auth/setup-owner', (_req: any, res: any) => {
    return res.status(403).json({ ok: false, error: 'Owner setup over the web is switched off. Set OWNER_PASSWORD in your server environment settings.' });
  });

  // Update Owner Credentials (Strictly requires active Owner session; optionally verifies email code)
  app.post('/api/auth/credentials/owner', requireRole('owner'), (req: any, res: any, next: any) => {
    const code = String(req.body?.code || '').trim();
    const ownerEmail = (shared.settings?.recoveryEmail || shared.settings?.email || '').trim().toLowerCase();
    if (code) {
      if (codeCheckBlocked?.(req, 'change_owner_credentials')) {
        return res.status(429).json({ ok: false, error: 'Too many wrong codes. Please wait an hour, then ask for a new code.' });
      }
      if (code.length !== 6 || !ownerEmail) {
        return res.status(400).json({ ok: false, error: 'Valid 6-digit verification code is required.' });
      }
      const key = `change_owner_credentials:${ownerEmail}`;
      const pending = emailVerificationCodes.get(key);
      if (!pending || Date.now() > pending.expiresAt) {
        emailVerificationCodes.delete(key);
        noteWrongCode?.(req, 'change_owner_credentials');
        return res.status(400).json({ ok: false, error: 'Verification code has expired or was not requested.' });
      }
      if (pending.attempts >= 5) {
        emailVerificationCodes.delete(key);
        return res.status(429).json({ ok: false, error: 'Too many incorrect attempts. Please request a new code.' });
      }
      const inputHash = crypto.createHash('sha256').update(code).digest('hex');
      if (!safeHashEqual(pending.codeHash, inputHash)) {
        pending.attempts++;
        noteWrongCode?.(req, 'change_owner_credentials');
        return res.status(400).json({ ok: false, error: 'Incorrect verification code. Please check your email.' });
      }
      (req as any).__codeKey = key; // the code is used up only when the change is really saved (a typo in the new ID must not waste it)
    }
    return next();
  }, async (req: any, res: any) => {
    const activeSession = getSessionFromRequest(req);
    if (!((req as any).__codeKey) && activeSession && (String(activeSession.token || '').startsWith('api:') || String(activeSession.token || '').startsWith('driver:'))) {
      return res.status(403).json({ ok: false, error: 'Temporary driver or integration keys cannot change owner credentials.' });
    }
    const currentPass = req.body?.currentPassword !== undefined ? String(req.body.currentPassword || '').trim() : '';
    if (!((req as any).__codeKey) && req.body?.currentPassword !== undefined) {
      const gids = guardIds(req, String(getCredentials().ownerId || 'owner').toLowerCase());
      const waitNow = loginGuard.check('owner', gids);
      if (waitNow > 0) return lockedReply(res, waitNow);
      const curHash = getCredentials().ownerPasswordHash || shared.settings?.ownerPasswordHash;
      if (!currentPass || !curHash || !(await bcryptCompare(currentPass, curHash))) {
        const w = loginGuard.fail('owner', gids);
        return w > 0 ? lockedReply(res, w) : res.status(401).json({ ok: false, error: 'Current owner password is incorrect.' });
      }
      loginGuard.success('owner', gids);
    }

    const newId = String(req.body?.ownerId || req.body?.id || '').trim().toLowerCase();
    const newPass = String(req.body?.ownerPassword || req.body?.newPassword || req.body?.password || '').trim();
    const recoveryPhone = String(req.body?.recoveryPhone || '').trim();

    if (newId) {
      if (newId.length < 3 || newId.length > 64) return res.status(400).json({ ok: false, error: 'Owner ID must be between 3 and 64 characters.' });
      if (!shared.settings) shared.settings = {};
      if (newId === String(getCredentials().serviceId || '').toLowerCase()) return res.status(400).json({ ok: false, error: 'That username is already used by the manager. Choose a different one.' });
      shared.settings.ownerId = newId;
    }
    if (newPass) {
      const pinCheck = checkPin(newPass);
      if (!pinCheck.ok) return res.status(400).json({ ok: false, error: pinCheck.error });
      if (!shared.settings) shared.settings = {};
      shared.settings.ownerPasswordHash = await bcryptHash(newPass, 12);
      delete shared.settings.ownerPassword;
    }
    if (recoveryPhone) {
      if (!shared.settings) shared.settings = {};
      shared.settings.recoveryPhone = recoveryPhone;
    }
    if (shared.settings) {
      shared.settings.isOwnerConfigured = true;
    }
    // The login itself reads the saved credentials, so the change must be saved THERE (permanently, two copies on disk)
    try {
      saveCredentials({
        ...(newId ? { ownerId: newId } : {}),
        ...(newPass ? { ownerPasswordHash: shared.settings.ownerPasswordHash } : {}),
        ...(recoveryPhone ? { recoveryPhone } : {})
      });
    } catch (err) {
      console.error('[auth] could not save the new owner login:', err);
      return res.status(500).json({ ok: false, error: 'The new login could not be saved on the server, so nothing was changed. Please try again.' });
    }
    if ((req as any).__codeKey) emailVerificationCodes.delete((req as any).__codeKey);
    shared.sv++;
    persistShared();
    if (isSupabaseConfigured()) {
      enqueueSupabaseWrite('settings_versions', () => saveSettingsAndVersionsToSupabase(shared), { label: 'ownerCredSettings' });
    }

    const session = getSessionFromRequest(req);
    let sessChanged = false;
    if (session && session.role === 'owner' && newId) {
      session.userId = newId;
      sessChanged = true;
    }
    if (newPass) {
      for (const [t, s] of sessions.entries()) {
        if (s.role === 'owner' && (!session || t !== session.token)) {
          sessions.delete(t);
          sessChanged = true;
        }
      }
    }
    if (sessChanged) {
      persistSessions();
      if (isSupabaseConfigured()) {
        const snap = Array.from(sessions.values());
        enqueueSupabaseWrite('sessions_all', () => syncAllAuthSessionsToSupabase(snap), { label: 'ownerCredSessions' });
      }
    }

    return res.json({ ok: true, message: 'Owner credentials updated successfully.' });
  });

  // Update Manager Credentials (Strictly requires active Owner/Service session; optionally verifies email code)
  app.post('/api/auth/credentials/service', requireRole('owner', 'service'), (req: any, res: any, next: any) => {
    const code = String(req.body?.code || '').trim();
    const ownerEmail = (shared.settings?.recoveryEmail || shared.settings?.email || '').trim().toLowerCase();
    if (code) {
      if (codeCheckBlocked?.(req, 'change_manager_credentials')) {
        return res.status(429).json({ ok: false, error: 'Too many wrong codes. Please wait an hour, then ask for a new code.' });
      }
      if (code.length !== 6 || !ownerEmail) {
        return res.status(400).json({ ok: false, error: 'Valid 6-digit verification code is required.' });
      }
      const key = `change_manager_credentials:${ownerEmail}`;
      const pending = emailVerificationCodes.get(key);
      if (!pending || Date.now() > pending.expiresAt) {
        emailVerificationCodes.delete(key);
        noteWrongCode?.(req, 'change_manager_credentials');
        return res.status(400).json({ ok: false, error: 'Verification code has expired or was not requested.' });
      }
      if (pending.attempts >= 5) {
        emailVerificationCodes.delete(key);
        return res.status(429).json({ ok: false, error: 'Too many incorrect attempts. Please request a new code.' });
      }
      const inputHash = crypto.createHash('sha256').update(code).digest('hex');
      if (!safeHashEqual(pending.codeHash, inputHash)) {
        pending.attempts++;
        noteWrongCode?.(req, 'change_manager_credentials');
        return res.status(400).json({ ok: false, error: 'Incorrect verification code. Please check your email.' });
      }
      (req as any).__codeKey = key;
    }
    return next();
  }, async (req: any, res: any) => {
    const activeSession = getSessionFromRequest(req);
    if (!((req as any).__codeKey) && activeSession && (String(activeSession.token || '').startsWith('api:') || String(activeSession.token || '').startsWith('driver:'))) {
      return res.status(403).json({ ok: false, error: 'Temporary driver or integration keys cannot change manager credentials.' });
    }
    if (!((req as any).__codeKey) && activeSession?.role === 'service' && process.env.OWNER_LOCK_MANAGER_CREDENTIALS === '1') {
      return res.status(403).json({ ok: false, error: 'Only the shop owner can change manager credentials.' });
    }
    const currentSecret = req.body?.currentPasskey !== undefined
      ? String(req.body.currentPasskey || '').trim()
      : req.body?.currentPassword !== undefined
      ? String(req.body.currentPassword || '').trim()
      : null;
    if (!((req as any).__codeKey) && currentSecret !== null) {
      const isOwnerCaller = activeSession?.role === 'owner';
      const kind: LoginKind = isOwnerCaller ? 'owner' : 'manager';
      const gids = guardIds(req, String(isOwnerCaller ? (getCredentials().ownerId || 'owner') : (getCredentials().serviceId || 'manager')).toLowerCase());
      const waitNow = loginGuard.check(kind, gids);
      if (waitNow > 0) return lockedReply(res, waitNow);
      const curHash = isOwnerCaller
        ? (getCredentials().ownerPasswordHash || shared.settings?.ownerPasswordHash)
        : (getCredentials().servicePasskeyHash || shared.settings?.servicePasskeyHash);
      if (!currentSecret || !curHash || !(await bcryptCompare(currentSecret, curHash))) {
        const w = loginGuard.fail(kind, gids);
        return w > 0 ? lockedReply(res, w) : res.status(401).json({ ok: false, error: 'Current password / passkey is incorrect.' });
      }
      loginGuard.success(kind, gids);
    }

    const newId = String(req.body?.serviceId || req.body?.id || '').trim().toLowerCase();
    const newPasskey = String(req.body?.servicePasskey || req.body?.newPasskey || req.body?.passkey || req.body?.password || '').trim();

    if (newId) {
      if (newId.length < 3 || newId.length > 64) return res.status(400).json({ ok: false, error: 'Manager ID must be between 3 and 64 characters.' });
      if (!shared.settings) shared.settings = {};
      if (newId === String(getCredentials().ownerId || shared.settings.ownerId || '').toLowerCase()) return res.status(400).json({ ok: false, error: 'That username is already used by the owner. Choose a different one.' });
      shared.settings.serviceId = newId;
    }
    if (newPasskey) {
      const pinCheck = checkPin(newPasskey);
      if (!pinCheck.ok) return res.status(400).json({ ok: false, error: pinCheck.error });
      if (!shared.settings) shared.settings = {};
      shared.settings.servicePasskeyHash = await bcryptHash(newPasskey, 12);
      delete shared.settings.servicePasskey;
    }
    try {
      saveCredentials({
        ...(newId ? { serviceId: newId } : {}),
        ...(newPasskey ? { servicePasskeyHash: shared.settings.servicePasskeyHash } : {})
      });
    } catch (err) {
      console.error('[auth] could not save the new manager login:', err);
      return res.status(500).json({ ok: false, error: 'The new login could not be saved on the server, so nothing was changed. Please try again.' });
    }
    if (activeSession?.role === 'service') {
      console.warn(`[security-audit] Manager session (${String(activeSession.userId || 'service')}) updated manager credentials from IP ${String(req.ip || 'unknown')}`);
    }
    if ((req as any).__codeKey) emailVerificationCodes.delete((req as any).__codeKey);
    shared.sv++;
    persistShared();
    if (isSupabaseConfigured()) {
      enqueueSupabaseWrite('settings_versions', () => saveSettingsAndVersionsToSupabase(shared), { label: 'serviceCredSettings' });
    }

    const session = getSessionFromRequest(req);
    let sessChanged = false;
    if (session && session.role === 'service' && newId) {
      session.userId = newId;
      sessChanged = true;
    }
    if (newPasskey) {
      for (const [t, s] of sessions.entries()) {
        if (s.role === 'service' && (!session || t !== session.token)) {
          sessions.delete(t);
          sessChanged = true;
        }
      }
    }
    if (sessChanged) {
      persistSessions();
      if (isSupabaseConfigured()) {
        const snap = Array.from(sessions.values());
        enqueueSupabaseWrite('sessions_all', () => syncAllAuthSessionsToSupabase(snap), { label: 'serviceCredSessions' });
      }
    }

    return res.json({ ok: true, message: 'Manager credentials updated successfully.' });
  });
}
