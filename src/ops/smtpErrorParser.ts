export type SmtpErrorCode =
  | 'not_configured'
  | 'app_password_required'
  | 'auth_rejected'
  | 'security_block'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'dns_failed'
  | 'connection_blocked'
  | 'connection_timeout'
  | 'tls_failed'
  | 'recipient_rejected'
  | 'server_busy'
  | 'bounced'
  | 'unknown';

export type SmtpErrorCategory = 'config' | 'auth' | 'network' | 'quota' | 'recipient' | 'transient';
export type SmtpErrorAudience = 'owner' | 'staff' | 'customer';

export interface ParsedSmtpError {
  code: SmtpErrorCode;
  smtpCode?: string;
  title: string;
  message: string;
  actionHint: string;
  category: SmtpErrorCategory;
  source?: 'owner_profile' | 'secrets' | 'none';
}

export function extractSmtpCode(raw: unknown): string | undefined {
  if (!raw) return undefined;
  const obj = typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const msg = obj
    ? [obj.responseCode, obj.code, obj.response, obj.message].filter(Boolean).join(' ')
    : String(raw);

  const rc = Number(obj?.responseCode || 0);
  const replyCode =
    rc >= 400 && rc <= 599
      ? String(rc)
      : msg.match(/(?<![:.\d])\b(42[0-9]|45[0-9]|5[0-5]\d)\b(?![.\d])/)?.[1];
  const enhMatch = msg.match(/\b([45]\.\d\.\d{1,2})\b/);
  const sysMatch = msg.match(/\b(EAUTH|ETIMEDOUT|ESOCKET|ECONNECTION|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|EDNS)\b/i);

  if (replyCode && enhMatch) return `SMTP ${replyCode} (${enhMatch[1]})`;
  if (replyCode) return `SMTP ${replyCode}`;
  if (enhMatch) return `SMTP ${enhMatch[1]}`;
  if (sysMatch) return sysMatch[1].toUpperCase();
  return undefined;
}

export function parseSmtpError(
  errOrMessage: unknown,
  opts: { reason?: 'not_configured' | 'bounced' | 'failed' | 'duplicate' | string; audience?: SmtpErrorAudience } = {}
): ParsedSmtpError {
  const audience: SmtpErrorAudience = opts.audience || 'owner';
  const isStaff = audience === 'owner' || audience === 'staff';
  const obj = typeof errOrMessage === 'object' && errOrMessage !== null ? (errOrMessage as Record<string, unknown>) : null;
  const rc = Number(obj?.responseCode || 0);
  const sysCode = String(obj?.code || '').toUpperCase();
  const msg = obj
    ? [obj.responseCode, obj.code, obj.response, obj.message].filter(Boolean).join(' ')
    : String(errOrMessage ?? '');
  const smtpCode = extractSmtpCode(errOrMessage);

  if (opts.reason === 'not_configured' || /not_configured/i.test(msg)) {
    return {
      code: 'not_configured',
      title: 'Email sending is not set up',
      message: isStaff
        ? 'No SMTP credentials are configured on the server, so the verification email cannot be sent.'
        : 'The shop email service is not configured yet, so verification emails cannot be sent right now.',
      actionHint: isStaff
        ? 'Configure SMTP_USER and SMTP_PASS in Secrets, or connect Gmail + App Password in Owner Hub → Reset Email (to recover without email now, set OWNER_PASSWORD in Secrets).'
        : 'Please contact the shop directly for assistance.',
      category: 'config'
    };
  }

  if (opts.reason === 'bounced') {
    return {
      code: 'bounced',
      smtpCode: smtpCode || 'SMTP 550',
      title: 'Email address previously bounced',
      message: msg && !/recipient rejected|bounced/i.test(msg)
        ? `Delivery is blocked because the mail server previously refused this address (${msg.slice(0, 120)}).`
        : 'Delivery is paused because this email address was previously rejected by the mail server.',
      actionHint: isStaff
        ? 'Verify the Reset Email address for typos, or clear the bounce entry in Operations Center.'
        : 'Double-check your email address or contact the shop to update your recovery email.',
      category: 'recipient'
    };
  }

  // 1. Google WebLogin / Security alert block (534-5.7.14)
  if (/web ?login|webloginrequired|please log ?in via your web browser|5\.7\.14|critical security alert|suspicious/i.test(msg)) {
    return {
      code: 'security_block',
      smtpCode: smtpCode || 'SMTP 534 (5.7.14)',
      title: 'Google security check blocked login',
      message: isStaff
        ? 'Google blocked the server login from this hosting location for account protection.'
        : 'The shop email provider temporarily blocked sending due to a security check.',
      actionHint: isStaff
        ? 'Open Gmail in your browser, approve the "Critical security alert" ("Yes, it was me"), then request the code again.'
        : 'Please try again in a few minutes or contact the shop.',
      category: 'auth'
    };
  }

  // 2. Google App Password specifically required (534 / 5.7.9)
  if (rc === 534 || /application-specific password required|5\.7\.9|invalid second factor/i.test(msg)) {
    return {
      code: 'app_password_required',
      smtpCode: smtpCode || 'SMTP 534 (5.7.9)',
      title: 'Google App Password required',
      message: isStaff
        ? 'Google rejected the mail login because Gmail requires a 16-letter App Password rather than a normal account password.'
        : 'The shop email provider requires an updated App Password before verification emails can be delivered.',
      actionHint: isStaff
        ? 'Enable 2-Step Verification on Google Account → Security, generate a 16-letter App Password, and update SMTP_PASS in Secrets or Owner Hub → Reset Email.'
        : 'Please try again shortly or contact the shop owner.',
      category: 'auth'
    };
  }

  // 3. Invalid credentials / BadCredentials (535 / 5.7.8 / EAUTH)
  if (sysCode === 'EAUTH' || rc === 535 || /535|5\.7\.8|username and password not accepted|invalid login|invalid credentials|badcredentials|authentication failed/i.test(msg)) {
    return {
      code: 'auth_rejected',
      smtpCode: smtpCode || 'SMTP 535 (5.7.8)',
      title: 'Email server rejected login credentials',
      message: isStaff
        ? 'The mail server refused the configured sender email or password (Bad Credentials).'
        : 'The shop email service authentication failed right now, so the verification code could not be sent.',
      actionHint: isStaff
        ? 'Check that SMTP_USER and SMTP_PASS (16-letter Gmail App Password, not normal password) match in Secrets, or reconnect Gmail in Owner Hub → Reset Email. To reset Owner access without email, set OWNER_PASSWORD in Secrets.'
        : 'Please try again later or call the shop directly.',
      category: 'auth'
    };
  }

  // 4. Temporary Gmail / provider login rate limit (454 / 4.7.0)
  if (rc === 454 || /4\.7\.0|too many (login|sign.?in) attempts/i.test(msg)) {
    return {
      code: 'rate_limited',
      smtpCode: smtpCode || 'SMTP 454 (4.7.0)',
      title: 'Mail login temporarily rate-limited',
      message: 'The email provider temporarily paused login attempts due to too many requests in a short period.',
      actionHint: 'Wait 15–30 minutes before requesting another verification email.',
      category: 'quota'
    };
  }

  // 5. Daily sending quota exceeded (5.4.5)
  if (/5\.4\.5|daily (user )?sending (quota|limit)|sending limit exceeded/i.test(msg)) {
    return {
      code: 'quota_exceeded',
      smtpCode: smtpCode || 'SMTP 550 (5.4.5)',
      title: 'Daily email sending limit reached',
      message: 'The configured Gmail sender has reached its 24-hour Google sending limit.',
      actionHint: isStaff
        ? 'Wait until the daily quota resets or connect another Gmail account in Owner Hub → Reset Email.'
        : 'Please try again tomorrow or contact the shop directly.',
      category: 'quota'
    };
  }

  // 6. DNS failure (ENOTFOUND / EAI_AGAIN / EDNS)
  if (['ENOTFOUND', 'EAI_AGAIN', 'EDNS'].includes(sysCode) || /ENOTFOUND|EAI_AGAIN|EDNS|getaddrinfo/i.test(msg)) {
    return {
      code: 'dns_failed',
      smtpCode: smtpCode || sysCode || 'ENOTFOUND',
      title: 'Cannot find the mail server',
      message: isStaff
        ? 'The server failed to resolve the mail server address (DNS lookup failed).'
        : 'Our server could not locate the mail server right now.',
      actionHint: isStaff
        ? 'Check SMTP_HOST in Secrets and server internet connectivity, then try again.'
        : 'Please try again in a minute.',
      category: 'network'
    };
  }

  // 7. Connection refused / network unreachable
  if (['ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'].includes(sysCode) || /ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|connection refused/i.test(msg)) {
    return {
      code: 'connection_blocked',
      smtpCode: smtpCode || sysCode || 'ECONNREFUSED',
      title: 'Mail server connection refused',
      message: isStaff
        ? 'The server could not establish a TCP connection to the SMTP mail port (587/465).'
        : 'Our server could not connect to the email provider right now.',
      actionHint: isStaff
        ? 'Verify SMTP_HOST / SMTP_PORT in Secrets and confirm outbound SMTP ports are not blocked by the host.'
        : 'Please try again in a few minutes or contact the shop.',
      category: 'network'
    };
  }

  // 8. TLS / SSL handshake error (must precede ESOCKET timeout check since TLS failures often carry code ESOCKET)
  if (/CERT_|SELF_SIGNED|DEPTH_ZERO_SELF_SIGNED|WRONG_VERSION_NUMBER|ERR_TLS|SSL routines/i.test(msg)) {
    return {
      code: 'tls_failed',
      smtpCode: smtpCode || 'TLS_ERROR',
      title: 'Secure email connection (TLS/SSL) failed',
      message: isStaff
        ? 'The encrypted TLS/SSL handshake with the mail server failed.'
        : 'Secure connection to the email provider could not be completed.',
      actionHint: isStaff
        ? 'Check SMTP_PORT (use 587 for STARTTLS or 465 for SSL/TLS) and SMTP_HOST.'
        : 'Please try again later or contact the shop.',
      category: 'network'
    };
  }

  // 9. Timeout / dropped socket
  if (['ETIMEDOUT', 'ESOCKET', 'ECONNECTION', 'ECONNRESET'].includes(sysCode) || /ETIMEDOUT|ESOCKET|ECONNECTION|ECONNRESET|timeout|timed out|socket hang up|greeting never received/i.test(msg)) {
    return {
      code: 'connection_timeout',
      smtpCode: smtpCode || sysCode || 'ETIMEDOUT',
      title: 'Mail server connection timed out',
      message: 'The connection to the email server timed out or dropped before the message could be handed off.',
      actionHint: 'This is usually temporary—wait a moment and request the verification code again.',
      category: 'network'
    };
  }

  // 10. Recipient rejected (550 / 551 / 552 / 553 / 554 / 5.1.1)
  if ((rc >= 550 && rc <= 554) || /5\.1\.1|550|551|552|553|554|recipient rejected|user unknown|no such user|address rejected|mailbox unavailable/i.test(msg)) {
    return {
      code: 'recipient_rejected',
      smtpCode: smtpCode || (rc ? `SMTP ${rc}` : 'SMTP 550'),
      title: 'Recipient email address rejected',
      message: 'The mail server rejected the destination email address as undeliverable or non-existent.',
      actionHint: isStaff
        ? 'Verify the Reset Email spelling or connect a valid active Gmail in Owner Hub → Reset Email.'
        : 'Check your email address for typos, or contact the shop if the saved recovery address changed.',
      category: 'recipient'
    };
  }

  // 11. Temporary server busy (421 / 450 / 451 / 452)
  if ([421, 450, 451, 452].includes(rc) || /\b(421|450|451|452)\b/.test(msg)) {
    return {
      code: 'server_busy',
      smtpCode: smtpCode || (rc ? `SMTP ${rc}` : 'SMTP 421'),
      title: 'Mail server temporarily busy',
      message: 'The email server asked us to try again later because it is temporarily busy.',
      actionHint: 'Wait a minute and try requesting the verification code again.',
      category: 'transient'
    };
  }

  const cleanSummary = msg.replace(/\s+/g, ' ').trim().slice(0, 140);
  return {
    code: 'unknown',
    ...(smtpCode ? { smtpCode } : {}),
    title: 'Email delivery failed',
    message: cleanSummary
      ? `The mail server returned an unexpected error: ${cleanSummary}`
      : 'The verification email could not be delivered right now.',
    actionHint: isStaff
      ? 'Check Operations Center → Email Repair or server logs ([email:trace]) for details.'
      : 'Please try again in a few minutes or contact the shop.',
    category: 'transient'
  };
}

export function buildClientErrorDetail(opts: {
  status?: number;
  data?: any;
  fallbackTitle?: string;
  fallbackMessage?: string;
  audience?: SmtpErrorAudience;
}): ParsedSmtpError | null {
  if (opts.data?.errorDetail && typeof opts.data.errorDetail === 'object') {
    return opts.data.errorDetail as ParsedSmtpError;
  }
  const msg = String(opts.data?.error || opts.fallbackMessage || '').trim();
  if (!msg) return null;
  if (opts.status === 503 || opts.status === 502 || opts.status === 504 || extractSmtpCode(msg)) {
    const parsed = parseSmtpError(msg, { audience: opts.audience || 'owner' });
    if (parsed.code !== 'unknown') return parsed;
  }
  const isOffline = opts.status === 0 && typeof navigator !== 'undefined' && navigator.onLine === false;
  return {
    code: opts.status === 0 ? 'connection_timeout' : 'unknown',
    title: isOffline
      ? 'No internet connection'
      : opts.status === 0
      ? 'Cannot reach the shop server'
      : opts.fallbackTitle || 'Verification request could not be completed',
    message: msg,
    actionHint: isOffline
      ? 'Reconnect to Wi-Fi or mobile data and try again.'
      : opts.status === 0
      ? 'Check your internet connection or wait a moment for the server to finish restarting.'
      : opts.status === 429
      ? 'Please wait for the cooldown timer before requesting another code.'
      : opts.status === 400 || opts.status === 404
      ? 'Check the entered details and try again.'
      : 'Please try again in a moment.',
    category: opts.status === 429 ? 'quota' : opts.status === 0 ? 'network' : 'transient'
  };
}
