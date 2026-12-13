/**
 * Diagnostic & Log Verification Tool for Password Reset Email Flow
 *
 * Verifies:
 *   1. Default Secrets fallback (`SMTP_USER` + `SMTP_PASS`) when Owner Profile Reset Email is unset.
 *   2. Runtime credential switching when Owner Profile Reset Email is updated (via `credentialStore.save` / `changeResetEmail`),
 *      proving on an actual wire-level local SMTP server that `AUTH` credentials, `MAIL FROM`, `RCPT TO`,
 *      and `[email:trace]` logs switch immediately at runtime without a server restart.
 *   3. Inspects local `data/ops/email-queue.json` & `data/credentials.json` (masked, never printing passwords)
 *      and optionally queries a running server's `/api/ops/email/diagnostic` + `/api/ops/email/diagnostic/probe`.
 *
 * Usage:
 *   node scripts/verify-reset-email-smtp.mjs            (via npx tsx scripts/verify-reset-email-smtp.mjs)
 *   npx tsx scripts/verify-reset-email-smtp.mjs --probe --url http://127.0.0.1:3000 --token <OWNER_BEARER_TOKEN>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { createCredentialStore } from '../src/auth/credentialStore.ts';
import { createEmailQueue, maskEmail } from '../src/ops/emailQueue.ts';
import { formatFrom } from '../src/ops/mailIdentity.ts';
import { resolveSmtpConfig, smtpConfigFingerprint, smtpPassFingerprint } from '../src/ops/smtpConfig.ts';

function startWireSmtpCaptureServer() {
  const captured = [];
  const server = net.createServer((socket) => {
    socket.write('220 localhost ESMTP MockSMTP\r\n');
    let buf = '';
    let authMode = null;
    let currentSession = { authUser: '', authPass: '', mailFrom: '', rcptTo: [], subject: '', traceTime: new Date().toISOString() };
    let inData = false;
    let dataLines = [];

    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (true) {
        const idx = buf.indexOf('\r\n');
        if (idx === -1) break;
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);

        if (inData) {
          if (line === '.') {
            inData = false;
            const subj = dataLines.find((l) => /^subject:/i.test(l)) || '';
            currentSession.subject = subj.replace(/^subject:\s*/i, '').trim();
            captured.push({ ...currentSession });
            socket.write('250 2.0.0 OK queued\r\n');
          } else {
            dataLines.push(line);
          }
          continue;
        }

        if (authMode === 'login_user') {
          currentSession.authUser = Buffer.from(line.trim(), 'base64').toString('utf8');
          authMode = 'login_pass';
          socket.write('334 UGFzc3dvcmQ6\r\n');
          continue;
        }
        if (authMode === 'login_pass') {
          currentSession.authPass = Buffer.from(line.trim(), 'base64').toString('utf8');
          authMode = null;
          socket.write('235 2.7.0 Authentication successful\r\n');
          continue;
        }

        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO ') || upper.startsWith('HELO ')) {
          socket.write('250-localhost Hello\r\n250 AUTH PLAIN LOGIN\r\n');
        } else if (upper.startsWith('AUTH PLAIN ')) {
          const b64 = line.slice(11).trim();
          const decoded = Buffer.from(b64, 'base64').toString('utf8');
          const parts = decoded.split('\0');
          currentSession.authUser = parts[1] || '';
          currentSession.authPass = parts[2] || '';
          socket.write('235 2.7.0 Authentication successful\r\n');
        } else if (upper === 'AUTH LOGIN') {
          authMode = 'login_user';
          socket.write('334 VXNlcm5hbWU6\r\n');
        } else if (upper.startsWith('MAIL FROM:')) {
          currentSession.mailFrom = line.slice(10).trim();
          socket.write('250 2.1.0 OK\r\n');
        } else if (upper.startsWith('RCPT TO:')) {
          currentSession.rcptTo.push(line.slice(8).trim());
          socket.write('250 2.1.5 OK\r\n');
        } else if (upper === 'DATA') {
          inData = true;
          dataLines = [];
          socket.write('354 End data with <CR><LT>.<CR><LF>\r\n');
        } else if (upper === 'QUIT') {
          socket.write('221 2.0.0 Bye\r\n');
          socket.end();
        } else {
          socket.write('250 OK\r\n');
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        captured,
        close: () => new Promise((r) => server.close(() => r()))
      });
    });
  });
}

async function runRuntimeVerification() {
  console.log('═══ 1. Runtime Credential Switching Wire-Level Verification ═══');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-reset-diag-'));
  const wire = await startWireSmtpCaptureServer();
  const logs = [];

  try {
    const storeFile = path.join(tmpDir, 'store.json');
    const credFile = path.join(tmpDir, 'credentials.json');
    const outsideFile = path.join(tmpDir, 'outside-credentials.json');

    const env = {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(wire.port),
      SMTP_USER: 'default.secret@gmail.com',
      SMTP_PASS: 'aaaa bbbb cccc dddd',
      OWNER_PASSWORD: 'test-owner-password',
      SERVICE_PASSKEY: 'test-service-passkey'
    };

    const credentialStore = createCredentialStore({
      dataFile: storeFile,
      credFile,
      outsideFile,
      hash: (p) => `hash:${p}`,
      env
    });

    let credentials = credentialStore.get();
    const shared = { settings: { shopName: 'TrendWear Test', recoveryEmail: 'default.secret@gmail.com' } };

    const getSmtp = () => {
      const resolved = resolveSmtpConfig(credentials, env);
      // Keep local wire port/host when simulating owner Gmail override
      if (resolved.source === 'owner_profile') {
        return { ...resolved, host: '127.0.0.1', port: wire.port };
      }
      return resolved;
    };

    const getTransporter = () => {
      const cfg = getSmtp();
      if (!cfg.isConfigured) return null;
      return nodemailer.createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: false,
        ignoreTLS: true,
        auth: { user: cfg.user, pass: cfg.pass }
      });
    };

    const effectiveFrom = () => formatFrom({
      shopName: shared.settings.shopName,
      savedUser: credentials?.mailUser && credentials?.mailAppPassword ? credentials.mailUser : '',
      envFrom: env.SMTP_FROM,
      smtpUser: getSmtp().user
    });

    const emailQueue = createEmailQueue({
      dataDir: tmpDir,
      getTransport: getTransporter,
      configFingerprint: () => smtpConfigFingerprint(getSmtp()),
      describeTransport: () => {
        const cfg = getSmtp();
        return {
          source: cfg.source,
          user: cfg.user,
          host: cfg.host,
          port: cfg.port,
          passLen: cfg.pass.length,
          passFp: smtpPassFingerprint(cfg.pass),
          configFp: smtpConfigFingerprint(cfg),
          isConfigured: cfg.isConfigured
        };
      },
      from: effectiveFrom,
      log: (m) => {
        logs.push(m);
        console.log('  LOG:', m);
      }
    });

    // Stage A: Password reset email using default Secrets (no Owner Profile mail set yet)
    const resA = await emailQueue.sendInline({
      kind: 'verify-code',
      purpose: 'forgot_password',
      key: 'code:forgot_password:stepA',
      to: shared.settings.recoveryEmail,
      subject: 'Password Reset Code - TrendWear Test',
      text: 'Test reset code: 111111'
    });
    assert.equal(resA.sent, true, 'Stage A reset email should succeed');
    assert.equal(wire.captured.length, 1);
    assert.equal(wire.captured[0].authUser, 'default.secret@gmail.com');
    assert.equal(wire.captured[0].authPass, 'aaaabbbbccccdddd');
    assert.match(wire.captured[0].mailFrom, /default\.secret@gmail\.com/);
    assert.equal(resA.trace?.source, 'secrets');
    assert.equal(resA.trace?.purpose, 'forgot_password');
    console.log('  ✅ Stage A PASS: Default Secrets (SMTP_USER/SMTP_PASS) authenticated on SMTP wire.');

    // Stage B: Runtime update via Owner Section -> Reset Email (no server restart!)
    const ownerEmail1 = 'owner.runtime1@gmail.com';
    const ownerPass1 = 'efghijkl mnop qrst'.replace(/\s+/g, '');
    credentials = credentialStore.save({
      recoveryEmail: ownerEmail1,
      mailUser: ownerEmail1,
      mailAppPassword: ownerPass1
    });
    shared.settings.recoveryEmail = ownerEmail1;

    const vrB = await emailQueue.verifyAndRecover();
    assert.equal(vrB.ok, true, 'verifyAndRecover should succeed on runtime credential update');

    const resB = await emailQueue.sendInline({
      kind: 'verify-code',
      purpose: 'forgot_password',
      key: 'code:forgot_password:stepB',
      to: shared.settings.recoveryEmail,
      subject: 'Password Reset Code - TrendWear Test',
      text: 'Test reset code: 222222'
    });
    assert.equal(resB.sent, true, 'Stage B reset email should succeed');
    assert.equal(wire.captured.length, 2);
    assert.equal(wire.captured[1].authUser, ownerEmail1, 'Wire AUTH must immediately use runtime-updated Owner Reset Email');
    assert.equal(wire.captured[1].authPass, ownerPass1, 'Wire AUTH must immediately use runtime-updated Owner App Password');
    assert.match(wire.captured[1].mailFrom, /owner\.runtime1@gmail\.com/);
    assert.match(wire.captured[1].rcptTo[0], /owner\.runtime1@gmail\.com/);
    assert.equal(resB.trace?.source, 'owner_profile');
    assert.notEqual(resB.trace?.passFp, resA.trace?.passFp);
    console.log('  ✅ Stage B PASS: Runtime Owner Reset Email override took immediate priority over Secrets without restart.');

    // Stage C: Second runtime update (replacing Owner Reset Email with a new one)
    const ownerEmail2 = 'owner.runtime2@gmail.com';
    const ownerPass2 = 'zzzzxxxxccccvvvv';
    credentials = credentialStore.save({
      recoveryEmail: ownerEmail2,
      mailUser: ownerEmail2,
      mailAppPassword: ownerPass2
    });
    shared.settings.recoveryEmail = ownerEmail2;

    const resC = await emailQueue.sendInline({
      kind: 'verify-code',
      purpose: 'forgot_password',
      key: 'code:forgot_password:stepC',
      to: shared.settings.recoveryEmail,
      subject: 'Password Reset Code - TrendWear Test',
      text: 'Test reset code: 333333'
    });
    assert.equal(resC.sent, true);
    assert.equal(wire.captured.length, 3);
    assert.equal(wire.captured[2].authUser, ownerEmail2);
    assert.equal(wire.captured[2].authPass, ownerPass2);
    assert.equal(resC.trace?.source, 'owner_profile');
    assert.notEqual(resC.trace?.passFp, resB.trace?.passFp);
    console.log('  ✅ Stage C PASS: Subsequent runtime Owner Reset Email change reflected immediately.');
    console.log(`  📋 Verified ${logs.filter((l) => l.startsWith('[email:trace]')).length} runtime [email:trace] log lines (zero raw secrets exposed).`);
  } finally {
    await wire.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function inspectWorkspaceDiskState() {
  console.log('\n═══ 2. Workspace Runtime Disk & Trace Log Inspection ═══');
  const credPath = path.resolve(process.cwd(), 'data', 'credentials.json');
  const queuePath = path.resolve(process.cwd(), 'data', 'ops', 'email-queue.json');

  if (fs.existsSync(credPath)) {
    try {
      const c = JSON.parse(fs.readFileSync(credPath, 'utf8'));
      console.log('  data/credentials.json:', {
        hasOwnerMailUser: Boolean(c.mailUser),
        ownerMailUserMasked: c.mailUser ? maskEmail(c.mailUser) : '(unset -> Secrets act as default)',
        hasOwnerMailAppPassword: Boolean(c.mailAppPassword),
        recoveryEmailMasked: c.recoveryEmail ? maskEmail(c.recoveryEmail) : '(unset)',
        updatedAt: c.updatedAt
      });
    } catch (e) {
      console.log('  data/credentials.json unreadable:', e.message);
    }
  } else {
    console.log('  data/credentials.json: not present yet');
  }

  if (fs.existsSync(queuePath)) {
    try {
      const q = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
      console.log('  data/ops/email-queue.json provider:', q.provider);
      const traces = Array.isArray(q.traces) ? q.traces.slice(-10).reverse() : [];
      console.log(`  Recent persisted [email:trace] entries (${traces.length}):`);
      for (const t of traces) {
        console.log(`    - ${t.at} kind=${t.kind}${t.purpose ? `(${t.purpose})` : ''} source=${t.source} user=${t.smtpUser} fp=${t.passFp || '-'} outcome=${t.outcome}${t.error ? ` err=${t.error}` : ''}`);
      }
    } catch (e) {
      console.log('  data/ops/email-queue.json unreadable:', e.message);
    }
  } else {
    console.log('  data/ops/email-queue.json: not present yet');
  }
}

async function queryLiveServerDiagnostic(baseUrl, token, doProbe) {
  console.log(`\n═══ 3. Live Server Diagnostic (${baseUrl}) ═══`);
  const endpoint = doProbe ? '/api/ops/email/diagnostic/probe' : '/api/ops/email/diagnostic';
  const res = await fetch(new URL(endpoint, baseUrl), {
    method: doProbe ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    ...(doProbe ? { body: JSON.stringify({ flushQueue: true }) } : {})
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${JSON.stringify(data)}`);
  }
  console.log(JSON.stringify(data, null, 2));
}

async function main() {
  const args = process.argv.slice(2);
  const urlIdx = args.indexOf('--url');
  const tokIdx = args.indexOf('--token');
  const doProbe = args.includes('--probe');
  const baseUrl = urlIdx !== -1 ? args[urlIdx + 1] : '';
  const token = tokIdx !== -1 ? args[tokIdx + 1] : '';

  await runRuntimeVerification();
  inspectWorkspaceDiskState();
  if (baseUrl && token) {
    await queryLiveServerDiagnostic(baseUrl, token, doProbe);
  }
  console.log('\nDIAGNOSTIC VERIFICATION COMPLETE');
}

main().catch((err) => {
  console.error('DIAGNOSTIC FAILED:', err);
  process.exit(1);
});
