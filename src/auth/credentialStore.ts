import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * The owner / manager login details, kept so that a password the owner has changed is NEVER replaced by anything else (and there is no default password at all).
 *
 * Where the saved details are looked for when the server starts (first one that exists wins):
 *   1. data/credentials.json            (written every time a password / ID / recovery detail is changed)
 *   2. data/credentials.json.bak        (a second copy of the same file)
 *   3. the hashes saved inside data/store.json (the shop settings)
 *   4. the Secrets / environment (OWNER_PASSWORD, SERVICE_PASSKEY, OWNER_ID, SERVICE_ID, RECOVERY_EMAIL, RECOVERY_PHONE)
 *   5. nothing: there is NO built-in default password. Until a password is saved or set in the Secrets, that login is switched off.
 */
export interface StoreCredentials {
  ownerId: string;
  ownerPasswordHash: string;
  recoveryEmail: string;
  recoveryPhone: string;
  serviceId: string;
  servicePasskeyHash: string;
  isOwnerConfigured: boolean;
  /** the Gmail the owner connected (with its 16-letter App Password): it sends the codes / backups and receives them */
  mailUser?: string;
  mailAppPassword?: string;
  /** fingerprints of the Secrets values last applied, so a Secret that is CHANGED later takes over (never the password itself) */
  envFp?: { ownerPassword?: string; servicePasskey?: string; ownerId?: string; serviceId?: string };
  updatedAt: string;
}

export type CredentialSource = 'file' | 'backup' | 'store' | 'environment' | 'unset';

export interface CredentialStoreOptions {
  dataFile: string; // data/store.json
  credFile: string; // data/credentials.json
  /** a third copy kept OUTSIDE the project folder, so replacing / re-pulling the project cannot lose the owner's password */
  outsideFile?: string;
  hash: (plain: string) => string; // bcrypt hash (sync)
  env: Record<string, string | undefined>;
  log?: (message: string) => void;
}

const isFull = (d: any): d is StoreCredentials =>
  Boolean(d && typeof d === 'object' && (d.ownerPasswordHash || d.servicePasskeyHash)); // either login may be the only one set so far

const ENC_PREFIX = 'enc:v1:';
const LEGACY_STATIC_MATERIAL = 'np-boutique-cred-vault-v1';

let configuredVaultKeyFile = '';
const derivedKeyCache = new Map<string, Buffer>();
const fileSecretCache = new Map<string, string>();
let ephemeralFallbackMaterial = '';

export function configureVaultKeyFile(filePath: string): void {
  if (filePath && filePath.trim()) {
    configuredVaultKeyFile = path.resolve(filePath.trim());
  }
}

function defaultVaultKeyFile(env: Record<string, string | undefined>): string {
  if (configuredVaultKeyFile) return configuredVaultKeyFile;
  const dataDir = (env.DATA_DIR || '').trim() || path.join(process.cwd(), 'data');
  return path.join(dataDir, '.vault_key');
}

function loadOrCreateDeploymentKey(keyFile: string): string {
  const cached = fileSecretCache.get(keyFile);
  if (cached) return cached;
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing.length >= 32) {
        fileSecretCache.set(keyFile, existing);
        return existing;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    const tmp = `${keyFile}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, `${generated}\n`, { mode: 0o600 });
    fs.renameSync(tmp, keyFile);
    try { fs.chmodSync(keyFile, 0o600); } catch { /* non-POSIX fs */ }
    fileSecretCache.set(keyFile, generated);
    return generated;
  } catch {
    if (!ephemeralFallbackMaterial) {
      ephemeralFallbackMaterial = crypto.randomBytes(32).toString('hex');
    }
    return ephemeralFallbackMaterial;
  }
}

function deriveKeyFromMaterial(material: string): Buffer {
  const cached = derivedKeyCache.get(material);
  if (cached) return cached;
  const derived = crypto.scryptSync(material, 'np-cred-at-rest-salt-v1', 32);
  if (derivedKeyCache.size > 32) derivedKeyCache.clear();
  derivedKeyCache.set(material, derived);
  return derived;
}

function resolveVaultMaterial(
  env: Record<string, string | undefined> = process.env,
  keyFile?: string
): { material: string; source: 'env' | 'file' | 'ephemeral' } {
  const fromEnv =
    (env.CREDENTIAL_ENCRYPTION_KEY || '').trim() ||
    (env.SESSION_SECRET || '').trim() ||
    (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (fromEnv) return { material: fromEnv, source: 'env' };
  const targetFile = keyFile ? path.resolve(keyFile) : defaultVaultKeyFile(env);
  const material = loadOrCreateDeploymentKey(targetFile);
  const source = material === ephemeralFallbackMaterial && !fileSecretCache.has(targetFile) ? 'ephemeral' : 'file';
  return { material, source };
}

function deriveVaultKey(env: Record<string, string | undefined> = process.env, keyFile?: string): Buffer {
  return deriveKeyFromMaterial(resolveVaultMaterial(env, keyFile).material);
}

function decryptPayloadWithKey(ivHex: string, tagHex: string, dataHex: string, key: Buffer): string {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return decrypted.toString('utf8');
}

export function encryptSecretAtRest(
  plain: string | undefined,
  env: Record<string, string | undefined> = process.env,
  keyFile?: string
): string {
  const val = String(plain || '');
  if (!val) return '';
  if (val.startsWith(ENC_PREFIX)) return val;
  const key = deriveVaultKey(env, keyFile);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(val, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSecretAtRestWithMeta(
  stored: string | undefined,
  env: Record<string, string | undefined> = process.env,
  keyFile?: string
): { value: string; usedLegacyKey: boolean } {
  const val = String(stored || '');
  if (!val) return { value: '', usedLegacyKey: false };
  if (!val.startsWith(ENC_PREFIX)) return { value: val, usedLegacyKey: false }; // backward compatibility with legacy plaintext
  const parts = val.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) return { value: '', usedLegacyKey: false };
  const [ivHex, tagHex, dataHex] = parts;
  try {
    const key = deriveVaultKey(env, keyFile);
    return { value: decryptPayloadWithKey(ivHex, tagHex, dataHex, key), usedLegacyKey: false };
  } catch {
    const primary = resolveVaultMaterial(env, keyFile).material;
    const candidates: string[] = [];
    const addCandidate = (m: string | undefined) => {
      const clean = String(m || '').trim();
      if (clean && clean !== primary && !candidates.includes(clean)) candidates.push(clean);
    };
    addCandidate(env.CREDENTIAL_ENCRYPTION_KEY);
    addCandidate(env.SESSION_SECRET);
    addCandidate(env.SUPABASE_SERVICE_ROLE_KEY);
    const targetFile = keyFile ? path.resolve(keyFile) : defaultVaultKeyFile(env);
    try {
      if (fs.existsSync(targetFile)) addCandidate(fs.readFileSync(targetFile, 'utf8'));
    } catch { /* ignore */ }
    addCandidate(LEGACY_STATIC_MATERIAL);
    for (const mat of candidates) {
      try {
        const key = deriveKeyFromMaterial(mat);
        return { value: decryptPayloadWithKey(ivHex, tagHex, dataHex, key), usedLegacyKey: true };
      } catch { /* try next */ }
    }
    return { value: '', usedLegacyKey: false };
  }
}

export function decryptSecretAtRest(
  stored: string | undefined,
  env: Record<string, string | undefined> = process.env,
  keyFile?: string
): string {
  return decryptSecretAtRestWithMeta(stored, env, keyFile).value;
}

const readJson = (
  file: string,
  env?: Record<string, string | undefined>,
  keyFile?: string
): { data: any; needsReencrypt: boolean } | null => {
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      let needsReencrypt = false;
      if (parsed && typeof parsed === 'object' && typeof parsed.mailAppPassword === 'string' && parsed.mailAppPassword) {
        const rawMailPass = parsed.mailAppPassword;
        const res = decryptSecretAtRestWithMeta(rawMailPass, env, keyFile);
        parsed.mailAppPassword = res.value;
        needsReencrypt = Boolean(res.value) && (res.usedLegacyKey || !rawMailPass.startsWith(ENC_PREFIX));
      }
      return { data: parsed, needsReencrypt };
    }
  } catch { /* unreadable: the next source is tried */ }
  return null;
};

export function createCredentialStore(opts: CredentialStoreOptions) {
  const log = opts.log || (() => {});
  const bakFile = opts.credFile + '.bak';
  const outFile = opts.outsideFile || '';
  const vaultKeyFile = path.join(path.dirname(path.resolve(opts.credFile)), '.vault_key');
  configureVaultKeyFile(vaultKeyFile);
  let source: CredentialSource = 'unset';

  const keyInfo = resolveVaultMaterial(opts.env, vaultKeyFile);
  if (keyInfo.source !== 'env' && String(opts.env.NODE_ENV || '').toLowerCase() === 'production') {
    log('[auth] Using auto-generated per-deployment vault key for encrypted credentials (set CREDENTIAL_ENCRYPTION_KEY in Secrets for portable backups).');
  }

  const writeBoth = (c: StoreCredentials) => {
    fs.mkdirSync(path.dirname(opts.credFile), { recursive: true });
    const onDisk: StoreCredentials = {
      ...c,
      ...(c.mailAppPassword ? { mailAppPassword: encryptSecretAtRest(c.mailAppPassword, opts.env, vaultKeyFile) } : {})
    };
    const body = JSON.stringify(onDisk, null, 2);
    // write to a temporary file first so a crash in the middle can never leave a half-written password file
    for (const target of [opts.credFile, bakFile, outFile]) {
      if (!target) continue;
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const tmp = target + '.tmp';
        fs.writeFileSync(tmp, body, { mode: 0o600 });
        fs.renameSync(tmp, target);
        try { fs.chmodSync(target, 0o600); } catch { /* best effort */ }
      } catch (e) {
        // the two project copies must work; the outside copy is a bonus
        if (target !== outFile) throw e;
      }
    }
  };

  const fromEnvOrDefault = (): StoreCredentials => {
    const e = opts.env;
    const ownerPass = e.OWNER_PASSWORD?.trim();
    const servicePass = e.SERVICE_PASSKEY?.trim();
    source = ownerPass || servicePass ? 'environment' : 'unset';
    return {
      ownerId: e.OWNER_ID?.trim().toLowerCase() || 'owner',
      ownerPasswordHash: ownerPass ? opts.hash(ownerPass) : '', // no password set = that login is off (there is no default)
      recoveryEmail: e.RECOVERY_EMAIL?.trim().toLowerCase() || '',
      recoveryPhone: e.RECOVERY_PHONE?.trim() || '',
      serviceId: e.SERVICE_ID?.trim().toLowerCase() || 'manager',
      servicePasskeyHash: servicePass ? opts.hash(servicePass) : '',
      isOwnerConfigured: true,
      updatedAt: new Date().toISOString()
    };
  };

  const fp = (v: string) => crypto.scryptSync(v, 'np-secret-fingerprint', 24).toString('hex');

  /** A Secret the owner has just added or CHANGED replaces the saved login once; after that, changes made in the app win again. */
  const applyEnvChanges = (c: StoreCredentials): StoreCredentials => {
    const e = opts.env;
    const next: StoreCredentials = { ...c, envFp: { ...(c.envFp || {}) } };
    const seen = next.envFp!;
    let changed = false;
    const ownerPass = e.OWNER_PASSWORD?.trim();
    const servicePass = e.SERVICE_PASSKEY?.trim();
    const ownerId = e.OWNER_ID?.trim().toLowerCase();
    const serviceId = e.SERVICE_ID?.trim().toLowerCase();
    if (ownerPass && seen.ownerPassword !== fp(ownerPass)) { next.ownerPasswordHash = opts.hash(ownerPass); seen.ownerPassword = fp(ownerPass); changed = true; log('[auth] OWNER_PASSWORD from the Secrets is new or changed: it is now the owner password'); }
    if (servicePass && seen.servicePasskey !== fp(servicePass)) { next.servicePasskeyHash = opts.hash(servicePass); seen.servicePasskey = fp(servicePass); changed = true; log('[auth] SERVICE_PASSKEY from the Secrets is new or changed: it is now the manager passkey'); }
    if (ownerId && seen.ownerId !== ownerId) { next.ownerId = ownerId; seen.ownerId = ownerId; changed = true; }
    if (serviceId && seen.serviceId !== serviceId) { next.serviceId = serviceId; seen.serviceId = serviceId; changed = true; }
    if (!changed) return c;
    next.updatedAt = new Date().toISOString();
    try { writeBoth(next); } catch (err) { log(`[auth] could not save the login file: ${err}`); }
    return next;
  };

  const load = (): StoreCredentials => {
    const saved = loadSaved();
    return source === 'unset' ? saved : applyEnvChanges(saved);
  };

  const loadSaved = (): StoreCredentials => {
    const main = readJson(opts.credFile, opts.env, vaultKeyFile);
    if (main && isFull(main.data)) {
      source = 'file';
      if (main.needsReencrypt) {
        try { writeBoth(main.data); } catch { /* keep going */ }
      }
      return main.data;
    }

    const bak = readJson(bakFile, opts.env, vaultKeyFile);
    if (bak && isFull(bak.data)) { source = 'backup'; try { writeBoth(bak.data); } catch { /* keep going */ } return bak.data; }

    const outside = outFile ? readJson(outFile, opts.env, vaultKeyFile) : null;
    if (outside && isFull(outside.data)) { source = 'backup'; try { writeBoth(outside.data); } catch { /* keep going */ } return outside.data; }

    // the password file is gone, but the shop settings still carry the hashes the owner saved
    const store = readJson(opts.dataFile, opts.env, vaultKeyFile);
    const s = store?.data?.settings;
    if (s && (s.ownerPasswordHash || s.servicePasskeyHash)) {
      const rec: StoreCredentials = {
        ownerId: String(s.ownerId || 'owner').toLowerCase(),
        ownerPasswordHash: s.ownerPasswordHash || '',
        recoveryEmail: String(s.recoveryEmail || s.email || opts.env.RECOVERY_EMAIL || '').toLowerCase(),
        recoveryPhone: String(s.recoveryPhone || opts.env.RECOVERY_PHONE || ''),
        serviceId: String(s.serviceId || 'manager').toLowerCase(),
        servicePasskeyHash: s.servicePasskeyHash || '',
        isOwnerConfigured: true,
        updatedAt: new Date().toISOString()
      };
      source = 'store';
      try { writeBoth(rec); } catch { /* keep going */ }
      return rec;
    }

    const fresh = fromEnvOrDefault();
    { const e = opts.env; const op = e.OWNER_PASSWORD?.trim(), sp = e.SERVICE_PASSKEY?.trim();
      fresh.envFp = { ownerPassword: op ? fp(op) : undefined, servicePasskey: sp ? fp(sp) : undefined, ownerId: e.OWNER_ID?.trim().toLowerCase() || undefined, serviceId: e.SERVICE_ID?.trim().toLowerCase() || undefined }; }
    // only a complete set is written to disk; a half-empty one would just be ignored on the next start anyway
    if (fresh.ownerPasswordHash && fresh.servicePasskeyHash) { try { writeBoth(fresh); } catch (e) { log(`[auth] could not save the login file: ${e}`); } }
    return fresh;
  };

  let current = load();
  log(
    source === 'unset'
      ? '[auth] WARNING: no saved or configured owner/manager password was found. There is NO default password, so the owner and manager logins are switched off. Add OWNER_PASSWORD and SERVICE_PASSKEY in the Secrets and restart.'
      : `[auth] owner/manager logins loaded from ${source}`
  );

  return {
    get: (): StoreCredentials => current,
    get source(): CredentialSource { return source; },
    /** Saves a change to disk (two copies) BEFORE returning, so it survives a restart. Throws if it could not be saved. */
    save(updates: Partial<StoreCredentials>): StoreCredentials {
      const normalizedUpdates = { ...updates };
      if (typeof normalizedUpdates.mailAppPassword === 'string' && normalizedUpdates.mailAppPassword) {
        normalizedUpdates.mailAppPassword = decryptSecretAtRest(normalizedUpdates.mailAppPassword, opts.env, vaultKeyFile);
      }
      const next: StoreCredentials = { ...current, ...normalizedUpdates, isOwnerConfigured: true, updatedAt: new Date().toISOString() };
      writeBoth(next);
      current = next;
      source = 'file'; // the owner has now chosen these logins: they are no longer the built-in/environment ones (the cloud copy must include them)
      return next;
    },
    hydrate(remote: Partial<StoreCredentials>): { cred: StoreCredentials; envChanged: boolean } {
      const remoteMailUser = typeof remote.mailUser === 'string' ? remote.mailUser.trim().toLowerCase() : '';
      const nextMailUser = remoteMailUser || current.mailUser || '';
      const decryptedRemotePass = typeof remote.mailAppPassword === 'string' && remote.mailAppPassword
        ? decryptSecretAtRest(remote.mailAppPassword, opts.env, vaultKeyFile)
        : '';
      const nextMailPass = decryptedRemotePass || current.mailAppPassword || '';
      const merged: StoreCredentials = {
        ...current,
        ...remote,
        mailUser: nextMailUser,
        ...(nextMailPass ? { mailAppPassword: nextMailPass } : {}),
        ownerId: String(remote.ownerId || current.ownerId || 'owner').toLowerCase(),
        serviceId: String(remote.serviceId || current.serviceId || 'manager').toLowerCase(),
        ownerPasswordHash: String(remote.ownerPasswordHash || current.ownerPasswordHash || ''),
        servicePasskeyHash: String(remote.servicePasskeyHash || current.servicePasskeyHash || ''),
        recoveryEmail: String(remote.recoveryEmail || current.recoveryEmail || '').toLowerCase(),
        recoveryPhone: String(remote.recoveryPhone || current.recoveryPhone || ''),
        isOwnerConfigured: Boolean(remote.isOwnerConfigured ?? current.isOwnerConfigured ?? true),
        envFp: remote.envFp && typeof remote.envFp === 'object' ? { ...remote.envFp } : { ...(current.envFp || {}) },
        updatedAt: new Date().toISOString()
      };
      const withEnv = applyEnvChanges(merged);
      const envChanged = withEnv !== merged;
      if (!envChanged) {
        try { writeBoth(withEnv); } catch { /* best effort mirror */ }
      }
      current = withEnv;
      if (withEnv.ownerPasswordHash || withEnv.servicePasskeyHash) source = 'file';
      return { cred: withEnv, envChanged };
    }
  };
}
