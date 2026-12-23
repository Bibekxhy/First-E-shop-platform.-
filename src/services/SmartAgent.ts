import { reportClientError } from '../ops/clientErrors';
import {
  isChunkOrReactMismatchError,
  isReactInstanceMismatchError,
  resetFailedLazyChunks
} from '../utils/lazyRetry';
import {
  isPreviewProxyHost,
  isRateLimited,
  noteRateLimit,
  rateLimitRemainingMs,
  wasRecentlyRateLimited
} from '../utils/rateLimitBackoff';

const STORAGE_KEY = 'np_smart_agent_patterns_v1';
const PATTERN_WINDOW_MS = 5 * 60 * 1000;
const MAX_SILENT_RETRIES_PER_WINDOW = 1;
const MAX_RELOADS_PER_PATTERN = 2;
const RECURRING_OCCURRENCE_THRESHOLD = 3;
const RELOAD_COOLDOWN_MS = 3_000;
const SILENT_RETRY_DELAY_MS = 350;

export interface ChunkPatternRecord {
  signature: string;
  sampleMessage: string;
  boundaryKey: string;
  firstSeenAt: number;
  lastSeenAt: number;
  lastReloadAt: number;
  totalOccurrences: number;
  silentRetries: number;
  reloadCount: number;
  loopPaused: boolean;
}

export interface BoundaryErrorContext {
  error: Error;
  componentStack?: string;
  boundaryKey: string;
  resetBoundary?: () => void;
}

export interface SmartAgentRecoveryEvent {
  type: 'silent-reset' | 'stale-reload' | 'loop-paused' | 'boundary-error' | 'global-chunk-error';
  signature: string;
  boundaryKey: string;
  message: string;
  occurrences: number;
  silentRetries: number;
  reloadCount: number;
  timestamp: string;
}

export interface SmartAgentSnapshot {
  running: boolean;
  activeBoundariesWithError: string[];
  patterns: Record<string, ChunkPatternRecord>;
  recentEvents: SmartAgentRecoveryEvent[];
}

const isRecordExpired = (rec: ChunkPatternRecord, now: number): boolean =>
  now - rec.lastSeenAt > PATTERN_WINDOW_MS;

const readPatternStore = (): Record<string, ChunkPatternRecord> => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const clean: Record<string, ChunkPatternRecord> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, ChunkPatternRecord>)) {
      if (v && typeof v === 'object' && typeof v.lastSeenAt === 'number' && !isRecordExpired(v, now)) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
};

const writePatternStore = (store: Record<string, ChunkPatternRecord>): void => {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
};

const normalizeSignature = (message: string, boundaryKey: string): string => {
  const cleaned = String(message || 'unknown')
    .replace(/\?[^)\s"']+/g, '')
    .replace(/:\d+:\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return `${boundaryKey}::${cleaned || 'chunk-error'}`;
};

const extractLoadedEntryScriptPaths = (): string[] => {
  if (typeof document === 'undefined') return [];
  const paths: string[] = [];
  document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]').forEach((s) => {
    const src = s.getAttribute('src');
    if (src) paths.push(src.split('?')[0]);
  });
  document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"][href]').forEach((l) => {
    const href = l.getAttribute('href');
    if (href) paths.push(href.split('?')[0]);
  });
  return paths;
};

const parseAssetPathsFromHtml = (html: string): string[] => {
  const found: string[] = [];
  const attrRegex = /(?:src|href)=["']([^"']*\/assets\/[^"']+\.(?:js|mjs|css)[^"']*)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(html)) !== null) {
    found.push(match[1].split('?')[0]);
  }
  return found;
};

export const isChunkLoadFailure = (err: unknown): boolean => {
  if (isChunkOrReactMismatchError(err)) return true;
  const msg = String((err as { message?: unknown })?.message || err || '');
  return /ChunkLoadError|dynamically imported module|module script|Unable to preload CSS|Failed to fetch.*assets\//i.test(
    msg
  );
};

class SmartAgentService {
  private running = false;
  private cleanupListeners: (() => void) | null = null;
  private activeBoundaries = new Set<string>();
  private recentEvents: SmartAgentRecoveryEvent[] = [];
  private inFlightRecoveries = new Set<string>();
  private backgroundPreloadDepth = 0;

  setBackgroundPreloading(active: boolean): void {
    this.backgroundPreloadDepth = Math.max(0, this.backgroundPreloadDepth + (active ? 1 : -1));
  }

  start(): () => void {
    if (typeof window === 'undefined') return () => {};
    if (this.running && this.cleanupListeners) {
      return this.cleanupListeners;
    }

    this.running = true;
    // Purge expired pattern records on startup
    writePatternStore(readPatternStore());

    const onWindowError = (event: ErrorEvent) => {
      const target = event.target;
      if (target instanceof HTMLScriptElement || target instanceof HTMLLinkElement) {
        const assetUrl =
          target instanceof HTMLScriptElement ? target.src : target.href;
        if (assetUrl && /\/assets\/|\.js($|\?)|\.css($|\?)/i.test(assetUrl)) {
          const synthetic = new Error(`Loading chunk failed: ${assetUrl}`);
          void this.handleFailure({
            error: synthetic,
            boundaryKey: 'global_resource',
            source: 'global-chunk-error'
          });
        }
        return;
      }

      const errObj = event.error instanceof Error ? event.error : new Error(event.message || 'Script error');
      if (isChunkLoadFailure(errObj)) {
        void this.handleFailure({
          error: errObj,
          boundaryKey: 'global_window',
          source: 'global-chunk-error'
        });
      }
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const errObj =
        reason instanceof Error
          ? reason
          : new Error(typeof reason === 'string' ? reason : String(reason || 'Unhandled chunk rejection'));
      if (isChunkLoadFailure(errObj)) {
        void this.handleFailure({
          error: errObj,
          boundaryKey: 'global_promise',
          source: 'global-chunk-error'
        });
      }
    };

    const onVitePreloadError = (event: Event) => {
      // Skip automatic reload handling for optional silent idle preloads so a background
      // hiccup never disrupts or reloads a tab the customer is actively browsing.
      if (this.backgroundPreloadDepth > 0) return;
      // Do NOT call event.preventDefault() here: in Vite's __vitePreload helper,
      // calling preventDefault() suppresses the thrown error and causes import() to
      // resolve to `undefined`, which breaks lazyRetry's retry loop with a false
      // "missing export" error. Letting it throw allows lazyRetry to retry 3 times first.
      const preloadEvt = event as Event & { payload?: unknown; detail?: unknown };
      const payload = preloadEvt.payload ?? preloadEvt.detail;
      const errObj =
        payload instanceof Error
          ? payload
          : new Error(typeof payload === 'string' ? payload : 'Failed to fetch dynamically imported module');
      void this.handleFailure({
        error: errObj,
        boundaryKey: 'global_preload',
        source: 'global-chunk-error'
      });
    };

    window.addEventListener('error', onWindowError, true);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    window.addEventListener('vite:preloadError', onVitePreloadError);

    this.exposeDiagnostics();

    const stop = () => {
      window.removeEventListener('error', onWindowError, true);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
      window.removeEventListener('vite:preloadError', onVitePreloadError);
      this.running = false;
      this.cleanupListeners = null;
      this.exposeDiagnostics();
    };

    this.cleanupListeners = stop;
    return stop;
  }

  stop(): void {
    this.cleanupListeners?.();
  }

  clearBoundaryState(boundaryKey: string): void {
    this.activeBoundaries.delete(boundaryKey);
    this.exposeDiagnostics();
  }

  resetPatternForManualReload(boundaryKey?: string): void {
    const store = readPatternStore();
    if (!boundaryKey) {
      writePatternStore({});
      this.activeBoundaries.clear();
      this.exposeDiagnostics();
      return;
    }
    const next: Record<string, ChunkPatternRecord> = {};
    for (const [key, rec] of Object.entries(store)) {
      if (rec.boundaryKey !== boundaryKey) {
        next[key] = rec;
      }
    }
    writePatternStore(next);
    this.activeBoundaries.delete(boundaryKey);
    this.exposeDiagnostics();
  }

  reportBoundaryError(ctx: BoundaryErrorContext): void {
    this.activeBoundaries.add(ctx.boundaryKey);
    void this.handleFailure({
      error: ctx.error,
      componentStack: ctx.componentStack,
      boundaryKey: ctx.boundaryKey,
      resetBoundary: ctx.resetBoundary,
      source: 'boundary-error'
    });
  }

  getSnapshot(): SmartAgentSnapshot {
    return {
      running: this.running,
      activeBoundariesWithError: Array.from(this.activeBoundaries),
      patterns: readPatternStore(),
      recentEvents: [...this.recentEvents]
    };
  }

  private recordEvent(
    event: Omit<SmartAgentRecoveryEvent, 'timestamp'>,
    stack?: string,
    reportToServer = true
  ): void {
    const entry: SmartAgentRecoveryEvent = {
      ...event,
      timestamp: new Date().toISOString()
    };
    this.recentEvents = [entry, ...this.recentEvents].slice(0, 25);

    const logText = `[SmartAgent:${entry.type}] (${entry.boundaryKey}) occurrences=${entry.occurrences} silentRetries=${entry.silentRetries} reloads=${entry.reloadCount} — ${entry.message}`;
    if (entry.type === 'loop-paused' || entry.type === 'boundary-error') {
      console.warn(logText);
    } else {
      console.info(logText);
    }

    if (reportToServer) {
      reportClientError(logText, stack);
    }
    this.exposeDiagnostics();
  }

  private async probeBundleFreshness(error?: unknown): Promise<'transient' | 'stale' | 'offline' | 'rate-limited'> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'offline';
    }
    if (isRateLimited()) {
      return 'rate-limited';
    }
    // A split React module instance (?v=hashA vs ?v=hashB) in memory can never recover without a full page reload
    if (error && isReactInstanceMismatchError(error)) {
      return 'stale';
    }
    try {
      const response = await fetch(window.location.href, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'text/html' }
      });
      if (response.status === 429) {
        noteRateLimit(response);
        return 'rate-limited';
      }
      if (response.status >= 500) return 'transient';
      if (!response.ok) return 'stale';
      const html = await response.text();
      if (/^rate exceeded\.?$/i.test(html.trim())) {
        noteRateLimit(new Response(null, { status: 429 }));
        return 'rate-limited';
      }
      const loadedPaths = extractLoadedEntryScriptPaths();
      const serverPaths = parseAssetPathsFromHtml(html);

      if (loadedPaths.length > 0 && serverPaths.length > 0) {
        const serverSet = new Set(serverPaths);
        const allStillPresent = loadedPaths.every((p) => serverSet.has(p));
        return allStillPresent ? 'transient' : 'stale';
      }

      // Vite dev mode: compare loaded .vite/deps/?v=<hash> against fresh /src/main.tsx
      if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
        const depVersionRe = /\/node_modules\/\.vite\/deps\/[^"'\s?]+\?v=([a-f0-9]+)/gi;
        const loadedVersions = new Set<string>();
        for (const entry of performance.getEntriesByType('resource')) {
          const match = /\/node_modules\/\.vite\/deps\/[^?]+\?v=([a-f0-9]+)/i.exec(entry.name || '');
          if (match?.[1]) loadedVersions.add(match[1]);
        }
        if (loadedVersions.size > 1) {
          return 'stale';
        }
        if (loadedVersions.size === 1) {
          const loadedVersion = Array.from(loadedVersions)[0];
          const mainRes = await fetch('/src/main.tsx', { cache: 'no-store' });
          if (mainRes.status === 429) {
            noteRateLimit(mainRes);
            return 'rate-limited';
          }
          if (mainRes.ok) {
            const mainCode = await mainRes.text();
            let m: RegExpExecArray | null;
            while ((m = depVersionRe.exec(mainCode)) !== null) {
              if (m[1] && m[1] !== loadedVersion) {
                return 'stale';
              }
            }
          }
        }
      }

      return 'transient';
    } catch {
      return typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'offline'
        : 'transient';
    }
  }

  private async handleFailure(params: {
    error: Error;
    componentStack?: string;
    boundaryKey: string;
    resetBoundary?: () => void;
    source: 'boundary-error' | 'global-chunk-error';
  }): Promise<void> {
    const { error, componentStack, boundaryKey, resetBoundary, source } = params;
    const message = String(error?.message || error || 'Unknown error');
    const stack = [error?.stack, componentStack].filter(Boolean).join('\n');

    if (!isChunkLoadFailure(error)) {
      this.recordEvent(
        {
          type: 'boundary-error',
          signature: normalizeSignature(message, boundaryKey),
          boundaryKey,
          message: message.slice(0, 200),
          occurrences: 1,
          silentRetries: 0,
          reloadCount: 0
        },
        stack,
        true
      );
      return;
    }

    const signature = normalizeSignature(message, boundaryKey);
    if (this.inFlightRecoveries.has(signature)) return;
    this.inFlightRecoveries.add(signature);

    try {
      const now = Date.now();
      const store = readPatternStore();
      const existing = store[signature];
      const rec: ChunkPatternRecord = existing
        ? {
            ...existing,
            lastSeenAt: now,
            totalOccurrences: existing.totalOccurrences + 1
          }
        : {
            signature,
            sampleMessage: message.slice(0, 180),
            boundaryKey,
            firstSeenAt: now,
            lastSeenAt: now,
            lastReloadAt: 0,
            totalOccurrences: 1,
            silentRetries: 0,
            reloadCount: 0,
            loopPaused: false
          };

      const isRecurringPattern =
        rec.loopPaused ||
        rec.reloadCount >= MAX_RELOADS_PER_PATTERN ||
        (rec.totalOccurrences >= RECURRING_OCCURRENCE_THRESHOLD &&
          rec.silentRetries >= MAX_SILENT_RETRIES_PER_WINDOW &&
          rec.reloadCount >= MAX_RELOADS_PER_PATTERN);

      if (isRecurringPattern) {
        const wasAlreadyPaused = rec.loopPaused;
        rec.loopPaused = true;
        store[signature] = rec;
        writePatternStore(store);

        this.recordEvent(
          {
            type: 'loop-paused',
            signature,
            boundaryKey,
            message: `Recurring chunk failure detected; auto-reload paused after ${rec.reloadCount} attempts (${rec.sampleMessage})`,
            occurrences: rec.totalOccurrences,
            silentRetries: rec.silentRetries,
            reloadCount: rec.reloadCount
          },
          stack,
          !wasAlreadyPaused || rec.totalOccurrences === RECURRING_OCCURRENCE_THRESHOLD
        );
        return;
      }

      // Stage 1: Probe bundle freshness and try silent background boundary reset before reloading
      const freshness = await this.probeBundleFreshness(error);
      if (freshness === 'rate-limited') {
        // Never call window.location.reload() while upstream proxy is returning 429 ("Rate exceeded."),
        // because reloading the top-level document replaces the entire app with a blank "Rate exceeded." screen.
        store[signature] = rec;
        writePatternStore(store);
        this.recordEvent(
          {
            type: source,
            signature,
            boundaryKey,
            message: `Upstream proxy rate-limited (429); pausing auto-reload until cooldown finishes (${rec.sampleMessage})`,
            occurrences: rec.totalOccurrences,
            silentRetries: rec.silentRetries,
            reloadCount: rec.reloadCount
          },
          stack,
          false
        );
        if (resetBoundary && rec.silentRetries < MAX_SILENT_RETRIES_PER_WINDOW) {
          rec.silentRetries += 1;
          store[signature] = rec;
          writePatternStore(store);
          const waitMs = Math.max(6_000, Math.min(30_000, rateLimitRemainingMs() + 500));
          window.setTimeout(() => {
            resetFailedLazyChunks();
            this.activeBoundaries.delete(boundaryKey);
            resetBoundary();
          }, waitMs);
        }
        return;
      }
      if (
        freshness === 'transient' &&
        !isReactInstanceMismatchError(error) &&
        resetBoundary &&
        rec.silentRetries < MAX_SILENT_RETRIES_PER_WINDOW
      ) {
        rec.silentRetries += 1;
        store[signature] = rec;
        writePatternStore(store);

        this.recordEvent(
          {
            type: 'silent-reset',
            signature,
            boundaryKey,
            message: `Transient chunk failure; performing silent background retry (${rec.sampleMessage})`,
            occurrences: rec.totalOccurrences,
            silentRetries: rec.silentRetries,
            reloadCount: rec.reloadCount
          },
          stack,
          true
        );

        await new Promise((resolve) => window.setTimeout(resolve, SILENT_RETRY_DELAY_MS));
        resetFailedLazyChunks();
        this.activeBoundaries.delete(boundaryKey);
        resetBoundary();
        return;
      }

      // Stage 2: Escalate to controlled reload (capped at MAX_RELOADS_PER_PATTERN = 2)
      if (rec.reloadCount >= MAX_RELOADS_PER_PATTERN) {
        rec.loopPaused = true;
        store[signature] = rec;
        writePatternStore(store);

        this.recordEvent(
          {
            type: 'loop-paused',
            signature,
            boundaryKey,
            message: `Chunk failure persisted across ${rec.reloadCount} reloads; auto-reload paused (${rec.sampleMessage})`,
            occurrences: rec.totalOccurrences,
            silentRetries: rec.silentRetries,
            reloadCount: rec.reloadCount
          },
          stack,
          true
        );
        return;
      }

      if (now - rec.lastReloadAt < RELOAD_COOLDOWN_MS) {
        store[signature] = rec;
        writePatternStore(store);
        this.recordEvent(
          {
            type: source,
            signature,
            boundaryKey,
            message: `Cooldown active for chunk reload (${rec.sampleMessage})`,
            occurrences: rec.totalOccurrences,
            silentRetries: rec.silentRetries,
            reloadCount: rec.reloadCount
          },
          stack,
          false
        );
        return;
      }

      if (freshness === 'offline') {
        store[signature] = rec;
        writePatternStore(store);
        this.recordEvent(
          {
            type: source,
            signature,
            boundaryKey,
            message: `Device offline during chunk load; waiting for reconnect (${rec.sampleMessage})`,
            occurrences: rec.totalOccurrences,
            silentRetries: rec.silentRetries,
            reloadCount: rec.reloadCount
          },
          stack,
          false
        );
        if (resetBoundary && rec.silentRetries < MAX_SILENT_RETRIES_PER_WINDOW) {
          const onOnline = () => {
            window.removeEventListener('online', onOnline);
            resetFailedLazyChunks();
            this.activeBoundaries.delete(boundaryKey);
            resetBoundary();
          };
          window.addEventListener('online', onOnline, { once: true });
        }
        return;
      }

      if (isRateLimited() || (isPreviewProxyHost() && wasRecentlyRateLimited(60_000))) {
        store[signature] = rec;
        writePatternStore(store);
        return;
      }

      rec.reloadCount += 1;
      rec.lastReloadAt = now;
      store[signature] = rec;
      writePatternStore(store);

      this.recordEvent(
        {
          type: 'stale-reload',
          signature,
          boundaryKey,
          message: `Stale or persistent chunk load error (${freshness}); reloading page (${rec.reloadCount}/${MAX_RELOADS_PER_PATTERN}) — ${rec.sampleMessage}`,
          occurrences: rec.totalOccurrences,
          silentRetries: rec.silentRetries,
          reloadCount: rec.reloadCount
        },
        stack,
        true
      );

      window.location.reload();
    } finally {
      this.inFlightRecoveries.delete(signature);
    }
  }

  private exposeDiagnostics(): void {
    if (typeof window === 'undefined') return;
    try {
      (window as unknown as Record<string, unknown>).__npSmartAgent = this.getSnapshot();
    } catch {
      // ignore non-writable window edge cases
    }
  }
}

export const smartAgent = new SmartAgentService();
