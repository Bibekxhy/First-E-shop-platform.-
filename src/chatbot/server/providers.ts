import { createHash } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { SHOP } from '../../shopConfig.ts';
import type { ChatMessage, OrderDraft, ProductCard } from '../types.ts';
import { TOOL_DECLARATIONS, executeTool, searchProducts, extractProductCards } from './tools.ts';
import type { ShopData } from './tools.ts';
import { isShopRelated, offTopicReply } from './topic.ts';
import {
  buildSystemPrompt,
  buildPreSearchArgs,
  compactPreSearchSummary,
  formatConciseReply,
  runChat,
  ChatError,
  diagnose,
  modelCandidates,
  shouldTryNextModel,
  redact,
  type GenerateFn
} from './chat.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Supported Models per Provider
// ─────────────────────────────────────────────────────────────────────────────

export const GEMINI_FREE_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen'
];

export const GROK_FREE_MODELS = [
  'grok-3-mini-fast',
  'grok-3-mini',
  'grok-3-fast'
];

export const GROQ_FREE_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'qwen/qwen3-32b'
];

export const OPENROUTER_FREE_MODELS = [
  'openrouter/free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free'
];

export const EXPLABS_GATEWAY_BASE_URL = 'https://api.experientiallabs.ai/v1';

export const EXPLABS_FREE_MODELS = [
  'gpt-4o-mini',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'deepseek-chat'
];

export type ProviderId = 'gemini' | 'grok' | 'groq' | 'openrouter' | 'explabs';
export type CooldownReason = 'quota' | 'auth' | 'unavailable';

interface ProviderCooldown {
  until: number;
  reason: CooldownReason;
  seconds: number;
}

const lastWorkingModel: Partial<Record<ProviderId, string>> = {};
const providerCooldowns: Partial<Record<ProviderId, ProviderCooldown>> = {};
const geminiClients = new Map<string, GoogleGenAI>();
const unavailableModels = new Map<string, number>();
const discoveredModelsCache = new Map<string, { models: string[]; expiresAt: number }>();

const MODEL_CACHE_TTL_MS = 30 * 60 * 1000;
const MODEL_DISCOVERY_TIMEOUT_MS = 3000;

function getKeyFingerprint(apiKey: string): string {
  return createHash('sha256').update(apiKey.trim()).digest('hex').slice(0, 12);
}

function isModelUnavailable(provider: ProviderId, keyFp: string, model: string, now = Date.now()): boolean {
  const k = `${provider}:${keyFp}:${model}`;
  const exp = unavailableModels.get(k);
  if (!exp) return false;
  if (exp <= now) {
    unavailableModels.delete(k);
    return false;
  }
  return true;
}

function markModelUnavailable(provider: ProviderId, keyFp: string, model: string, now = Date.now()): void {
  if (unavailableModels.size > 200) unavailableModels.clear();
  unavailableModels.set(`${provider}:${keyFp}:${model}`, now + MODEL_CACHE_TTL_MS);
}

function getGeminiClient(apiKey: string): GoogleGenAI {
  let client = geminiClients.get(apiKey);
  if (!client) {
    client = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
    });
    if (geminiClients.size > 4) geminiClients.clear();
    geminiClients.set(apiKey, client);
  }
  return client;
}

// Fast-fail per-attempt timeouts: sub-second target for gemini-3.5-flash-lite, instant switchover if a provider stalls
const TIMEOUT_GEMINI_WITH_BACKUP_MS = 8500;
const TIMEOUT_GEMINI_BACKUP_MODEL_MS = 9500;
const TIMEOUT_GEMINI_SOLO_MS = 14000;
const TIMEOUT_GROK_MS = 6500;
const TIMEOUT_OPENROUTER_MS = 7500;
const MAX_OPENROUTER_MODELS_PER_TURN = 3;

const COOLDOWN_QUOTA_DEFAULT_SEC = 60;
const COOLDOWN_QUOTA_MIN_SEC = 20;
const COOLDOWN_QUOTA_MAX_SEC = 180;
const COOLDOWN_AUTH_SEC = 180;
const COOLDOWN_UNAVAILABLE_SEC = 20;
const COOLDOWN_NO_ACCESSIBLE_MODELS_SEC = 300;

// ─────────────────────────────────────────────────────────────────────────────
// Health Monitoring, Cooldown State & Secret Redaction
// ─────────────────────────────────────────────────────────────────────────────

export interface ProviderHealth {
  name: ProviderId;
  status: 'healthy' | 'cooldown' | 'degraded' | 'unconfigured' | 'error';
  keyConfigured: boolean;
  models: string[];
  lastUsedModel?: string;
  lastSuccessTime?: string;
  lastErrorTime?: string;
  lastErrorReason?: string;
  cooldownRemainingSeconds?: number;
  cooldownReason?: CooldownReason;
  successCount: number;
  failureCount: number;
}

const createEmptyHealth = (name: ProviderId, models: string[]): ProviderHealth => ({
  name,
  status: 'unconfigured',
  keyConfigured: false,
  models,
  successCount: 0,
  failureCount: 0
});

const healthState: Record<ProviderId, ProviderHealth> = {
  gemini: createEmptyHealth('gemini', GEMINI_FREE_MODELS),
  grok: createEmptyHealth('grok', GROK_FREE_MODELS),
  groq: createEmptyHealth('groq', GROQ_FREE_MODELS),
  openrouter: createEmptyHealth('openrouter', OPENROUTER_FREE_MODELS),
  explabs: createEmptyHealth('explabs', EXPLABS_FREE_MODELS)
};

/** Resets cooldowns, cached working models, and health counters (for tests). */
export function resetProviderState(): void {
  unavailableModels.clear();
  discoveredModelsCache.clear();
  for (const id of ['gemini', 'grok', 'groq', 'openrouter', 'explabs'] as ProviderId[]) {
    delete lastWorkingModel[id];
    delete providerCooldowns[id];
    const models =
      id === 'gemini' ? GEMINI_FREE_MODELS :
      id === 'grok' ? GROK_FREE_MODELS :
      id === 'groq' ? GROQ_FREE_MODELS :
      id === 'openrouter' ? OPENROUTER_FREE_MODELS :
      EXPLABS_FREE_MODELS;
    healthState[id] = createEmptyHealth(id, models);
  }
}

/** Redacts all API keys and secrets from string log outputs. Never reveals secret strings. */
export function redactSecrets(text: unknown, env: NodeJS.ProcessEnv = process.env): string {
  let str = String(text ?? '');
  const keys = [
    env.GEMINI_API_KEY,
    env.GROK_API_KEY,
    env.XAI_API_KEY,
    env.GROQ_API_KEY,
    env.OPENROUTER_API_KEY,
    env.EXPLABS_API_KEY
  ].filter((k): k is string => typeof k === 'string' && k.trim().length >= 6);

  for (const k of keys) {
    str = str.split(k.trim()).join('[REDACTED_SECRET]');
  }

  return str
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/xai-[A-Za-z0-9_-]{16,}/g, '[REDACTED_GROK_KEY]')
    .replace(/gsk_[A-Za-z0-9_-]{16,}/g, '[REDACTED_GROQ_KEY]')
    .replace(/sk-or-v1-[A-Za-z0-9_-]{16,}/g, '[REDACTED_OPENROUTER_KEY]')
    .replace(/sk-or-[A-Za-z0-9_-]{16,}/g, '[REDACTED_OPENROUTER_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{12,}/gi, '$1[REDACTED_KEY]')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED_KEY]');
}

function getCooldownRemainingSec(provider: ProviderId, now = Date.now()): number {
  const cd = providerCooldowns[provider];
  if (!cd) return 0;
  const remMs = cd.until - now;
  if (remMs <= 0) {
    delete providerCooldowns[provider];
    return 0;
  }
  return Math.max(1, Math.ceil(remMs / 1000));
}

function setCooldown(provider: ProviderId, reason: CooldownReason, seconds: number, now = Date.now()): void {
  const clamped = Math.max(5, Math.min(300, Math.round(seconds)));
  providerCooldowns[provider] = {
    until: now + clamped * 1000,
    reason,
    seconds: clamped
  };
}

export function updateProviderHealth(
  provider: ProviderId,
  keyConfigured: boolean,
  outcome: { success: boolean; model?: string; error?: string; cooldownReason?: CooldownReason }
): void {
  const p = healthState[provider];
  p.keyConfigured = keyConfigured;
  const nowIso = new Date().toISOString();

  if (!keyConfigured) {
    p.status = 'unconfigured';
    delete p.cooldownRemainingSeconds;
    delete p.cooldownReason;
    return;
  }

  if (outcome.success) {
    p.successCount++;
    p.lastSuccessTime = nowIso;
    if (outcome.model) p.lastUsedModel = outcome.model;
    p.status = 'healthy';
    delete providerCooldowns[provider];
    delete p.cooldownRemainingSeconds;
    delete p.cooldownReason;
  } else {
    p.failureCount++;
    p.lastErrorTime = nowIso;
    p.lastErrorReason = redactSecrets(outcome.error || 'Unknown error');
    const rem = getCooldownRemainingSec(provider);
    if (rem > 0) {
      p.status = 'cooldown';
      p.cooldownRemainingSeconds = rem;
      p.cooldownReason = providerCooldowns[provider]?.reason || outcome.cooldownReason;
    } else {
      p.status = p.successCount > 0 ? 'degraded' : 'error';
      delete p.cooldownRemainingSeconds;
      delete p.cooldownReason;
    }
  }
}

export function getProviderHealthSummary(): Record<ProviderId, ProviderHealth> {
  const env = process.env;
  const now = Date.now();
  const grokRoute = resolveGrokRoutes(env);

  healthState.gemini.keyConfigured = Boolean((env.GEMINI_API_KEY || '').trim());
  healthState.grok.keyConfigured = Boolean(grokRoute.xaiKey);
  healthState.groq.keyConfigured = Boolean(grokRoute.groqKey);
  healthState.openrouter.keyConfigured = Boolean((env.OPENROUTER_API_KEY || '').trim());
  healthState.explabs.keyConfigured = Boolean((env.EXPLABS_API_KEY || '').trim());

  for (const id of ['gemini', 'grok', 'groq', 'openrouter', 'explabs'] as ProviderId[]) {
    const p = healthState[id];
    if (!p.keyConfigured) {
      p.status = 'unconfigured';
      delete p.cooldownRemainingSeconds;
      delete p.cooldownReason;
      continue;
    }
    const rem = getCooldownRemainingSec(id, now);
    if (rem > 0) {
      p.status = 'cooldown';
      p.cooldownRemainingSeconds = rem;
      p.cooldownReason = providerCooldowns[id]?.reason;
    } else {
      delete p.cooldownRemainingSeconds;
      delete p.cooldownReason;
      if (p.status === 'cooldown' || p.status === 'unconfigured') {
        p.status = p.successCount > 0 ? 'healthy' : 'degraded';
      }
    }
  }

  return JSON.parse(JSON.stringify(healthState));
}

// ─────────────────────────────────────────────────────────────────────────────
// Key Routing & Model Ordering Helpers
// ─────────────────────────────────────────────────────────────────────────────

function sanitizeModelName(raw: string | undefined): string | null {
  const m = String(raw || '').trim();
  return /^[a-zA-Z0-9._:/-]{3,80}$/.test(m) ? m : null;
}

function buildOrderedModels(defaults: string[], envModel: string | undefined, preferred?: string): string[] {
  const custom = sanitizeModelName(envModel);
  const base = custom ? [custom, ...defaults.filter((m) => m !== custom)] : [...defaults];
  if (preferred && base.includes(preferred)) {
    return [preferred, ...base.filter((m) => m !== preferred)];
  }
  return base;
}

interface GrokRoutes {
  xaiKey: string;
  groqKey: string;
}

/**
 * Resolves Grok (xAI) and Groq keys cleanly.
 * Auto-detects key prefixes (`gsk_` = Groq, `xai-` = xAI Grok) so even if a key
 * was saved under the alternate env name, it routes to the right endpoint.
 */
function resolveGrokRoutes(env: NodeJS.ProcessEnv = process.env): GrokRoutes {
  const rawGrok = (env.GROK_API_KEY || env.XAI_API_KEY || '').trim();
  const rawGroq = (env.GROQ_API_KEY || '').trim();

  let xaiKey = '';
  let groqKey = '';

  if (rawGrok) {
    if (rawGrok.startsWith('gsk_')) {
      groqKey = rawGrok;
    } else {
      xaiKey = rawGrok;
    }
  }

  if (rawGroq && rawGroq !== rawGrok) {
    if (rawGroq.startsWith('xai-') && !xaiKey) {
      xaiKey = rawGroq;
    } else if (!groqKey) {
      groqKey = rawGroq;
    }
  }

  return { xaiKey, groqKey };
}

// ─────────────────────────────────────────────────────────────────────────────
// Error Inspection & Fast-Fail Classification
// ─────────────────────────────────────────────────────────────────────────────

interface HttpError extends Error {
  status?: number;
  retryAfterSeconds?: number;
  provider?: ProviderId;
}

function makeHttpError(
  message: string,
  status?: number,
  retryAfterSeconds?: number,
  provider?: ProviderId
): HttpError {
  const err: HttpError = new Error(message);
  if (status) err.status = status;
  if (retryAfterSeconds && retryAfterSeconds > 0) err.retryAfterSeconds = retryAfterSeconds;
  if (provider) err.provider = provider;
  return err;
}

function parseRetryAfterSeconds(err: any, retryHeader?: string | null): number | undefined {
  if (retryHeader) {
    const asNum = Number(retryHeader.trim());
    if (Number.isFinite(asNum) && asNum > 0) return Math.round(asNum);
    const asDate = Date.parse(retryHeader);
    if (!Number.isNaN(asDate)) {
      const diff = Math.ceil((asDate - Date.now()) / 1000);
      if (diff > 0) return diff;
    }
  }
  const explicit = Number(err?.retryAfterSeconds);
  if (Number.isFinite(explicit) && explicit > 0) return Math.round(explicit);

  const msg = String(err?.message || err || '');
  const m =
    msg.match(/retry[^0-9]{0,20}(\d{1,4})\s?s/i) ||
    msg.match(/try again in\s+(\d{1,4})\s?s/i) ||
    msg.match(/"retryDelay"\s*:\s*"(\d{1,4})s"/i);
  if (m) return Number(m[1]);
  return undefined;
}

interface FailureClassification {
  kind: 'quota' | 'auth' | 'model_not_found' | 'bad_request' | 'timeout' | 'unavailable' | 'other';
  cooldownReason?: CooldownReason;
  cooldownSeconds?: number;
  skipRemainingModelsOnProvider: boolean;
}

function classifyProviderFailure(err: any, provider: ProviderId): FailureClassification {
  const status = Number(err?.status ?? err?.code ?? err?.error?.code) || 0;
  const msg = `${err?.message || ''} ${err?.error?.status || ''}`.toLowerCase();
  const isAbort = err?.name === 'AbortError' || (err instanceof ChatError && err.code === 'timeout') || /timed out|timeout/.test(msg);

  if (status === 401 || status === 403 || /invalid_api_key|api key not valid|api_key_invalid|permission_denied|unauthorized|incorrect api key|invalid key/.test(msg)) {
    return {
      kind: 'auth',
      cooldownReason: 'auth',
      cooldownSeconds: COOLDOWN_AUTH_SEC,
      skipRemainingModelsOnProvider: true
    };
  }

  // OpenRouter 402 = insufficient credits
  if (status === 402 || /insufficient credits|payment required|exceeded your current quota|billing/.test(msg)) {
    return {
      kind: 'quota',
      cooldownReason: 'quota',
      cooldownSeconds: COOLDOWN_AUTH_SEC,
      skipRemainingModelsOnProvider: true
    };
  }

  if (status === 429 || /resource_exhausted|quota|rate limit|rate_limit|too many requests/.test(msg)) {
    const parsed = parseRetryAfterSeconds(err);
    const cooldownSeconds = parsed
      ? Math.max(COOLDOWN_QUOTA_MIN_SEC, Math.min(COOLDOWN_QUOTA_MAX_SEC, parsed))
      : COOLDOWN_QUOTA_DEFAULT_SEC;

    // On OpenRouter `:free` models, a 429 can sometimes be per-upstream-model rather than key-wide;
    // allow trying another OpenRouter free model (e.g. openrouter/free) unless credits/daily key limit hit.
    const isPerModelOpenRouterUpstream =
      provider === 'openrouter' &&
      !/key limit|account|credits|spend limit/i.test(msg);

    return {
      kind: 'quota',
      cooldownReason: 'quota',
      cooldownSeconds,
      skipRemainingModelsOnProvider: !isPerModelOpenRouterUpstream
    };
  }

  if (isAbort) {
    return {
      kind: 'timeout',
      cooldownReason: 'unavailable',
      cooldownSeconds: COOLDOWN_UNAVAILABLE_SEC,
      skipRemainingModelsOnProvider: true
    };
  }

  if (status === 404 || /is not found|not found|unknown model|does not exist|no endpoints found|unavailable for free/.test(msg)) {
    return {
      kind: 'model_not_found',
      cooldownReason: 'unavailable',
      cooldownSeconds: COOLDOWN_NO_ACCESSIBLE_MODELS_SEC,
      skipRemainingModelsOnProvider: false
    };
  }

  if (status === 400 || /invalid_argument/.test(msg)) {
    return {
      kind: 'bad_request',
      skipRemainingModelsOnProvider: false
    };
  }

  if (status >= 500 || /unavailable|overloaded|high demand|fetch failed|econnrefused|enotfound|econnreset|socket/.test(msg)) {
    return {
      kind: 'unavailable',
      cooldownReason: 'unavailable',
      cooldownSeconds: COOLDOWN_UNAVAILABLE_SEC,
      skipRemainingModelsOnProvider: false
    };
  }

  return {
    kind: 'other',
    skipRemainingModelsOnProvider: false
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// OpenAI-Compatible Provider Engine (Grok xAI, Groq, OpenRouter)
// ─────────────────────────────────────────────────────────────────────────────

function toOpenAiTools(declarations: typeof TOOL_DECLARATIONS) {
  return declarations.map((d: any) => {
    const rawParams = d.parameters ? JSON.parse(JSON.stringify(d.parameters)) : null;
    if (rawParams) {
      if (rawParams.type) rawParams.type = String(rawParams.type).toLowerCase();
      if (rawParams.properties) {
        for (const key of Object.keys(rawParams.properties)) {
          if (rawParams.properties[key].type) {
            rawParams.properties[key].type = String(rawParams.properties[key].type).toLowerCase();
          }
        }
      }
    }
    return {
      type: 'function',
      function: {
        name: d.name,
        description: d.description,
        ...(rawParams ? { parameters: rawParams } : {})
      }
    };
  });
}

export interface ProviderResponse {
  reply: string;
  cards: ProductCard[];
  orderDraft: OrderDraft | null;
  toolCalls: string[];
  provider: ProviderId;
  model: string;
}

interface OpenAiCompatOptions {
  provider: 'grok' | 'groq' | 'openrouter' | 'explabs';
  label: string;
  endpoint: string;
  apiKey: string;
  models: string[];
  timeoutMs: number;
  maxModelsToTry: number;
  extraHeaders?: Record<string, string>;
  messages: ChatMessage[];
  shop: ShopData;
  preSearchedCards: Map<string, ProductCard>;
  preSearchedDraft: OrderDraft | null;
  initialToolCalls: string[];
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  provider: ProviderId,
  label: string
): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    if (!resp.ok) {
      const errorText = await resp.text().catch(() => '');
      const retrySec = parseRetryAfterSeconds(errorText, resp.headers?.get?.('retry-after'));
      throw makeHttpError(
        `${label} API returned HTTP ${resp.status}: ${errorText.slice(0, 240)}`,
        resp.status,
        retrySec,
        provider
      );
    }
    return await resp.json();
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw makeHttpError(`${label} request timed out after ${timeoutMs}ms`, 504, undefined, provider);
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

const GROQ_PREFERRED_RANK = [
  'openai/gpt-oss-120b',
  'llama-3.3-70b-versatile',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'openai/gpt-oss-20b',
  'qwen/qwen3-32b',
  'llama-3.1-8b-instant',
  'groq/compound',
  'groq/compound-mini'
];

const OPENROUTER_PREFERRED_RANK = [
  'openrouter/free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'nvidia/nemotron-3.5-super-vl:free'
];

function rankDiscoveredModels(provider: 'grok' | 'groq' | 'openrouter' | 'explabs', rawList: any[]): string[] {
  const valid: string[] = [];
  for (const item of rawList) {
    const id = typeof item?.id === 'string' ? item.id.trim() : '';
    if (!id) continue;
    if (item?.active === false) continue;
    if (provider === 'groq') {
      if (/(whisper|distil-whisper|tts|orpheus|guard|safeguard|embed|moderation)/i.test(id)) continue;
      valid.push(id);
    } else if (provider === 'openrouter') {
      if (id !== 'openrouter/free' && !id.endsWith(':free')) continue;
      if (/(guard|embed|moderation|audio|whisper|tts)/i.test(id)) continue;
      valid.push(id);
    } else {
      if (/(image|imagine|video|embed|tts|whisper|moderation|rerank)/i.test(id)) continue;
      valid.push(id);
    }
  }
  const preferred =
    provider === 'groq' ? GROQ_PREFERRED_RANK :
    provider === 'openrouter' ? OPENROUTER_PREFERRED_RANK :
    provider === 'explabs' ? EXPLABS_FREE_MODELS :
    GROK_FREE_MODELS;

  const rankIndex = (id: string) => {
    const idx = preferred.indexOf(id);
    return idx === -1 ? preferred.length + 1 : idx;
  };
  return Array.from(new Set(valid)).sort((a, b) => rankIndex(a) - rankIndex(b));
}

async function discoverProviderModels(
  provider: 'grok' | 'groq' | 'openrouter' | 'explabs',
  chatEndpoint: string,
  apiKey: string,
  keyFp: string
): Promise<string[] | null> {
  const cacheKey = `${provider}:${keyFp}`;
  const cached = discoveredModelsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.models;
  }

  const modelsUrl = chatEndpoint.replace(/\/chat\/completions$/, '/models');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_DISCOVERY_TIMEOUT_MS);
  try {
    const resp = await fetch(modelsUrl, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${apiKey.trim()}` },
      signal: controller.signal
    });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    if (!Array.isArray(data?.data)) return null;
    const ranked = rankDiscoveredModels(provider, data.data);
    if (discoveredModelsCache.size > 40) discoveredModelsCache.clear();
    discoveredModelsCache.set(cacheKey, { models: ranked, expiresAt: Date.now() + MODEL_CACHE_TTL_MS });
    return ranked;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function runOpenAiCompatibleProvider(opts: OpenAiCompatOptions): Promise<ProviderResponse> {
  const {
    provider,
    label,
    endpoint,
    apiKey,
    models,
    timeoutMs,
    maxModelsToTry,
    extraHeaders = {},
    messages,
    shop,
    preSearchedCards,
    preSearchedDraft,
    initialToolCalls
  } = opts;

  const systemPrompt = buildSystemPrompt(shop);
  const tools = toOpenAiTools(TOOL_DECLARATIONS);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${apiKey.trim()}`,
    ...extraHeaders
  };

  const keyFp = getKeyFingerprint(apiKey);
  let cachedDiscovery = discoveredModelsCache.get(`${provider}:${keyFp}`);
  if (provider === 'explabs' && (!cachedDiscovery || cachedDiscovery.expiresAt <= Date.now()) && !process.env.EXPLABS_MODEL) {
    const initialDiscovered = await discoverProviderModels(provider, endpoint, apiKey, keyFp);
    if (initialDiscovered && initialDiscovered.length > 0) {
      cachedDiscovery = discoveredModelsCache.get(`${provider}:${keyFp}`);
    }
  }
  const seedModels =
    cachedDiscovery && cachedDiscovery.expiresAt > Date.now()
      ? [...cachedDiscovery.models, ...models.filter((m) => !cachedDiscovery.models.includes(m))]
      : models;

  let queue = seedModels.filter((m) => !isModelUnavailable(provider, keyFp, m));
  let discoveryAttempted = Boolean(cachedDiscovery && cachedDiscovery.expiresAt > Date.now());

  if (queue.length === 0) {
    const discovered = await discoverProviderModels(provider, endpoint, apiKey, keyFp);
    discoveryAttempted = true;
    if (discovered && discovered.length > 0) {
      queue = discovered.filter((m) => !isModelUnavailable(provider, keyFp, m));
    }
  }

  if (queue.length === 0) {
    throw makeHttpError(`No accessible ${label} chat models available for this API key.`, 404, undefined, provider);
  }

  let lastError: Error | null = null;
  const attempted = new Set<string>();
  const maxAttempts = Math.max(maxModelsToTry, 3);

  while (queue.length > 0 && attempted.size < maxAttempts) {
    const model = queue.shift()!;
    if (attempted.has(model) || isModelUnavailable(provider, keyFp, model)) continue;
    attempted.add(model);
    const cards = new Map<string, ProductCard>(preSearchedCards);
    let orderDraft: OrderDraft | null = preSearchedDraft;
    const toolCalls: string[] = [...initialToolCalls];

    const formattedMessages: any[] = [
      { role: 'system', content: systemPrompt },
      ...messages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.text
      }))
    ];

    let includeTools = true;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const requestBody: any = {
          model,
          messages: formattedMessages,
          temperature: 0.3,
          max_tokens: 200
        };
        if (includeTools) {
          requestBody.tools = tools;
          requestBody.tool_choice = 'auto';
        }

        const data = await fetchJsonWithTimeout(
          endpoint,
          { method: 'POST', headers, body: JSON.stringify(requestBody) },
          timeoutMs,
          provider,
          label
        );

        const choiceMessage = data?.choices?.[0]?.message;
        if (!choiceMessage) {
          throw makeHttpError(`${label} returned an empty choice object.`, 502, undefined, provider);
        }

        // Execute tool calls if the model requested any (e.g. prepare_order or filtered search)
        if (Array.isArray(choiceMessage.tool_calls) && choiceMessage.tool_calls.length > 0) {
          formattedMessages.push(choiceMessage);

          for (const call of choiceMessage.tool_calls.slice(0, 4)) {
            const name = String(call.function?.name || '');
            let args: any = {};
            try {
              args = JSON.parse(call.function?.arguments || '{}');
            } catch { /* empty */ }

            toolCalls.push(name);
            const out = executeTool(shop, name, args);
            for (const c of out.cards || []) cards.set(c.id, c);
            if (out.draft) orderDraft = out.draft;

            formattedMessages.push({
              role: 'tool',
              tool_call_id: call.id,
              content: JSON.stringify(out.result)
            });
          }

          const data2 = await fetchJsonWithTimeout(
            endpoint,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                model,
                messages: formattedMessages,
                temperature: 0.3,
                max_tokens: 200
              })
            },
            timeoutMs,
            provider,
            label
          );

          const finalContent = String(data2?.choices?.[0]?.message?.content || '').trim();
          if (finalContent) {
            const finalCards = extractProductCards(finalContent, shop, [...cards.values()]);
            return {
              reply: formatConciseReply(finalContent),
              cards: finalCards,
              orderDraft,
              toolCalls,
              provider,
              model
            };
          }
        }

        const replyText = String(choiceMessage.content || '').trim();
        const extracted = extractProductCards(replyText, shop, [...cards.values()]);
        for (const card of extracted) cards.set(card.id, card);

        if (replyText) {
          return {
            reply: formatConciseReply(replyText),
            cards: [...cards.values()].slice(0, 6),
            orderDraft,
            toolCalls,
            provider,
            model
          };
        }
        if (cards.size > 0) {
          return {
            reply: 'Here are the matching items I found in our store:',
            cards: [...cards.values()].slice(0, 6),
            orderDraft,
            toolCalls,
            provider,
            model
          };
        }

        throw makeHttpError(`${label} model ${model} produced an empty response.`, 502, undefined, provider);
      } catch (err: any) {
        const msg = String(err?.message || err || '').toLowerCase();
        const status = Number(err?.status) || 0;

        // Some free OpenRouter / lightweight models reject function `tools` with 400/404;
        // retry the exact same model immediately without `tools`.
        if (
          attempt === 0 &&
          includeTools &&
          (status === 400 || status === 404) &&
          /tool|function|choice|support|schema/.test(msg)
        ) {
          includeTools = false;
          continue;
        }

        lastError = err;
        const classified = classifyProviderFailure(err, provider);

        if (classified.kind === 'model_not_found') {
          markModelUnavailable(provider, keyFp, model);
          if (!discoveryAttempted) {
            discoveryAttempted = true;
            const discovered = await discoverProviderModels(provider, endpoint, apiKey, keyFp);
            if (discovered !== null) {
              const liveSet = new Set(discovered);
              for (const qModel of queue) {
                if (!liveSet.has(qModel)) markModelUnavailable(provider, keyFp, qModel);
              }
              queue = discovered.filter((m) => !attempted.has(m) && !isModelUnavailable(provider, keyFp, m));
            }
          }
          console.log(`[ai-fallback] ${label} model "${model}" unavailable (404), trying next candidate (${queue.length} queued).`);
        } else {
          console.log(`[ai-fallback] ${label} model "${model}" skipped: ${redactSecrets(err?.message || err)}`);
        }

        if (classified.skipRemainingModelsOnProvider) {
          throw err; // Fail-fast straight to next provider
        }
        break; // Move to next model candidate
      }
    }
  }

  throw lastError || makeHttpError(`All ${label} candidate models failed to produce a valid response.`, 502, undefined, provider);
}

export async function runGrokProvider(
  apiKey: string,
  messages: ChatMessage[],
  shop: ShopData,
  preSearchedCards: Map<string, ProductCard>,
  preSearchedDraft: OrderDraft | null,
  initialToolCalls: string[]
): Promise<ProviderResponse> {
  const models = buildOrderedModels(GROK_FREE_MODELS, process.env.GROK_MODEL, lastWorkingModel.grok);
  const res = await runOpenAiCompatibleProvider({
    provider: 'grok',
    label: 'Grok',
    endpoint: 'https://api.x.ai/v1/chat/completions',
    apiKey,
    models,
    timeoutMs: TIMEOUT_GROK_MS,
    maxModelsToTry: 2,
    messages,
    shop,
    preSearchedCards,
    preSearchedDraft,
    initialToolCalls
  });
  lastWorkingModel.grok = res.model;
  return res;
}

export async function runGroqProvider(
  apiKey: string,
  messages: ChatMessage[],
  shop: ShopData,
  preSearchedCards: Map<string, ProductCard>,
  preSearchedDraft: OrderDraft | null,
  initialToolCalls: string[]
): Promise<ProviderResponse> {
  const models = buildOrderedModels(GROQ_FREE_MODELS, process.env.GROQ_MODEL, lastWorkingModel.groq);
  const res = await runOpenAiCompatibleProvider({
    provider: 'groq',
    label: 'Groq',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    apiKey,
    models,
    timeoutMs: TIMEOUT_GROK_MS,
    maxModelsToTry: 2,
    messages,
    shop,
    preSearchedCards,
    preSearchedDraft,
    initialToolCalls
  });
  lastWorkingModel.groq = res.model;
  return res;
}

export async function runOpenRouterProvider(
  apiKey: string,
  messages: ChatMessage[],
  shop: ShopData,
  preSearchedCards: Map<string, ProductCard>,
  preSearchedDraft: OrderDraft | null,
  initialToolCalls: string[]
): Promise<ProviderResponse> {
  const models = buildOrderedModels(OPENROUTER_FREE_MODELS, process.env.OPENROUTER_MODEL, lastWorkingModel.openrouter);
  const res = await runOpenAiCompatibleProvider({
    provider: 'openrouter',
    label: 'OpenRouter',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    apiKey,
    models,
    timeoutMs: TIMEOUT_OPENROUTER_MS,
    maxModelsToTry: MAX_OPENROUTER_MODELS_PER_TURN,
    extraHeaders: {
      'HTTP-Referer': SHOP.chatbotReferer,
      'X-Title': SHOP.chatbotTitle
    },
    messages,
    shop,
    preSearchedCards,
    preSearchedDraft,
    initialToolCalls
  });
  lastWorkingModel.openrouter = res.model;
  return res;
}

export async function runExpLabsProvider(
  apiKey: string,
  messages: ChatMessage[],
  shop: ShopData,
  preSearchedCards: Map<string, ProductCard>,
  preSearchedDraft: OrderDraft | null,
  initialToolCalls: string[]
): Promise<ProviderResponse> {
  const models = buildOrderedModels(EXPLABS_FREE_MODELS, process.env.EXPLABS_MODEL, lastWorkingModel.explabs);
  const res = await runOpenAiCompatibleProvider({
    provider: 'explabs',
    label: 'Experiential Labs',
    endpoint: `${EXPLABS_GATEWAY_BASE_URL}/chat/completions`,
    apiKey,
    models,
    timeoutMs: TIMEOUT_OPENROUTER_MS,
    maxModelsToTry: 3,
    messages,
    shop,
    preSearchedCards,
    preSearchedDraft,
    initialToolCalls
  });
  lastWorkingModel.explabs = res.model;
  return res;
}

// ─────────────────────────────────────────────────────────────────────────────
// Multi-Provider Fast-Failover Orchestrator
// ─────────────────────────────────────────────────────────────────────────────

export interface MultiProviderOptions {
  messages: ChatMessage[];
  shop: ShopData;
  generateOverride?: GenerateFn;
  /** Internal testing option to exercise Gemini cooldown logic even when generateOverride is supplied. */
  respectCooldownsWithOverride?: boolean;
}

export async function runMultiProviderChat(opts: MultiProviderOptions): Promise<ProviderResponse> {
  const { messages, shop, generateOverride, respectCooldownsWithOverride } = opts;
  const env = process.env;
  const startedAt = Date.now();

  const geminiKey = (env.GEMINI_API_KEY || '').trim();
  const grokRoutes = resolveGrokRoutes(env);
  const openrouterKey = (env.OPENROUTER_API_KEY || '').trim();
  const explabsKey = (env.EXPLABS_API_KEY || '').trim();

  const hasBackups = Boolean(grokRoutes.xaiKey || grokRoutes.groqKey || openrouterKey || explabsKey);

  if (!geminiKey && !grokRoutes.xaiKey && !grokRoutes.groqKey && !openrouterKey && !explabsKey && !generateOverride) {
    throw new ChatError(
      'not_configured',
      'The assistant is not configured on this server yet. Please verify the API key settings.'
    );
  }

  const shopName = String(shop.settings?.shopName || 'our shop').slice(0, 80);

  // Off-topic gate before touching any external provider
  if (!isShopRelated(messages, shop)) {
    return {
      reply: offTopicReply(shopName, messages[messages.length - 1]?.text || ''),
      cards: [],
      orderDraft: null,
      toolCalls: ['off_topic'],
      provider: 'gemini',
      model: 'static-offtopic'
    };
  }

  // FAST PATH catalog search attached once and reused across whichever provider runs
  const preSearchedCards = new Map<string, ProductCard>();
  const preSearchedDraft: OrderDraft | null = null;
  const initialToolCalls: string[] = [];

  const lastText = messages[messages.length - 1]?.text || '';
  const preArgs = buildPreSearchArgs(lastText);

  const updatedMessages = [...messages];
  if (preArgs) {
    try {
      const pre = searchProducts(shop, preArgs);
      if (pre.cards && pre.cards.length > 0) {
        for (const c of pre.cards) preSearchedCards.set(c.id, c);
        initialToolCalls.push('pre_search');
        const lastMsg = { ...updatedMessages[updatedMessages.length - 1] };
        lastMsg.text = `${lastText}\n\n[Catalogue matches for this message, already shown to customer as photo cards (reply in 1 short sentence): ${compactPreSearchSummary(pre.result)}]`;
        updatedMessages[updatedMessages.length - 1] = lastMsg;
      }
    } catch { /* proceed */ }
  }

  const errorsEncountered: Array<{ provider: ProviderId; kind: string; retryAfterSeconds?: number; message: string }> = [];
  const skippedDueToCooldown: Array<{ provider: ProviderId; reason: CooldownReason; remainingSec: number }> = [];

  const useGeminiCooldown = !generateOverride || Boolean(respectCooldownsWithOverride);

  const tryGemini = async (): Promise<ProviderResponse | null> => {
    const attemptStart = Date.now();
    try {
      let generateFn = generateOverride;
      if (!generateFn) {
        const ai = getGeminiClient(geminiKey);
        generateFn = (r) => ai.models.generateContent(r as any);
      }

      const candidateList = modelCandidates(process.env);
      const cached = lastWorkingModel.gemini;
      const models = cached && candidateList.includes(cached)
        ? [cached, ...candidateList.filter((m) => m !== cached)]
        : candidateList;

      let out = null;
      let selectedModel = models[0];

      for (let i = 0; i < models.length; i++) {
        selectedModel = models[i];
        const timeoutMs = hasBackups
          ? (i === 0 ? TIMEOUT_GEMINI_WITH_BACKUP_MS : TIMEOUT_GEMINI_BACKUP_MODEL_MS)
          : (i < models.length - 1 ? TIMEOUT_GEMINI_SOLO_MS : 15000);

        try {
          out = await runChat({
            generate: generateFn,
            model: selectedModel,
            messages: updatedMessages,
            shop,
            timeoutMs
          });
          break;
        } catch (e: any) {
          const failure = classifyProviderFailure(e, 'gemini');
          // Fast-fail directly to Grok when Gemini hits quota or auth and backup providers exist
          if (hasBackups && (failure.kind === 'quota' || failure.kind === 'auth')) {
            throw e;
          }
          if (i < models.length - 1 && shouldTryNextModel(e)) {
            console.warn(`[ai-fallback] Gemini model "${selectedModel}" switching, trying next candidate: ${redact(e?.message || e)}`);
            continue;
          }
          throw e;
        }
      }

      if (out && out.reply && out.reply.trim().length > 0) {
        lastWorkingModel.gemini = selectedModel;
        updateProviderHealth('gemini', true, { success: true, model: selectedModel });
        console.log(`[ai-fallback] Success via primary provider Gemini (${selectedModel}) in ${Date.now() - startedAt}ms`);
        const mergedCards = extractProductCards(
          out.reply,
          shop,
          [...preSearchedCards.values(), ...out.cards]
        );
        return {
          reply: out.reply,
          cards: mergedCards,
          orderDraft: out.orderDraft,
          toolCalls: [...initialToolCalls, ...out.toolCalls],
          provider: 'gemini',
          model: selectedModel
        };
      }
      throw new Error('Gemini returned an empty reply.');
    } catch (err: any) {
      if (generateOverride && !respectCooldownsWithOverride) throw err;

      const msg = redactSecrets(err?.message || err);
      const failure = classifyProviderFailure(err, 'gemini');
      if (useGeminiCooldown && failure.cooldownReason && failure.cooldownSeconds) {
        setCooldown('gemini', failure.cooldownReason, failure.cooldownSeconds);
      }
      updateProviderHealth('gemini', Boolean(geminiKey), {
        success: false,
        error: msg,
        cooldownReason: failure.cooldownReason
      });
      errorsEncountered.push({
        provider: 'gemini',
        kind: failure.kind,
        retryAfterSeconds: failure.cooldownSeconds,
        message: msg
      });
      const nextHint = grokRoutes.xaiKey ? 'Grok' : grokRoutes.groqKey ? 'Groq' : openrouterKey ? 'OpenRouter' : explabsKey ? 'Experiential Labs' : 'none';
      console.log(`[ai-fallback] Gemini (${failure.kind}, ${Date.now() - attemptStart}ms) -> switching to ${nextHint}. Reason: ${msg}`);
      return null;
    }
  };

  const tryBackupProvider = async (
    id: 'grok' | 'groq' | 'openrouter' | 'explabs',
    key: string,
    runner: typeof runGrokProvider,
    displayName: string,
    nextLabel: string
  ): Promise<ProviderResponse | null> => {
    const attemptStart = Date.now();
    try {
      const res = await runner(key, updatedMessages, shop, preSearchedCards, preSearchedDraft, initialToolCalls);
      if (res && res.reply && res.reply.trim().length > 0) {
        updateProviderHealth(id, true, { success: true, model: res.model });
        console.log(`[ai-fallback] Success via ${displayName} (${res.model}) in ${Date.now() - startedAt}ms`);
        return res;
      }
      throw new Error(`${displayName} returned an empty reply.`);
    } catch (err: any) {
      const msg = redactSecrets(err?.message || err);
      const failure = classifyProviderFailure(err, id);
      if (failure.cooldownReason && failure.cooldownSeconds) {
        setCooldown(id, failure.cooldownReason, failure.cooldownSeconds);
      }
      updateProviderHealth(id, true, {
        success: false,
        error: msg,
        cooldownReason: failure.cooldownReason
      });
      errorsEncountered.push({
        provider: id,
        kind: failure.kind,
        retryAfterSeconds: failure.cooldownSeconds,
        message: msg
      });
      console.log(`[ai-fallback] ${displayName} (${failure.kind}, ${Date.now() - attemptStart}ms) -> ${nextLabel}. Reason: ${msg}`);
      return null;
    }
  };

  // ── Provider 1: Gemini (Primary) ───────────────────────────────────────────
  if (geminiKey || generateOverride) {
    const rem = useGeminiCooldown ? getCooldownRemainingSec('gemini') : 0;
    if (rem > 0 && hasBackups) {
      const reason = providerCooldowns.gemini?.reason || 'quota';
      skippedDueToCooldown.push({ provider: 'gemini', reason, remainingSec: rem });
      console.log(`[ai-fallback] Skipping Gemini (${reason} cooldown ${rem}s remaining) -> switching straight to backup.`);
    } else {
      const res = await tryGemini();
      if (res) return res;
    }
  } else {
    updateProviderHealth('gemini', false, { success: false, error: 'GEMINI_API_KEY not configured' });
  }

  // ── Provider 2: Grok / xAI (1st Backup) ────────────────────────────────────
  if (grokRoutes.xaiKey) {
    const rem = getCooldownRemainingSec('grok');
    if (rem > 0) {
      const reason = providerCooldowns.grok?.reason || 'quota';
      skippedDueToCooldown.push({ provider: 'grok', reason, remainingSec: rem });
      console.log(`[ai-fallback] Skipping Grok (${reason} cooldown ${rem}s remaining) -> checking next backup.`);
    } else {
      const nextHint = grokRoutes.groqKey ? 'switching to Groq' : openrouterKey ? 'switching to OpenRouter' : explabsKey ? 'switching to Experiential Labs' : 'no more backups';
      const res = await tryBackupProvider('grok', grokRoutes.xaiKey, runGrokProvider, 'Grok', nextHint);
      if (res) return res;
    }
  } else {
    updateProviderHealth('grok', false, { success: false, error: 'GROK_API_KEY not configured' });
  }

  // ── Provider 2b: Groq (Optional / Legacy Backup if GROQ_API_KEY is set) ───
  if (grokRoutes.groqKey) {
    const rem = getCooldownRemainingSec('groq');
    if (rem > 0) {
      const reason = providerCooldowns.groq?.reason || 'quota';
      skippedDueToCooldown.push({ provider: 'groq', reason, remainingSec: rem });
      console.log(`[ai-fallback] Skipping Groq (${reason} cooldown ${rem}s remaining) -> checking OpenRouter.`);
    } else {
      const nextHint = openrouterKey ? 'switching to OpenRouter' : explabsKey ? 'switching to Experiential Labs' : 'no more backups';
      const res = await tryBackupProvider('groq', grokRoutes.groqKey, runGroqProvider, 'Groq', nextHint);
      if (res) return res;
    }
  } else {
    updateProviderHealth('groq', false, { success: false, error: 'GROQ_API_KEY not configured' });
  }

  // ── Provider 3: OpenRouter (2nd Backup) ────────────────────────────────────
  if (openrouterKey) {
    const rem = getCooldownRemainingSec('openrouter');
    if (rem > 0) {
      const reason = providerCooldowns.openrouter?.reason || 'quota';
      skippedDueToCooldown.push({ provider: 'openrouter', reason, remainingSec: rem });
      console.log(`[ai-fallback] Skipping OpenRouter (${reason} cooldown ${rem}s remaining).`);
    } else {
      const nextHint = explabsKey ? 'switching to Experiential Labs' : 'no more backups';
      const res = await tryBackupProvider('openrouter', openrouterKey, runOpenRouterProvider, 'OpenRouter', nextHint);
      if (res) return res;
    }
  } else {
    updateProviderHealth('openrouter', false, { success: false, error: 'OPENROUTER_API_KEY not configured' });
  }

  // ── Provider 4: Experiential Labs (Fallback Backup) ────────────────────────
  if (explabsKey) {
    const rem = getCooldownRemainingSec('explabs');
    if (rem > 0) {
      const reason = providerCooldowns.explabs?.reason || 'quota';
      skippedDueToCooldown.push({ provider: 'explabs', reason, remainingSec: rem });
      console.log(`[ai-fallback] Skipping Experiential Labs (${reason} cooldown ${rem}s remaining).`);
    } else {
      const res = await tryBackupProvider('explabs', explabsKey, runExpLabsProvider, 'Experiential Labs', 'no more backups');
      if (res) return res;
    }
  } else {
    updateProviderHealth('explabs', false, { success: false, error: 'EXPLABS_API_KEY not configured' });
  }

  // If ALL configured providers were skipped purely because of active cooldowns (zero live attempts made this turn),
  // probe the single provider whose cooldown expires soonest so recovery happens as soon as upstream resets.
  if (errorsEncountered.length === 0 && skippedDueToCooldown.length > 0) {
    const earliest = [...skippedDueToCooldown].sort((a, b) => a.remainingSec - b.remainingSec)[0];
    if (earliest.provider === 'gemini' && (geminiKey || generateOverride)) {
      const res = await tryGemini();
      if (res) return res;
    } else if (earliest.provider === 'grok' && grokRoutes.xaiKey) {
      const res = await tryBackupProvider('grok', grokRoutes.xaiKey, runGrokProvider, 'Grok', 'probe failed');
      if (res) return res;
    } else if (earliest.provider === 'groq' && grokRoutes.groqKey) {
      const res = await tryBackupProvider('groq', grokRoutes.groqKey, runGroqProvider, 'Groq', 'probe failed');
      if (res) return res;
    } else if (earliest.provider === 'openrouter' && openrouterKey) {
      const res = await tryBackupProvider('openrouter', openrouterKey, runOpenRouterProvider, 'OpenRouter', 'probe failed');
      if (res) return res;
    } else if (earliest.provider === 'explabs' && explabsKey) {
      const res = await tryBackupProvider('explabs', explabsKey, runExpLabsProvider, 'Experiential Labs', 'probe failed');
      if (res) return res;
    }
  }

  const summary = errorsEncountered.map((e) => `${e.provider}: ${e.message}`).join(' | ');
  console.log(`[ai-fallback] All configured AI providers exhausted (${Date.now() - startedAt}ms). ${summary}`);

  // Surface an accurate, customer-friendly error type rather than generic ai_error
  const quotaHit =
    errorsEncountered.some((e) => e.kind === 'quota') ||
    skippedDueToCooldown.some((s) => s.reason === 'quota');

  if (quotaHit) {
    const candidateWaits = [
      ...errorsEncountered.map((e) => e.retryAfterSeconds).filter((n): n is number => Boolean(n && n > 0)),
      ...skippedDueToCooldown.map((s) => s.remainingSec)
    ];
    const retryAfter = candidateWaits.length > 0 ? Math.min(...candidateWaits) : COOLDOWN_QUOTA_DEFAULT_SEC;
    throw new ChatError(
      'quota',
      'The AI assistant has reached its usage limit for now. Please try again in a little while or contact the shop directly.',
      retryAfter
    );
  }

  const allAuth =
    errorsEncountered.length > 0 &&
    errorsEncountered.every((e) => e.kind === 'auth');
  if (allAuth) {
    throw new ChatError(
      'not_configured',
      'The assistant is not configured on this server yet. Please verify the API key settings.'
    );
  }

  const allTimeout =
    errorsEncountered.length > 0 &&
    errorsEncountered.every((e) => e.kind === 'timeout');
  if (allTimeout) {
    throw new ChatError('timeout', 'The assistant took too long to answer. Please try again.');
  }

  throw new ChatError('busy', 'The assistant service is experiencing high traffic right now. Please try again in a moment.', 10);
}
