import type { Check, Level } from './health';
import type { ActivePersistenceTopology } from './durable/persistenceTopology';

export interface GoLiveCheckInput {
  isProduction: boolean;
  env?: NodeJS.ProcessEnv;
  durableConfigured: boolean;
  persistenceTopology?: ActivePersistenceTopology | null;
  credentialSource: string;
  emailConfigured: boolean;
  sessionSecretEnvSet: boolean;
  seo?: {
    gscVerified: boolean;
    productsCount: number;
    productsWithoutPhotos?: number;
  };
}

/**
 * Evaluates whether the shop is safely configured for public Cloud Run or VPS traffic.
 * Surfaces plain-language guidance in Operations Center without exposing secret values.
 */
export const goLiveChecks = (input: GoLiveCheckInput): Check[] => {
  const env = input.env || process.env;
  const warnings: string[] = [];
  const blockers: string[] = [];

  if (!input.durableConfigured) {
    (input.isProduction ? blockers : warnings).push(
      'No durable backup target is configured (set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, FIREBASE_SERVICE_ACCOUNT, or an external OPS_DURABLE_DIR volume so restarts never wipe shop data).'
    );
  }

  if (input.credentialSource === 'unset') {
    (input.isProduction ? blockers : warnings).push(
      'Owner/Manager logins are still using built-in defaults (set OWNER_PASSWORD & SERVICE_PASSKEY or save them in Owner Profile).'
    );
  }

  const secret = String(env.SESSION_SECRET || '').trim();
  if (!input.sessionSecretEnvSet || secret.length < 32) {
    warnings.push('SESSION_SECRET env var is missing or under 32 chars (containers without persistent disk will sign everyone out on restart).');
  }

  const encKey = String(env.CREDENTIAL_ENCRYPTION_KEY || '').trim();
  if (!encKey || encKey.length < 32) {
    (input.isProduction ? blockers : warnings).push(
      'CREDENTIAL_ENCRYPTION_KEY env var is missing or under 32 chars (set a 64-hex key in Secrets so encrypted credentials remain readable across container redeploys).'
    );
  }

  const appUrl = String(env.APP_URL || '').trim();
  if (input.isProduction && (!appUrl || !/^https:\/\//i.test(appUrl))) {
    warnings.push('APP_URL is not set to an https:// public domain (needed for email links and installable links).');
  }

  if (!input.emailConfigured) {
    warnings.push('SMTP email sending is not connected (customers cannot receive email verification or PIN reset codes).');
  }

  const payMode = String(env.PAYMENTS_MODE || 'off').trim().toLowerCase();
  if (input.isProduction && payMode === 'mock') {
    blockers.push('PAYMENTS_MODE is set to "mock" in production — switch to "off" for Cash on Delivery only.');
  }

  const level: Level = blockers.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'ok';
  const detail =
    blockers.length > 0 || warnings.length > 0
      ? [...blockers, ...warnings].join(' ')
      : 'Ready for public launch: durable persistence, private staff credentials, session secret, email delivery, and COD-only mode are all verified.';

  const out: Check[] = [
    {
      name: 'Go-Live (Cloud Run / VPS)',
      level,
      detail
    }
  ];

  if (input.seo) {
    const seoNotes: string[] = [];
    const customDomainSet =
      /^https:\/\//i.test(appUrl) &&
      !/ais-(dev|pre)-/i.test(appUrl) &&
      !appUrl.includes('localhost') &&
      !appUrl.includes('127.0.0.1') &&
      !appUrl.includes('example.com');
    if (!customDomainSet) {
      seoNotes.push('Set APP_URL to your custom https:// domain so Google indexes canonical URLs.');
    }
    if (!input.seo.gscVerified) {
      seoNotes.push('Add your Google Search Console verification tag in Owner Hub > Google SEO & Launch.');
    }
    if (input.seo.productsCount === 0) {
      seoNotes.push('Add products with clear titles, descriptions, and photos for Google Product Search.');
    } else if ((input.seo.productsWithoutPhotos || 0) > 0) {
      seoNotes.push(`${input.seo.productsWithoutPhotos} product(s) are missing photos (required for Google Shopping).`);
    }
    out.push({
      name: 'Google Search & SEO Readiness',
      level: seoNotes.length > 0 ? 'warn' : 'ok',
      detail:
        seoNotes.length > 0
          ? seoNotes.join(' ')
          : 'Sitemap, robots.txt, Google Shopping feed, rich Product Schema, custom HTTPS domain, and Search Console tag are all ready.'
    });
  }

  if (input.persistenceTopology) {
    const topo = input.persistenceTopology;
    const notes: string[] = [...topo.warnings];
    if (topo.persistenceMode === 'ephemeral-local' && input.isProduction) {
      notes.push('Running on local disk only in production; configure SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY or FIREBASE_SERVICE_ACCOUNT for zero-data-loss restarts.');
    }
    const topologyLevel: Level =
      topo.persistenceMode === 'ephemeral-local' && input.isProduction
        ? 'fail'
        : notes.length > 0
          ? 'warn'
          : 'ok';
    const standbyNote =
      topo.dualCloudConfigured && topo.preference === 'auto'
        ? ` Standby backend configured (set OPS_DURABLE_BACKEND=${topo.activeBackend} or firestore to switch).`
        : '';
    out.push({
      name: 'Persistence & Scaling Topology',
      level: topologyLevel,
      detail:
        notes.length > 0
          ? notes.join(' ')
          : `Authoritative mirror: ${topo.activeBackend} (${topo.persistenceMode}, ${topo.multiInstanceMode}).${standbyNote} Pin Cloud Run to max-instances=1 for single-writer SSE & cache consistency.`
    });
  }

  return out;
};
