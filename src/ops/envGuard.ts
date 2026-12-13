// A shop must never run on the EXAMPLE values from .env.example (for instance SESSION_SECRET="your-64-character-random-hex-session-secret"):
// they are public in the code, so anyone could use them. When a setting still holds such example text, it is treated as NOT SET, which is the
// safe state (no secret = the server makes its own; no password = that login is switched off; no key = that feature is off), and the Ops center
// says which names were ignored. Only NAMES are ever logged or shown, never values.

/** the exact example values written in .env.example (compared without capital letters) */
const EXAMPLE_VALUES = new Set([
  'my_gemini_api_key', 'my_grok_api_key', 'my_openrouter_api_key', 'my_explabs_api_key', 'my_app_url',
  'my_supabase_url', 'my_supabase_anon_key', 'my_supabase_service_role_key',
  'your-64-character-random-hex-session-secret', 'your-64-character-random-hex-driver-secret',
  'your-email@gmail.com', 'your-16-character-app-password',
  'your-real-owner-password', 'your-real-manager-passkey',
  'kathmandu fashion shop <your-email@gmail.com>',
  'https://publickey@o123456.ingest.sentry.io/1234567'
]);

/** settings that hold keys, secrets, addresses: these are also checked against the general "looks like example text" patterns */
const SECRET_KEYS = [
  'GEMINI_API_KEY', 'GROK_API_KEY', 'XAI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'EXPLABS_API_KEY', 'SESSION_SECRET', 'APP_URL',
  'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'DRIVER_HMAC_SECRET',
  'SMTP_USER', 'SMTP_USERNAME', 'SMTP_USER_NAME', 'SMTP_EMAIL', 'GMAIL_USER', 'EMAIL_USER',
  'SMTP_PASS', 'SMTP_PASSWORD', 'SMTP_SECRET', 'GMAIL_APP_PASSWORD', 'EMAIL_PASS', 'SMTP_FROM', 'RECOVERY_EMAIL',
  'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'FIREBASE_SERVICE_ACCOUNT', 'SENTRY_DSN'
];
/** logins: a person chooses these, so only the exact example text is refused (a real password may well start with "my-") */
const LOGIN_KEYS = ['OWNER_PASSWORD', 'SERVICE_PASSKEY', 'OWNER_ID', 'SERVICE_ID'];

const GENERAL_PATTERNS: RegExp[] = [
  /^MY_[A-Z0-9_]+$/,                       // MY_GEMINI_API_KEY
  /^your[-_ ][\w .@<>-]*$/i,               // your-email@gmail.com, your-api-key
  /<your[-_ ][^>]*>/i,                     // Shop name <your-email@gmail.com>
  /^<[^<>]*>$/,                            // <paste here>
  /^(changeme|change-me|replace-?me|placeholder|todo|x{4,}|\.{3})$/i
];

export function isExampleValue(name: string, value: unknown): boolean {
  const v = String(value ?? '').trim();
  if (!v) return false;
  if (EXAMPLE_VALUES.has(v.toLowerCase())) return true;
  return SECRET_KEYS.includes(name) && GENERAL_PATTERNS.some((re) => re.test(v));
}

export interface EnvGuardResult { ignored: string[]; weak: string[] }
let last: EnvGuardResult = { ignored: [], weak: [] };

/** Removes example text from the environment (call once, right after the .env file is loaded). Returns the names it ignored. */
export function applyEnvGuard(env: NodeJS.ProcessEnv = process.env, log: (m: string) => void = () => {}): EnvGuardResult {
  const ignored: string[] = [];
  for (const name of [...SECRET_KEYS, ...LOGIN_KEYS]) {
    if (isExampleValue(name, env[name])) { delete env[name]; ignored.push(name); }
  }
  const weak: string[] = [];
  const s = String(env.SESSION_SECRET ?? '').trim();
  if (s && s.length < 32) weak.push('SESSION_SECRET');
  if (ignored.length) log('[env] These settings still held the example text from .env.example, so they are treated as NOT SET: ' + ignored.join(', ') + '. Enter your own values.');
  if (weak.length) log('[env] SESSION_SECRET is shorter than 32 characters; use 64 random hex characters.');
  last = { ignored, weak };
  return last;
}

/** the Ops-center line */
export function envGuardCheck(): { name: string; level: 'ok' | 'warn'; detail: string } {
  const parts: string[] = [];
  if (last.ignored.length) parts.push(last.ignored.join(', ') + ' still had the example text from .env.example, so the server ignored ' + (last.ignored.length === 1 ? 'it' : 'them') + ' (as if not set). Enter your own value' + (last.ignored.length === 1 ? '' : 's') + ' in the hosting settings.');
  if (last.weak.length) parts.push('SESSION_SECRET is shorter than 32 characters; use 64 random hex characters.');
  return parts.length
    ? { name: 'Settings left at example text', level: 'warn', detail: parts.join(' ') }
    : { name: 'Settings left at example text', level: 'ok', detail: 'None: no setting still holds the example text from .env.example.' };
}
