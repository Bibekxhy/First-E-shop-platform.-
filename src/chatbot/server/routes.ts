// POST /api/chat  - Multi-provider AI shopping assistant endpoint.
// Secrets (GEMINI_API_KEY, GROK_API_KEY / XAI_API_KEY / GROQ_API_KEY, OPENROUTER_API_KEY)
// are read here on the server and are NEVER exposed to client JavaScript or network responses.

import type { Express, Request, Response } from 'express';
import type { ChatErrorResponse, ChatLimitStatus, ChatResponse } from '../types.ts';
import { validateMessages, ChatError, classifyError, diagnose } from './chat.ts';
import type { GenerateFn } from './chat.ts';
import { ChatLimiter, limitsFromEnv } from './rateLimit.ts';
import type { ShopData } from './tools.ts';
import { runMultiProviderChat, getProviderHealthSummary } from './providers.ts';
import { ReplyCache, envReplyCacheEnabled } from './replyCache.ts';
import { fixedAnswer } from './faqAnswers.ts';

export interface ChatbotDeps {
  /** Returns the live catalog and settings that server.ts already keeps in memory. */
  getShop: () => ShopData;
  /** Tests can replace Gemini with a fake. */
  generateOverride?: GenerateFn;
  limiter?: ChatLimiter;
  /** Optional server-managed JSON path for persisting daily per-customer usage across restarts. */
  usageFile?: string;
  /** Resolves the authenticated customer/staff key strictly from the server session (never from client input). */
  getActorKey?: (req: Request) => string;
  /** Saved replies for repeated general questions (see replyCache.ts). Omit for an in-memory one; pass `false` to turn it off. */
  replyCache?: ReplyCache | false;
  /** Optional authorization gate for live ?probe=1 LLM calls in production. */
  canProbe?: (req: Request) => boolean;
}

const HTTP_STATUS: Record<ChatErrorResponse['code'], number> = {
  not_configured: 200,
  rate_limited: 429,
  busy: 200,
  quota: 429,
  timeout: 200,
  bad_request: 400,
  ai_error: 200
};

export function registerChatbotRoutes(app: Express, deps: ChatbotDeps): void {
  const limiter = deps.limiter ?? new ChatLimiter(limitsFromEnv(), Date.now, deps.usageFile ? { file: deps.usageFile } : undefined);
  let fixedUsed = 0; // plain shop questions answered from the shop settings (no AI)
  const replyCache: ReplyCache | null = deps.replyCache === false ? null : (deps.replyCache ?? new ReplyCache({ enabled: envReplyCacheEnabled() }));

  const actorKeyFor = (req: Request): string => {
    if (typeof deps.getActorKey === 'function') {
      const k = deps.getActorKey(req);
      if (k) return k;
    }
    return `ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`;
  };

  const fail = (res: Response, e: ChatError, extra?: { limitReached?: boolean; resetAt?: number }) => {
    const body: ChatErrorResponse = {
      ok: false,
      code: e.code,
      error: e.message,
      ...(e.retryAfterSeconds ? { retryAfterSeconds: e.retryAfterSeconds } : {}),
      ...(extra?.limitReached ? { limitReached: true } : {}),
      ...(extra?.resetAt ? { resetAt: extra.resetAt } : {})
    };
    if (e.retryAfterSeconds) res.set('Retry-After', String(e.retryAfterSeconds));
    res.status(HTTP_STATUS[e.code] || 200).set('Cache-Control', 'no-store').json(body);
  };

  // Log active configured providers at startup (never revealing secrets)
  const env = process.env;
  const configuredProviders: string[] = [];
  if ((env.GEMINI_API_KEY || '').trim()) configuredProviders.push('Gemini (Primary)');
  if ((env.GROK_API_KEY || env.XAI_API_KEY || '').trim()) configuredProviders.push('Grok (1st Backup)');
  if ((env.GROQ_API_KEY || '').trim()) configuredProviders.push('Groq (Backup)');
  if ((env.OPENROUTER_API_KEY || '').trim()) configuredProviders.push('OpenRouter (2nd Backup)');
  if ((env.EXPLABS_API_KEY || '').trim()) configuredProviders.push('Experiential Labs (Fallback)');

  if (configuredProviders.length > 0) {
    console.log(`[chatbot] Multi-provider fast AI Fallback enabled. Active providers: ${configuredProviders.join(', ')}`);
  } else {
    console.warn('[chatbot] No AI provider API keys found in server environment variables.');
  }

  // Per-customer chatbot limit status (protected by requireSignedIn middleware on /api/chat)
  app.get('/api/chat/limit', (req: Request, res: Response) => {
    const st = limiter.status(actorKeyFor(req));
    const body: ChatLimitStatus = {
      ok: true,
      limited: st.limited,
      ...(st.reason ? { reason: st.reason === 'ip' ? 'customer' : st.reason } : {}),
      ...(st.window ? { window: st.window } : {}),
      usedToday: st.usedToday,
      dailyLimit: st.dailyLimit,
      remainingToday: st.remainingToday,
      ...(st.retryAfterSeconds ? { retryAfterSeconds: st.retryAfterSeconds } : {}),
      resetAt: st.resetAt
    };
    res.set('Cache-Control', 'no-store').json(body);
  });

  // Provider health & status monitoring endpoint
  app.get('/api/chat/health', async (req: Request, res: Response) => {
    const health = getProviderHealthSummary();
    let probe: any = undefined;
    if (req.query?.probe === '1') {
      if (typeof deps.canProbe === 'function' && !deps.canProbe(req)) {
        res.status(403).set('Cache-Control', 'no-store').json({
          ok: false,
          error: 'Owner or staff authentication required for live AI probe.'
        });
        return;
      }
      const actorKey = actorKeyFor(req);
      const slot = limiter.acquire(actorKey);
      if (!slot.ok) {
        res.status(429).set('Cache-Control', 'no-store').set('Retry-After', String(slot.retryAfterSeconds)).json({
          ok: false,
          code: 'rate_limited',
          error: 'Too many probe requests. Please wait before probing again.',
          retryAfterSeconds: slot.retryAfterSeconds
        });
        return;
      }
      try {
        const out = await runMultiProviderChat({
          messages: [{ role: 'user', text: 'hi' }],
          shop: deps.getShop(),
          generateOverride: deps.generateOverride
        });
        probe = { ok: true, provider: out.provider, model: out.model };
      } catch (err: any) {
        const kind = diagnose(err);
        const status = Number(err?.status ?? err?.code ?? err?.error?.code) || (err instanceof ChatError && err.code === 'bad_request' ? 400 : 500);
        console.warn(`[chatbot] probe failed kind=${kind} status=${status}`);
        probe = { ok: false, kind, status };
      } finally {
        limiter.release();
      }
    }
    const isStaff = typeof deps.canProbe === 'function' ? Boolean(deps.canProbe(req)) : true;
    if (!isStaff) {
      res.set('Cache-Control', 'no-store').json({ ok: true, chatRoute: true });
      return;
    }
    res.set('Cache-Control', 'no-store').json({
      ok: true,
      chatRoute: true,
      geminiKeyConfigured: health.gemini.keyConfigured,
      grokKeyConfigured: health.grok.keyConfigured || health.groq.keyConfigured,
      openrouterKeyConfigured: health.openrouter.keyConfigured,
      explabsKeyConfigured: health.explabs.keyConfigured,
      primaryProvider: 'gemini',
      backupProviders: ['grok', 'openrouter', 'explabs'],
      providers: health,
      ...(replyCache ? { replyCache: replyCache.stats() } : {}),
      fixedAnswersUsed: fixedUsed,
      ...(probe ? { probe } : {})
    });
  });

  // Main Chat endpoint
  app.post('/api/chat', async (req: Request, res: Response) => {
    const actorKey = actorKeyFor(req);
    const started = Date.now();

    // If this customer has already exhausted their own daily limit, block immediately (even for FAQ/cache).
    // If only the shop-wide AI daily cap is reached, still allow zero-cost FAQ/cached answers below.
    const preStatus = limiter.status(actorKey);
    if (preStatus.limited && preStatus.reason === 'ip' && preStatus.window === 'day') {
      fail(
        res,
        new ChatError('rate_limited', 'You hit your limit.', preStatus.retryAfterSeconds),
        { limitReached: true, resetAt: preStatus.resetAt }
      );
      return;
    }

    // A saved reply for a repeated general question is given at once: no AI call, so it does not use the AI limits or quota
    let early: ReturnType<typeof validateMessages> | null = null;
    try { early = validateMessages(req.body?.messages); } catch { early = null; /* the normal path below reports the problem */ }
    // Plain shop questions (COD, delivery charge, returns, location, contact, how to order, discounts) are answered from the shop settings at once
    if (early && envReplyCacheEnabled()) {
      let fixed = null;
      try { fixed = fixedAnswer(early, deps.getShop()); } catch { fixed = null; }
      if (fixed) {
        fixedUsed++;
        const st = limiter.status(actorKey);
        const body: ChatResponse = {
          ok: true,
          reply: fixed.reply,
          cards: [],
          orderDraft: null,
          fixed: true,
          usage: {
            usedToday: st.usedToday,
            dailyLimit: st.dailyLimit,
            remainingToday: st.remainingToday,
            resetAt: st.resetAt
          }
        };
        res.set('Cache-Control', 'no-store').json(body);
        console.log(`[chatbot] fixed answer topic=${fixed.intent} ms=${Date.now() - started} (no AI call)`);
        return;
      }
    }
    if (early && replyCache) {
      let saved = null;
      try { saved = replyCache.lookup(early, deps.getShop()); } catch { saved = null; }
      if (saved) {
        const st = limiter.status(actorKey);
        const body: ChatResponse = {
          ok: true,
          reply: saved.reply,
          cards: saved.cards,
          orderDraft: null,
          fromCache: true,
          usage: {
            usedToday: st.usedToday,
            dailyLimit: st.dailyLimit,
            remainingToday: st.remainingToday,
            resetAt: st.resetAt
          }
        };
        res.set('Cache-Control', 'no-store').json(body);
        console.log(`[chatbot] saved reply used kind=${saved.kind} hits=${saved.hits} ms=${Date.now() - started} (no AI call)`);
        return;
      }
    }

    const gate = limiter.acquire(actorKey);
    if (!gate.ok) {
      const isBusy = gate.reason === 'busy';
      const msg = isBusy
        ? 'Too many shoppers are chatting right now. Please try again in a few seconds.'
        : 'You hit your limit.';
      fail(
        res,
        new ChatError(isBusy ? 'busy' : 'rate_limited', msg, gate.retryAfterSeconds),
        isBusy ? undefined : { limitReached: true, resetAt: gate.resetAt }
      );
      return;
    }
    try {
      const messages = validateMessages(req.body?.messages);

      const out = await runMultiProviderChat({
        messages,
        shop: deps.getShop(),
        generateOverride: deps.generateOverride
      });

      try { replyCache?.store(messages, deps.getShop(), out); } catch { /* saving is only a shortcut */ }
      const st = limiter.status(actorKey);
      const body: ChatResponse = {
        ok: true,
        reply: out.reply,
        cards: out.cards,
        orderDraft: out.orderDraft,
        usage: {
          usedToday: st.usedToday,
          dailyLimit: st.dailyLimit,
          remainingToday: st.remainingToday,
          resetAt: st.resetAt
        }
      };
      res.set('Cache-Control', 'no-store').json(body);
      console.log(`[chatbot] ok provider=${out.provider} model=${out.model} tools=${out.toolCalls.join(',') || '-'} ms=${Date.now() - started}`);
    } catch (e: any) {
      fail(res, classifyError(e));
    } finally {
      limiter.release();
    }
  });
}
