// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { codeEmailBody } from '../codeMail.ts';
import { cleanShopName, codeSubject, escapeHtml } from '../../ops/mailIdentity.ts';
import { isSupabaseConfigured } from '../../db/supabaseAdmin.ts';
import { saveSettingsAndVersionsToSupabase, syncAllAuthSessionsToSupabase } from '../../db/supabaseRepo.ts';
import { parseSmtpError } from '../../ops/smtpErrorParser.ts';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

/** Everything the routes need from server.ts (loosely typed on purpose in this first pass). */
export type OwnerResetRoutesDeps = Record<string, any>;

const safeHashEqual = (a: string, b: string): boolean => {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
};

export function registerOwnerResetRoutes(app: any, deps: OwnerResetRoutesDeps): void {
  const { shared, getSessionFromRequest, codeSendAllowed, emailCooldowns, emailVerificationCodes, emailQueue, codeCheckBlocked, noteWrongCode, pendingResetTokens, resetTokenKey, saveCredentials, persistShared, sessions, persistSessions, clearSessionCookie, loginGuard, guardIds } = deps;
  // Send real 6-digit verification code
  app.post('/api/auth/send-verification-code', async (req: any, res: any) => {
    try {
      let email = String(req.body?.email || '').trim().toLowerCase();
      const purpose = String(req.body?.purpose || 'forgot_password').trim();
      const role: 'owner' | 'service' = req.body?.role === 'service' ? 'service' : 'owner';

      if (purpose === 'change_email') {
        return res.status(410).json({ ok: false, error: 'This way of changing the Reset Email was removed. Use Owner profile > Reset Email (Gmail + App Password).' });
      }
      if (purpose !== 'forgot_password' && purpose !== 'change_owner_credentials' && purpose !== 'change_manager_credentials') {
        return res.status(400).json({ ok: false, error: 'Invalid verification purpose.' });
      }

      // Auto-resolve store recovery email for credential changes
      if (!email || purpose === 'change_owner_credentials' || purpose === 'change_manager_credentials') {
        const registeredEmail = (shared.settings?.recoveryEmail || shared.settings?.email || '').trim().toLowerCase();
        if (purpose === 'change_owner_credentials' || purpose === 'change_manager_credentials') {
          if (!registeredEmail) {
            return res.status(400).json({ ok: false, error: 'No registered recovery email found for this store. Please set a Reset Email first.' });
          }
          email = registeredEmail;
        } else if (!email) {
          email = registeredEmail;
        }
      }

      if (!email || !email.includes('@') || !email.includes('.')) {
        return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
      }

      // Codes that change the shop's logins or reset e-mail are only for a signed-in owner
      if (purpose !== 'forgot_password' && getSessionFromRequest(req)?.role !== 'owner') {
        return res.status(403).json({ ok: false, error: 'Owner sign-in required.' });
      }
      if (!codeSendAllowed(req, purpose)) {
        return res.status(429).json({ ok: false, error: 'Too many code requests. Please wait an hour before asking again.' });
      }

      // Cooldown check (30 seconds between requests)
      const key = `${purpose}:${email}`;
      const lastSent = emailCooldowns.get(key);
      if (lastSent && Date.now() - lastSent < 30 * 1000) {
        return res.status(429).json({ ok: false, error: 'Please wait 30 seconds before requesting another code.' });
      }

      if (purpose === 'forgot_password') {
        const ownerEmail = (shared.settings?.recoveryEmail || shared.settings?.email || '').trim().toLowerCase();
        // Constant-time check and account enumeration prevention
        if (!ownerEmail || !safeHashEqual(email, ownerEmail)) {
          return res.status(400).json({
            ok: false,
            error: 'Email does not match the registered Reset Email for this store.'
          });
        }
      }

      // Generate cryptographically secure random 6-digit code
      const rawCode = crypto.randomInt(100000, 1000000).toString();
      const codeHash = crypto.createHash('sha256').update(rawCode).digest('hex');

      emailVerificationCodes.set(key, {
        codeHash,
        role,
        expiresAt: Date.now() + 10 * 60 * 1000, // 10 minutes
        attempts: 0,
      });
      emailCooldowns.set(key, Date.now());

      // The code itself is never written to the log (anyone who can read the log could use it)
      console.log(`[AUTH CODE] a ${purpose} code was created`);

      let sent = false;
      let lastSendResult: Awaited<ReturnType<typeof emailQueue.sendInline>> | null = null;
      {
        const shopLabel = cleanShopName(shared.settings?.shopName);
        const subject = codeSubject(purpose, shopLabel);
        const r = await emailQueue.sendInline({
          kind: 'verify-code',
          purpose,
          key: `code:${purpose}:${email}:${codeHash.slice(0, 16)}`,
          to: email,
          subject,
          ...codeEmailBody({ shop: shopLabel, heading: `${shopLabel} Security Verification`, intro: `You requested a security verification code for your ${shopLabel} account.`, code: rawCode, footer: 'If you did not request this, please secure your account immediately.' })
        });
        lastSendResult = r;
        sent = r.sent;
      }

      const isCredentialChange = purpose === 'change_owner_credentials' || purpose === 'change_manager_credentials';
      // SECURITY: a code that could not be e-mailed is shown ONLY to a signed-in owner (who is already trusted).
      // Showing it to anybody would let a stranger reset the owner password using the shop's public e-mail address.
      const askerIsOwner = getSessionFromRequest(req)?.role === 'owner';
      const devOtpOptIn = process.env.NODE_ENV !== 'production' && process.env.ENABLE_DEV_OTP === 'true';
      const mayShowCode = !sent && (devOtpOptIn || (askerIsOwner && purpose !== 'forgot_password'));
      if (!sent && !mayShowCode) {
        emailVerificationCodes.delete(`${purpose}:${email}`);
        emailCooldowns.delete(`${purpose}:${email}`); // a refused request must not lock the real owner out for 30 seconds
        const parsed = parseSmtpError(lastSendResult?.rawError || lastSendResult?.trace?.error, {
          reason: lastSendResult?.reason,
          audience: purpose === 'forgot_password' ? (role === 'service' ? 'staff' : 'owner') : 'staff'
        });
        return res.status(503).json({
          ok: false,
          error: parsed.message,
          errorDetail: {
            ...parsed,
            ...(lastSendResult?.trace?.source ? { source: lastSendResult.trace.source } : {})
          }
        });
      }
      const responsePayload: any = {
        ok: true,
        sent,
        message: sent
          ? 'Verification code sent. Please check your email inbox.'
          : `Verification code generated: ${rawCode} (the e-mail could not be sent right now: use this code to authorize).`
      };
      if (!isCredentialChange) {
        responsePayload.email = email;
      }
      if (!sent && mayShowCode) {
        responsePayload.devCode = rawCode;
      } else if (sent && devOtpOptIn) {
        responsePayload.devCode = rawCode;
      }

      return res.json(responsePayload);
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: 'Unable to dispatch verification code.' });
    }
  });

  // Verify 6-digit code and issue single-use reset token
  app.post('/api/auth/verify-code', (req: any, res: any) => {
    try {
      let email = String(req.body?.email || '').trim().toLowerCase();
      const code = String(req.body?.code || '').trim();
      const purpose = String(req.body?.purpose || 'forgot_password').trim();
      const reqRole: 'owner' | 'service' = req.body?.role === 'service' ? 'service' : 'owner';

      if (purpose === 'change_email') {
        return res.status(410).json({ ok: false, error: 'This way of changing the Reset Email was removed. Use Owner profile > Reset Email (Gmail + App Password).' });
      }
      if (purpose !== 'forgot_password' && purpose !== 'change_owner_credentials' && purpose !== 'change_manager_credentials') {
        return res.status(400).json({ ok: false, error: 'Invalid verification purpose.' });
      }
      if (purpose !== 'forgot_password' && getSessionFromRequest(req)?.role !== 'owner') {
        return res.status(403).json({ ok: false, error: 'Owner sign-in required.' });
      }

      if (!email || purpose === 'change_owner_credentials' || purpose === 'change_manager_credentials') {
        email = (shared.settings?.recoveryEmail || shared.settings?.email || '').trim().toLowerCase();
      }

      if (!email || !code || code.length !== 6) {
        return res.status(400).json({ ok: false, error: 'Valid 6-digit code is required.' });
      }

      const key = `${purpose}:${email}`;
      if (codeCheckBlocked(req, purpose)) {
        return res.status(429).json({ ok: false, error: 'Too many wrong codes. Please wait an hour, then ask for a new code.' });
      }
      const pending = emailVerificationCodes.get(key);

      if (!pending || Date.now() > pending.expiresAt) {
        emailVerificationCodes.delete(key);
        noteWrongCode(req, purpose); // guessing without even asking for a code counts too
        return res.status(400).json({ ok: false, error: 'Verification code has expired or was not requested.' });
      }

      if (pending.attempts >= 5) {
        emailVerificationCodes.delete(key);
        return res.status(429).json({ ok: false, error: 'Too many incorrect attempts. Please request a new code.' });
      }

      const inputHash = crypto.createHash('sha256').update(code).digest('hex');
      if (!safeHashEqual(pending.codeHash, inputHash)) {
        pending.attempts++;
        noteWrongCode(req, purpose);
        return res.status(400).json({ ok: false, error: 'Incorrect verification code. Please check your email.' });
      }

      const resolvedRole: 'owner' | 'service' = pending.role === 'service' || reqRole === 'service' ? 'service' : 'owner';

      // Code is single-use: consume immediately
      emailVerificationCodes.delete(key);

      // For credential changes
      if (purpose === 'change_owner_credentials' || purpose === 'change_manager_credentials') {
        return res.json({
          ok: true,
          verified: true,
          message: 'Security code verified successfully.'
        });
      }

      // For password/passkey reset: issue a cryptographically random single-use token valid for 5 minutes
      const resetToken = crypto.randomBytes(32).toString('hex');
      pendingResetTokens.set(resetTokenKey(resetToken), {
        email,
        role: resolvedRole,
        expiresAt: Date.now() + 5 * 60 * 1000
      });

      return res.json({
        ok: true,
        verified: true,
        resetToken,
        message: 'Code verified successfully.'
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: 'Verification error.' });
    }
  });

  // Complete Password Reset using validated resetToken
  app.post('/api/auth/reset-password', async (req: any, res: any) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const resetToken = String(req.body?.resetToken || '').trim();
      const newPassword = String(req.body?.newPassword || '').trim();
      const reqRole: 'owner' | 'service' | undefined =
        req.body?.role === 'service' ? 'service' : req.body?.role === 'owner' ? 'owner' : undefined;

      if (!email || !resetToken || !newPassword) {
        return res.status(400).json({ ok: false, error: 'Valid email, reset token, and new password required.' });
      }

      const tokenRecord = pendingResetTokens.get(resetTokenKey(resetToken));
      const targetRole: 'owner' | 'service' =
        tokenRecord?.role === 'service' ? 'service' : 'owner';

      if (
        !tokenRecord ||
        tokenRecord.expiresAt < Date.now() ||
        tokenRecord.email !== email ||
        (reqRole && tokenRecord.role && reqRole !== tokenRecord.role)
      ) {
        pendingResetTokens.delete(resetTokenKey(resetToken));
        return res.status(403).json({ ok: false, error: 'Invalid or expired password reset token. Please verify again.' });
      }

      const minLen = targetRole === 'service' ? 4 : 8;
      if (newPassword.length < minLen) {
        return res.status(400).json({
          ok: false,
          error:
            targetRole === 'service'
              ? 'New manager passkey must be at least 4 characters.'
              : 'Valid email, reset token, and new password (min 8 chars) required.'
        });
      }

      // Consume reset token immediately
      pendingResetTokens.delete(resetTokenKey(resetToken));

      if (!shared.settings) shared.settings = {};
      if (targetRole === 'service') {
        shared.settings.servicePasskeyHash = await bcrypt.hash(newPassword, 12);
        delete shared.settings.servicePasskey;
        try {
          saveCredentials({ servicePasskeyHash: shared.settings.servicePasskeyHash });
        } catch (err) {
          console.error('[auth] could not save the reset manager passkey:', err);
          return res.status(500).json({ ok: false, error: 'The new passkey could not be saved on the server, so nothing was changed. Please try again.' });
        }
      } else {
        shared.settings.ownerPasswordHash = await bcrypt.hash(newPassword, 12);
        shared.settings.isOwnerConfigured = true;
        delete shared.settings.ownerPassword;
        try {
          saveCredentials({ ownerPasswordHash: shared.settings.ownerPasswordHash });
        } catch (err) {
          console.error('[auth] could not save the reset owner password:', err);
          return res.status(500).json({ ok: false, error: 'The new password could not be saved on the server, so nothing was changed. Please try again.' });
        }
      }
      shared.sv++;
      persistShared();
      if (isSupabaseConfigured()) {
        await saveSettingsAndVersionsToSupabase(shared).catch(() => {});
      }

      // Invalidate all existing sessions for that role
      let sessionsRevoked = false;
      for (const [t, s] of sessions.entries()) {
        if (s.role === targetRole) {
          sessions.delete(t);
          sessionsRevoked = true;
        }
      }
      if (sessionsRevoked) {
        persistSessions();
        if (isSupabaseConfigured()) {
          await syncAllAuthSessionsToSupabase(sessions.values()).catch(() => {});
        }
      }
      clearSessionCookie(res);
      if (loginGuard && guardIds) {
        const gKind = targetRole === 'service' ? 'manager' : 'owner';
        const acctName = targetRole === 'service' ? String(shared.settings?.serviceId || 'manager') : String(shared.settings?.ownerId || 'owner');
        loginGuard.success(gKind, guardIds(req, acctName));
      }

      return res.json({
        ok: true,
        message:
          targetRole === 'service'
            ? 'Manager passkey reset successfully. Please sign in.'
            : 'Owner password reset successfully. Please sign in.'
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: 'Failed to reset password.' });
    }
  });
}
