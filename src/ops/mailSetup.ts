/**
 * Mail Setup Inspector: adds a Gmail account as the shop's reset / backup e-mail, with a real login test.
 *
 * The owner types the Gmail address and the 16-letter Google App Password. The server then really logs in to Google
 * with them (never a guess, never a default), sends one test message, and only when every step passes is the account
 * saved. A progress percentage is reported on the way, and when a step fails the inspector says WHICH step failed,
 * WHY it most likely failed and WHAT to do. The password is never logged and never returned to the browser.
 */

import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

export type Blame = 'input' | 'code' | 'account' | 'google' | 'network' | 'server';

export interface Diagnosis {
  code: string;      // short machine name, e.g. 'bad-code'
  title: string;     // one line, plain language
  why: string;       // what most likely went wrong
  fix: string[];     // what to do next, in order
  blame: Blame;      // who must act: the owner's typing/account, Google, or the network
}

export interface SmtpProbe {
  lookup(host: string): Promise<string[]>;
  tcp(host: string, port: number, ms: number): Promise<void>;
  verify(user: string, pass: string, port: number): Promise<void>;
  send(user: string, pass: string, port: number, to: string, subject: string, text: string): Promise<void>;
}

export const GMAIL_HOST = 'smtp.gmail.com';

/** Google shows the code as 4 groups of 4 letters ("abcd efgh ijkl mnop"); spaces and dashes are not part of it. */
export const normalizeAppPassword = (raw: unknown): string => String(raw ?? '').replace(/[\s\- ]+/g, '').toLowerCase();

export const isGmailAddress = (email: string): boolean => /^[a-z0-9._%+\-]+@(gmail|googlemail)\.com$/i.test(email.trim());

/** Local checks that need no network. Returns null when the input looks right. */
export function precheck(emailRaw: unknown, passRaw: unknown): Diagnosis | null {
  const email = String(emailRaw ?? '').trim().toLowerCase();
  const rawPass = String(passRaw ?? '');
  const pass = normalizeAppPassword(rawPass);
  if (!email || !email.includes('@')) {
    return { code: 'no-email', title: 'The e-mail address is missing or not complete', why: 'An address looks like name@gmail.com.', fix: ['Type the full Gmail address.'], blame: 'input' };
  }
  if (!isGmailAddress(email)) {
    return { code: 'not-gmail', title: 'This is not a Gmail address', why: 'This check logs in to Google with an App Password, and App Passwords exist only for Gmail / Google accounts (@gmail.com).', fix: ['Use a @gmail.com address, or use the "code by e-mail" option below for another address.'], blame: 'input' };
  }
  if (!pass) {
    return { code: 'no-code', title: 'The 16-letter App Password is missing', why: 'Without it the server cannot log in to this Gmail.', fix: ['Open myaccount.google.com → Security → 2-Step Verification → App passwords.', 'Create one (name it "Shop") and copy the 16 letters.'], blame: 'input' };
  }
  if (/[0-9]/.test(pass) || /[^a-z]/.test(pass)) {
    return { code: 'looks-like-normal-password', title: 'This does not look like an App Password', why: 'A Google App Password is exactly 16 small letters (a to z) and nothing else. What you typed has digits or symbols, so it is probably your normal Gmail password. Google never accepts that for this.', fix: ['Do not type your normal Gmail password.', 'Make an App Password: Google Account → Security → 2-Step Verification → App passwords.', 'Copy the 16 letters Google shows (spaces do not matter).'], blame: 'code' };
  }
  if (pass.length !== 16) {
    const n = pass.length;
    return { code: 'wrong-length', title: `The code has ${n} letters, it must have exactly 16`, why: n < 16 ? 'Some letters are missing, most often the last group of 4 was cut when copying.' : 'Extra letters were pasted, for example a word before or after the code.', fix: ['Copy the code again from Google, all 4 groups of 4 letters.', 'Paste it into the box without any other text.'], blame: 'code' };
  }
  return null;
}

/** Turns a mail-server error into a clear diagnosis. `stage` says which step failed. */
export function diagnoseSmtpError(err: any, stage: 'dns' | 'connect' | 'login' | 'send' | 'save'): Diagnosis {
  const msg = String(err?.response || err?.message || err || '');
  const code = String(err?.code || '');
  const rc = Number(err?.responseCode || 0);
  const low = msg.toLowerCase();

  if (stage === 'dns') {
    return { code: 'network-dns', title: 'The server cannot find Google\'s mail server', why: 'The server\'s internet could not look up smtp.gmail.com. This is a network problem on the hosting side, not a wrong code.', fix: ['Wait a minute and try again.', 'If it keeps happening, the host\'s internet is blocked: restart the app from your hosting panel.'], blame: 'network' };
  }
  if (stage === 'connect') {
    return { code: 'network-blocked', title: 'The server cannot open a connection to Google mail', why: 'Both mail doors (port 587 and 465) did not answer. The hosting network is blocking outgoing mail or is offline. Your code was NOT tested yet, so it is not proven wrong.', fix: ['Try again in a few minutes.', 'If it never works, the host does not allow outgoing mail: use a hosting plan or an e-mail service that does.'], blame: 'network' };
  }
  if (stage === 'save') {
    return { code: 'save-failed', title: 'The login worked but it could not be saved on the server', why: 'Google accepted the code, but the server could not write it to its disk.', fix: ['Try again. If it repeats, the disk may be full (see the Disk Space agent in the Operations Center).'], blame: 'server' };
  }

  if (/application-specific password required|5\.7\.9|app password/i.test(msg)) {
    return { code: 'needs-app-password', title: 'Google says an App Password is required', why: 'Either 2-Step Verification is turned off on this Gmail (App Passwords only exist when it is on), or the code typed is the normal password.', fix: ['Turn on 2-Step Verification: myaccount.google.com → Security.', 'Then create the App Password and use the 16 letters.'], blame: 'account' };
  }
  if (/web ?login|webloginrequired|please log ?in via your web browser|5\.7\.14|critical security alert|suspicious/i.test(msg)) {
    return { code: 'google-security-block', title: 'Google blocked this login for safety', why: 'Google saw a login from a new place (the hosting server) and wants you to confirm it first.', fix: ['Open Gmail in a browser, look for the "Critical security alert" mail or notification and press "Yes, it was me".', 'Then try again right away.'], blame: 'google' };
  }
  if (/too many (login|sign.?in) attempts|454|4\.7\.0|temporar/i.test(msg) && rc !== 535) {
    return { code: 'too-many-attempts', title: 'Google asks you to wait', why: 'Too many login attempts in a short time, or Google is limiting this account for a while.', fix: ['Wait 15 to 30 minutes, then try once more.', 'Do not keep pressing the button, each try can extend the wait.'], blame: 'google' };
  }
  if (stage === 'login' && (code === 'EAUTH' || rc === 535 || /535|username and password not accepted|invalid credentials|badcredentials|authentication/i.test(msg))) {
    return { code: 'bad-code', title: 'Google rejected this address + code pair', why: 'The 16 letters are not the right App Password for this Gmail. Most common reasons: a typo or a letter mixed up when copying; the code was made for a different Gmail account; the code was deleted or replaced in Google; or 2-Step Verification was turned off after the code was made (this cancels every App Password).', fix: ['Check the Gmail address is the same account that made the code.', 'In Google → Security → App passwords: delete the old one and create a new one, then copy it again.', 'Make sure 2-Step Verification is ON.'], blame: 'code' };
  }
  if (/5\.4\.5|daily (user )?sending (quota|limit)|exceeded/i.test(msg)) {
    return { code: 'send-limit', title: 'This Gmail reached its sending limit for today', why: 'Google limits how many messages one account can send per day.', fix: ['Try again tomorrow, or use another Gmail.'], blame: 'google' };
  }
  if (['ETIMEDOUT', 'ESOCKET', 'ECONNECTION', 'ECONNRESET', 'ENOTFOUND', 'ECONNREFUSED', 'EDNS'].includes(code) || /timeout|timed out|getaddrinfo|socket|econn/i.test(msg)) {
    return { code: 'network-timeout', title: 'The connection to Google was lost during the check', why: 'The network dropped or was too slow in the middle of the login. The code was not judged.', fix: ['Try again in a minute.'], blame: 'network' };
  }
  if (stage === 'send') {
    return { code: 'send-failed', title: 'Login worked, but the test message could not be sent', why: msg.slice(0, 160) || 'Google refused the message.', fix: ['Try again in a few minutes.', 'If it repeats, send me this message so I can look at it.'], blame: 'google' };
  }
  return { code: 'unknown', title: 'The check failed for a reason I do not recognise', why: msg.slice(0, 160) || 'No message from the mail server.', fix: ['Try once more.', 'If it repeats, share this message with support: "' + (code || rc || 'mail check') + ': ' + msg.slice(0, 80).replace(/\s+/g, ' ') + '"'], blame: 'server' };
}

export type JobState = 'running' | 'awaiting-code' | 'done' | 'failed';
export interface JobView {
  id: string; state: JobState; percent: number; stage: string;
  email: string; diagnosis?: Diagnosis; steps: { name: string; ok: boolean | null }[]; finishedAt?: number;
}

export interface MailSetupOptions {
  smtp: SmtpProbe;
  /** Called only after every check passed. Must save the account (throws if it could not). */
  apply: (email: string, appPassword: string) => void | Promise<void>;
  log?: (m: string) => void;
  now?: () => number;
  /** the current shop name, read fresh every time (shown in the test mail) */
  shopName?: () => string;
  /**
   * When true the new Gmail is NOT saved after the login test. Instead a 6-digit code is e-mailed (from the new Gmail,
   * to the new Gmail) and the account is saved only after the owner types that code (see `confirm`).
   */
  requireCode?: boolean;
  randomCode?: () => string;   // tests only
  codeTtlMs?: number;          // how long the code works (default 10 minutes)
  maxCodeTries?: number;       // wrong codes allowed (default 5)
}

const STEPS = ['Checking what you typed', 'Finding Google\'s mail server', 'Opening a secure connection', 'Logging in with the 16-letter code', 'Sending a test message to yourself', 'Saving as your reset and backup e-mail'];
const STEPS_CODE = ['Checking what you typed', 'Finding Google\'s mail server', 'Opening a secure connection', 'Logging in with the 16-letter code', 'Sending a verification code to the new Gmail', 'Checking the code you type', 'Replacing your old Gmail'];

export function createMailSetup(opts: MailSetupOptions) {
  const now = opts.now || (() => Date.now());
  const log = opts.log || (() => {});
  const jobs = new Map<string, JobView>();
  const starts: number[] = [];
  let seq = 0;
  const STEPS_USED = opts.requireCode ? STEPS_CODE : STEPS;
  const ttl = opts.codeTtlMs ?? 10 * 60_000;
  const maxTries = opts.maxCodeTries ?? 5;
  const newCode = opts.randomCode || (() => String(randomInt(0, 1_000_000)).padStart(6, '0'));
  const hash = (v: string) => createHash('sha256').update(v).digest();
  // The App Password and the code hash live ONLY here, in memory, until the code is confirmed (never on disk, never sent to the browser).
  const pending = new Map<string, { email: string; pass: string; codeHash: Buffer; expires: number; tries: number }>();
  const dropPending = (id: string) => { pending.delete(id); };

  const setStep = (j: JobView, i: number, percent: number) => { j.stage = STEPS_USED[i]; j.percent = percent; j.steps.forEach((s, k) => { if (k < i) s.ok = true; }); };
  const fail = (j: JobView, i: number, d: Diagnosis) => { j.state = 'failed'; j.diagnosis = d; j.stage = STEPS_USED[i]; j.steps[i].ok = false; j.finishedAt = now(); log(`[mail-setup] failed at "${STEPS_USED[i]}": ${d.code}`); };

  async function run(j: JobView, email: string, pass: string) {
    try {
      const pre = precheck(email, pass);
      setStep(j, 0, 8);
      if (pre) return fail(j, 0, pre);

      setStep(j, 1, 22);
      try { const a = await opts.smtp.lookup(GMAIL_HOST); if (!a.length) throw new Error('no address'); } catch (e) { return fail(j, 1, diagnoseSmtpError(e, 'dns')); }

      setStep(j, 2, 40);
      let port = 587;
      try { await opts.smtp.tcp(GMAIL_HOST, 587, 8000); }
      catch { try { await opts.smtp.tcp(GMAIL_HOST, 465, 8000); port = 465; } catch (e) { return fail(j, 2, diagnoseSmtpError(e, 'connect')); } }

      setStep(j, 3, 62);
      try { await opts.smtp.verify(email, pass, port); } catch (e) { return fail(j, 3, diagnoseSmtpError(e, 'login')); }

      if (opts.requireCode) {
        setStep(j, 4, 78);
        const code = newCode();
        const shopLabel = (opts.shopName?.() || 'Your shop').replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || 'Your shop';
        try {
          await opts.smtp.send(email, pass, port, email, `${shopLabel}: your verification code`,
            `Your verification code is ${code}\n\nIt works for ${Math.round(ttl / 60_000)} minutes. Type it in the Owner Profile of ${shopLabel} to finish replacing your reset Gmail.\nIf you did not ask for this, ignore this message: nothing was changed.`);
        } catch (e) { return fail(j, 4, diagnoseSmtpError(e, 'send')); }
        pending.set(j.id, { email, pass, codeHash: hash(code), expires: now() + ttl, tries: 0 });
        j.steps.forEach((s, k) => { if (k <= 4) s.ok = true; });
        j.state = 'awaiting-code'; j.percent = 85; j.stage = `Enter the 6-digit code sent to ${email}`;
        log(`[mail-setup] code sent to ${email}`);
        return;
      }

      setStep(j, 4, 80);
      const shop = (opts.shopName?.() || 'Your shop').replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || 'Your shop';
      try { await opts.smtp.send(email, pass, port, email, `${shop} - e-mail connected`, `This Gmail is now the reset e-mail and the sender of ${shop}. Backups and codes will come from here, with the name ${shop}. If you did not do this, open the shop Owner Hub and change the Reset Email.`); }
      catch (e) { return fail(j, 4, diagnoseSmtpError(e, 'send')); }

      setStep(j, 5, 94);
      try { await opts.apply(email, pass); } catch (e) { return fail(j, 5, diagnoseSmtpError(e, 'save')); }

      j.steps.forEach((s) => { s.ok = true; });
      j.percent = 100; j.stage = 'All checks passed'; j.state = 'done'; j.finishedAt = now();
      log(`[mail-setup] connected ${email}`);
    } catch (e: any) {
      fail(j, 3, diagnoseSmtpError(e, 'login'));
    }
  }

  return {
    start(emailRaw: unknown, passRaw: unknown): { ok: true; id: string } | { ok: false; error: string; diagnosis?: Diagnosis } {
      const t = now();
      while (starts.length && t - starts[0] > 10 * 60_000) starts.shift();
      if (starts.length >= 6) return { ok: false, error: 'Too many tries in a short time. Wait 10 minutes (Google also blocks quick repeated logins).' };
      if (Array.from(jobs.values()).some((x) => x.state === 'running')) return { ok: false, error: 'A check is already running. Wait for it to finish.' };
      starts.push(t);
      for (const [k, v] of jobs) if (v.state === 'awaiting-code') { dropPending(k); jobs.delete(k); }   // a new try cancels an older waiting code
      const email = String(emailRaw ?? '').trim().toLowerCase();
      const pass = normalizeAppPassword(passRaw);
      const id = `ms${t.toString(36)}${++seq}`;
      const job: JobView = { id, state: 'running', percent: 2, stage: STEPS_USED[0], email, steps: STEPS_USED.map((name) => ({ name, ok: null })) };
      jobs.set(id, job);
      for (const [k, v] of jobs) if (v.finishedAt && t - v.finishedAt > 30 * 60_000) jobs.delete(k);
      void run(job, email, pass);   // the password lives only in this call; it is never stored on the job
      return { ok: true, id };
    },
    get: (id: string): JobView | null => {
      const j = jobs.get(id) || null;
      const p = pending.get(id);
      if (j && p && j.state === 'awaiting-code' && now() > p.expires) {
        dropPending(id);
        fail(j, 5, { code: 'code-expired', title: 'The code ran out of time', why: `A code works for ${Math.round(ttl / 60_000)} minutes only.`, fix: ['Press "Send code" again to get a new one.'], blame: 'input' });
      }
      return j;
    },
    /** The owner typed the 6-digit code: check it, and only if it is right replace the old Gmail. */
    async confirm(id: string, codeRaw: unknown): Promise<{ ok: true; email: string } | { ok: false; error: string; attemptsLeft?: number; final?: boolean }> {
      const j = this.get(id);
      if (!j) return { ok: false, error: 'This check is no longer available. Start it again.', final: true };
      const p = pending.get(id);
      if (!p || j.state !== 'awaiting-code') return { ok: false, error: j.state === 'failed' ? (j.diagnosis?.title || 'This check failed. Start it again.') : 'There is no code waiting for this check.', final: true };
      const typed = String(codeRaw ?? '').replace(/\D/g, '');
      if (typed.length !== 6) return { ok: false, error: 'Type the full 6-digit code from the e-mail.', attemptsLeft: maxTries - p.tries };
      const right = timingSafeEqual(hash(typed), p.codeHash);
      if (!right) {
        p.tries++;
        const left = maxTries - p.tries;
        if (left <= 0) {
          dropPending(id);
          fail(j, 5, { code: 'too-many-wrong-codes', title: 'Too many wrong codes', why: `The code was typed wrong ${maxTries} times, so it was cancelled to keep the shop safe.`, fix: ['Press "Send code" to get a new code.'], blame: 'input' });
          return { ok: false, error: 'Too many wrong codes. Press "Send code" to get a new one.', attemptsLeft: 0, final: true };
        }
        return { ok: false, error: `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, attemptsLeft: left };
      }
      setStep(j, 6, 96);
      j.steps[5].ok = true;
      try { await opts.apply(p.email, p.pass); }
      catch (e) { dropPending(id); fail(j, 6, diagnoseSmtpError(e, 'save')); return { ok: false, error: 'The code was right but the new Gmail could not be saved. Nothing was changed.', final: true }; }
      dropPending(id);
      j.steps.forEach((s) => { s.ok = true; });
      j.percent = 100; j.stage = 'Your old Gmail was replaced'; j.state = 'done'; j.finishedAt = now();
      log(`[mail-setup] replaced reset Gmail with ${p.email}`);
      return { ok: true, email: p.email };
    }
  };
}
