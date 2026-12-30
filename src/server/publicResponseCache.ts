import crypto from 'crypto';
import type express from 'express';

export interface CachedHttpPayload {
  body: string;
  etag: string;
  contentType: string;
}

export interface PublicCacheStats {
  version: string;
  entries: number;
  maxEntries: number;
  hits: number;
  misses: number;
  notModified: number;
}

/**
 * Bounded, version-invalidated in-memory HTTP response cache for public catalog,
 * product, category, and SEO endpoints.
 *
 * - Automatically clears on the very next read whenever `versionSig` changes
 *   (any product, stock, price, category, setting, or customer review update).
 * - Uses strict LRU eviction capped by `maxEntries` to prevent memory growth
 *   under arbitrary bot/crawler URL scans.
 * - Pre-computes SHA-256 ETags and supports HTTP 304 Not Modified responses.
 */
export class PublicResponseCache {
  private readonly maxEntries: number;
  private versionSig = '';
  private readonly entries = new Map<string, CachedHttpPayload>();
  private hits = 0;
  private misses = 0;
  private notModified = 0;

  constructor(maxEntries = 256) {
    this.maxEntries = Math.max(8, Math.min(2048, Math.floor(maxEntries)));
  }

  private syncVersion(versionSig: string): void {
    if (this.versionSig !== versionSig) {
      this.entries.clear();
      this.versionSig = versionSig;
    }
  }

  get(versionSig: string, key: string): CachedHttpPayload | undefined {
    this.syncVersion(versionSig);
    const hit = this.entries.get(key);
    if (!hit) {
      this.misses += 1;
      return undefined;
    }
    // Promote hot key to MRU position
    this.entries.delete(key);
    this.entries.set(key, hit);
    this.hits += 1;
    return hit;
  }

  set(versionSig: string, key: string, body: string, contentType: string): CachedHttpPayload {
    this.syncVersion(versionSig);
    const hash = crypto
      .createHash('sha256')
      .update(versionSig)
      .update('|')
      .update(body)
      .digest('hex')
      .slice(0, 16);
    const payload: CachedHttpPayload = {
      body,
      etag: `"pub-${hash}"`,
      contentType
    };

    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, payload);
    return payload;
  }

  recordNotModified(): void {
    this.notModified += 1;
  }

  clear(): void {
    this.entries.clear();
    this.versionSig = '';
  }

  stats(): PublicCacheStats {
    return {
      version: this.versionSig,
      entries: this.entries.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      notModified: this.notModified
    };
  }
}

export function matchesIfNoneMatch(
  headerValue: string | string[] | undefined,
  etag: string
): boolean {
  if (!headerValue || !etag) return false;
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  if (raw.length > 512) return false;
  const cleanTarget = etag.replace(/^W\//i, '').trim();
  const parts = raw.split(',');
  for (let i = 0; i < parts.length; i++) {
    const token = parts[i].trim();
    if (!token) continue;
    if (token === '*') return true;
    if (token.replace(/^W\//i, '').trim() === cleanTarget) return true;
  }
  return false;
}

/**
 * Builds a fast, deterministic signature of all public-facing storefront state
 * (catalog version, settings version, and customer review summary) so cached
 * public payloads invalidate immediately on any edit, stock change, or review change.
 */
export function computePublicStoreVersion(shared: any): string {
  const gv = Number(shared?.gv) || 0;
  const sv = Number(shared?.sv) || 0;
  const groupsLen = Array.isArray(shared?.groups) ? shared.groups.length : 0;
  const feedback = Array.isArray(shared?.feedback) ? shared.feedback : [];

  let fbHidden = 0;
  let fbRatingSum = 0;
  let fbLatestTs = 0;
  let fbCommentLenSum = 0;
  for (let i = 0; i < feedback.length; i++) {
    const r = feedback[i];
    if (!r) continue;
    if (r.hidden) fbHidden += 1;
    fbRatingSum += Number(r.rating) || 0;
    fbCommentLenSum += typeof r.comment === 'string' ? r.comment.length : 0;
    const ts = Date.parse(String(r.updatedAt || r.createdAt || '')) || 0;
    if (ts > fbLatestTs) fbLatestTs = ts;
  }

  return `g${gv}:s${sv}:n${groupsLen}:f${feedback.length}-${fbHidden}-${fbRatingSum}-${fbCommentLenSum}-${fbLatestTs}`;
}

export interface SendCachedPublicOptions {
  req: express.Request;
  res: express.Response;
  cache: PublicResponseCache;
  payload: CachedHttpPayload;
  isHit: boolean;
  browserMaxAgeSec: number;
  cdnMaxAgeSec: number;
  staleWhileRevalidateSec: number;
}

export function sendCachedPublicResponse(opts: SendCachedPublicOptions): express.Response {
  const {
    req,
    res,
    cache,
    payload,
    isHit,
    browserMaxAgeSec,
    cdnMaxAgeSec,
    staleWhileRevalidateSec
  } = opts;

  res.setHeader(
    'Cache-Control',
    `public, max-age=${browserMaxAgeSec}, s-maxage=${cdnMaxAgeSec}, stale-while-revalidate=${staleWhileRevalidateSec}`
  );
  res.setHeader(
    'CDN-Cache-Control',
    `public, max-age=${cdnMaxAgeSec}, stale-while-revalidate=${staleWhileRevalidateSec}`
  );
  res.setHeader(
    'Cloudflare-CDN-Cache-Control',
    `public, max-age=${cdnMaxAgeSec}, stale-while-revalidate=${staleWhileRevalidateSec}`
  );
  res.setHeader('ETag', payload.etag);
  res.setHeader('X-Cache', isHit ? 'HIT' : 'MISS');

  if (matchesIfNoneMatch(req.headers['if-none-match'], payload.etag)) {
    cache.recordNotModified();
    return res.status(304).end();
  }

  res.setHeader('Content-Type', payload.contentType);
  return res.status(200).send(payload.body);
}
