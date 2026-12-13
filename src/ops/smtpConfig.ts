import crypto from 'node:crypto';
import { maskEmail } from './emailQueue';

export type SmtpSource = 'owner_profile' | 'secrets' | 'none';

export interface ResolvedSmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  isConfigured: boolean;
  source: SmtpSource;
}

export const cleanSecretVal = (raw: unknown): string => {
  let s = String(raw ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  return s;
};

export const normalizeMailSecretPass = (raw: unknown, host: string, user: string): string => {
  const s = cleanSecretVal(raw);
  if (!s) return '';
  const compact = s.replace(/[\s\-\u00A0]+/g, '');
  const isGmail = host.toLowerCase().includes('gmail.com') || /@(gmail|googlemail)\.com$/i.test(user);
  if (isGmail && /^[a-zA-Z]{16}$/.test(compact)) {
    return compact.toLowerCase();
  }
  if (s.replace(/\s+/g, '').length === 16) {
    return s.replace(/\s+/g, '');
  }
  return s;
};

/**
 * Resolves the active SMTP configuration cleanly:
 * - Priority 1 (FINAL): Owner-connected Gmail + App Password saved in Owner Section -> Reset Email (`credentials.mailUser` + `credentials.mailAppPassword`)
 * - Priority 2 (DEFAULT): Server Secrets (`SMTP_USER` + `SMTP_PASS`)
 */
export function resolveSmtpConfig(
  credentials: { mailUser?: unknown; mailAppPassword?: unknown } | null | undefined,
  env: Record<string, string | undefined> = process.env
): ResolvedSmtpConfig {
  const ownerUser = cleanSecretVal(credentials?.mailUser).toLowerCase();
  const ownerPass = normalizeMailSecretPass(credentials?.mailAppPassword, 'smtp.gmail.com', ownerUser);
  const envPort = parseInt(cleanSecretVal(env.SMTP_PORT || env.EMAIL_PORT) || '587', 10) || 587;

  if (ownerUser && ownerPass) {
    return {
      host: 'smtp.gmail.com',
      port: envPort,
      user: ownerUser,
      pass: ownerPass,
      isConfigured: true,
      source: 'owner_profile'
    };
  }

  const host = cleanSecretVal(env.SMTP_HOST || env.EMAIL_HOST) || 'smtp.gmail.com';
  const user = cleanSecretVal(
    env.SMTP_USER ||
    env.SMTP_USERNAME ||
    env.SMTP_USER_NAME ||
    env.SMTP_EMAIL ||
    env.SMTP_ACCOUNT ||
    env.GMAIL_USER ||
    env.EMAIL_USER ||
    env.EMAIL_USERNAME
  );

  const rawPass = (
    env.SMTP_PASS ||
    env.SMTP_PASSWORD ||
    env.SMTP_APP_PASSWORD ||
    env.GMAIL_APP_PASSWORD ||
    env.GOOGLE_APP_PASSWORD ||
    env.APP_PASSWORD ||
    env.SMTP_SECRET ||
    env.SMTP_KEY ||
    env.GMAIL_PASS ||
    env.GMAIL_PASSWORD ||
    env.EMAIL_PASS ||
    env.EMAIL_PASSWORD ||
    ''
  );
  const pass = normalizeMailSecretPass(rawPass, host, user);
  const isConfigured = Boolean(user && pass);

  return {
    host,
    port: envPort,
    user,
    pass,
    isConfigured,
    source: isConfigured ? 'secrets' : 'none'
  };
}

export const smtpPassFingerprint = (pass: string): string =>
  pass ? crypto.createHash('sha256').update(pass).digest('hex').slice(0, 8) : '';

export const smtpConfigFingerprint = (cfg: ResolvedSmtpConfig): string => {
  if (!cfg.isConfigured) return 'unset';
  return crypto.createHash('sha256').update(`${cfg.source}|${cfg.host}|${cfg.port}|${cfg.user}|${cfg.pass}`).digest('hex').slice(0, 16);
};

export const maskFromHeader = (from: string | undefined): string => {
  if (!from) return '';
  return String(from).replace(/[\w.+-]+@[\w.-]+/g, (addr) => maskEmail(addr));
};
