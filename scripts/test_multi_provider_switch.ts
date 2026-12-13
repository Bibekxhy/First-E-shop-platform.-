// Offline verification for fast Gemini -> Grok -> OpenRouter failover, cooldown skipping, and key redaction.
// Run: npx tsx scripts/test_multi_provider_switch.ts

import assert from 'assert';
import {
  runMultiProviderChat,
  resetProviderState,
  getProviderHealthSummary,
  redactSecrets
} from '../src/chatbot/server/providers.ts';
import { ChatError, redact } from '../src/chatbot/server/chat.ts';
import type { ShopData } from '../src/chatbot/server/tools.ts';

let passed = 0;
const ok = (name: string) => {
  passed++;
  console.log(`[PASS] ${name}`);
};

const shop: ShopData = {
  settings: { shopName: 'TrendWear Nepal', location: 'Kathmandu', whatsapp: '+977-9800000099' },
  groups: [
    {
      id: 'g1',
      name: 'Baggy Pants',
      category: 'pants',
      gender: 'men',
      defaultPrice: 2000,
      items: [
        {
          id: 'p1',
          groupId: 'g1',
          name: 'Vintage Washed Baggy Pant',
          price: 2000,
          category: 'pants',
          gender: 'men',
          availableSizes: ['30', '32', '34'],
          imageUrl: '/api/img/p1.jpg'
        }
      ]
    }
  ]
};

const origEnv = {
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GROK_API_KEY: process.env.GROK_API_KEY,
  XAI_API_KEY: process.env.XAI_API_KEY,
  GROQ_API_KEY: process.env.GROQ_API_KEY,
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY
};
const origFetch = globalThis.fetch;

const GEMINI_SECRET = 'AIzaSy-TEST-GEMINI-SECRET-1234567890';
const GROK_SECRET = 'xai-TEST-GROK-SECRET-1234567890abcdef';
const GROQ_SECRET = 'gsk_TESTGROQSECRET1234567890abcdef';
const OR_SECRET = 'sk-or-v1-TEST-OPENROUTER-SECRET-1234567890';

const quiet = async <T>(fn: () => Promise<T>): Promise<{ result: T; logs: string[] }> => {
  const logs: string[] = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origErr = console.error;
  console.log = (...a: any[]) => logs.push(a.join(' '));
  console.warn = (...a: any[]) => logs.push(a.join(' '));
  console.error = (...a: any[]) => logs.push(a.join(' '));
  try {
    const result = await fn();
    return { result, logs };
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origErr;
  }
};

try {
  // 1. Secret redaction across all providers
  {
    const env = {
      GEMINI_API_KEY: GEMINI_SECRET,
      GROK_API_KEY: GROK_SECRET,
      GROQ_API_KEY: GROQ_SECRET,
      OPENROUTER_API_KEY: OR_SECRET
    } as any;
    const raw = `fail gem=${GEMINI_SECRET} grok=${GROK_SECRET} groq=${GROQ_SECRET} or=${OR_SECRET} Bearer ${GROK_SECRET}`;
    const r1 = redactSecrets(raw, env);
    const r2 = redact(raw, env);
    for (const secret of [GEMINI_SECRET, GROK_SECRET, GROQ_SECRET, OR_SECRET]) {
      assert.ok(!r1.includes(secret), `redactSecrets leaked ${secret}`);
      assert.ok(!r2.includes(secret), `redact leaked ${secret}`);
    }
    ok('redacts Gemini, Grok (xAI), Groq, OpenRouter, and Bearer keys');
  }

  // 2. Gemini 429 quota -> immediate single-attempt switch to Grok -> cooldown skips Gemini on next turn
  {
    resetProviderState();
    process.env.GEMINI_API_KEY = GEMINI_SECRET;
    process.env.GROK_API_KEY = GROK_SECRET;
    delete process.env.GROQ_API_KEY;
    process.env.OPENROUTER_API_KEY = OR_SECRET;

    let geminiCalls = 0;
    const fetchCalls: Array<{ url: string; model?: string; hasTools?: boolean }> = [];

    globalThis.fetch = (async (url: any, init: any) => {
      const body = JSON.parse(String(init?.body || '{}'));
      fetchCalls.push({ url: String(url), model: body.model, hasTools: Boolean(body.tools) });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'We have Vintage Washed Baggy Pant for Rs. 2000.' } }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    const quotaGemini = async () => {
      geminiCalls++;
      throw Object.assign(new Error(`429 RESOURCE_EXHAUSTED retry in 45s key=${GEMINI_SECRET}`), { status: 429 });
    };

    const { result: res1, logs: logs1 } = await quiet(() =>
      runMultiProviderChat({
        messages: [{ role: 'user', text: 'Show me baggy pants' }],
        shop,
        generateOverride: quotaGemini,
        respectCooldownsWithOverride: true
      })
    );

    assert.strictEqual(geminiCalls, 1, 'Gemini must fail-fast after 1 attempt on quota when backups exist');
    assert.strictEqual(res1.provider, 'grok');
    assert.strictEqual(fetchCalls.length, 1);
    assert.strictEqual(fetchCalls[0].url, 'https://api.x.ai/v1/chat/completions');
    assert.ok(!logs1.join(' ').includes(GEMINI_SECRET));
    assert.ok(!logs1.join(' ').includes(GROK_SECRET));

    const healthAfter = getProviderHealthSummary();
    assert.strictEqual(healthAfter.gemini.status, 'cooldown');
    assert.strictEqual(healthAfter.gemini.cooldownReason, 'quota');
    assert.ok((healthAfter.gemini.cooldownRemainingSeconds || 0) > 0);
    assert.strictEqual(healthAfter.grok.status, 'healthy');
    ok('Gemini 429 quota fails fast in 1 attempt and switches immediately to Grok');

    // Second message while Gemini is in cooldown must skip Gemini completely (0 Gemini calls!)
    const { result: res2, logs: logs2 } = await quiet(() =>
      runMultiProviderChat({
        messages: [{ role: 'user', text: 'Any pants in size 32?' }],
        shop,
        generateOverride: quotaGemini,
        respectCooldownsWithOverride: true
      })
    );
    assert.strictEqual(geminiCalls, 1, 'Gemini must be skipped during quota cooldown');
    assert.strictEqual(res2.provider, 'grok');
    assert.ok(logs2.join(' ').includes('Skipping Gemini'));
    ok('subsequent messages during Gemini cooldown skip Gemini in <1ms and call Grok directly');
  }

  // 3. Grok 429 quota -> immediate failover to OpenRouter (including tool-unsupported fallback)
  {
    const fetchCalls: Array<{ url: string; model?: string; hasTools?: boolean }> = [];
    globalThis.fetch = (async (url: any, init: any) => {
      const urlStr = String(url);
      const body = JSON.parse(String(init?.body || '{}'));
      fetchCalls.push({ url: urlStr, model: body.model, hasTools: Boolean(body.tools) });

      if (urlStr.includes('api.x.ai')) {
        return new Response(
          JSON.stringify({ error: { message: `Rate limit exceeded for ${GROK_SECRET}` } }),
          { status: 429, headers: { 'Retry-After': '50' } }
        );
      }

      if (urlStr.includes('openrouter.ai')) {
        if (body.tools) {
          return new Response(
            JSON.stringify({ error: { message: 'This endpoint does not support tool_choice' } }),
            { status: 400 }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Available size 32 baggy pant is Rs. 2000.' } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    }) as any;

    const { result: res3, logs: logs3 } = await quiet(() =>
      runMultiProviderChat({
        messages: [{ role: 'user', text: 'Do you have baggy pants in size 32?' }],
        shop,
        generateOverride: async () => ({ text: 'should be skipped' }),
        respectCooldownsWithOverride: true
      })
    );

    assert.strictEqual(res3.provider, 'openrouter');
    // Grok called once (fail-fast on 429), OpenRouter called twice (tools rejected -> retried without tools)
    const grokAttempts = fetchCalls.filter((c) => c.url.includes('api.x.ai'));
    const orAttempts = fetchCalls.filter((c) => c.url.includes('openrouter.ai'));
    assert.strictEqual(grokAttempts.length, 1, 'Grok must fail-fast after 1 attempt on 429');
    assert.strictEqual(orAttempts.length, 2);
    assert.strictEqual(orAttempts[0].hasTools, true);
    assert.strictEqual(orAttempts[1].hasTools, false);
    assert.ok(!logs3.join(' ').includes(GROK_SECRET));
    assert.ok(!logs3.join(' ').includes(OR_SECRET));
    ok('Grok 429 fails fast to OpenRouter and handles tool-unsupported free models cleanly');
  }

  // 4. All three providers exhausted with 429 -> surfaces ChatError('quota') with retryAfterSeconds
  {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Account quota exceeded' } }), {
        status: 429,
        headers: { 'Retry-After': '35' }
      })) as any;

    let thrown: any = null;
    await quiet(async () => {
      try {
        await runMultiProviderChat({
          messages: [{ role: 'user', text: 'Any jackets?' }],
          shop,
          generateOverride: async () => {
            throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
          },
          respectCooldownsWithOverride: true
        });
      } catch (e) {
        thrown = e;
      }
    });

    assert.ok(thrown instanceof ChatError);
    assert.strictEqual(thrown.code, 'quota');
    assert.ok((thrown.retryAfterSeconds || 0) > 0);
    assert.ok(!JSON.stringify(getProviderHealthSummary()).includes(GEMINI_SECRET));
    assert.ok(!JSON.stringify(getProviderHealthSummary()).includes(GROK_SECRET));
    assert.ok(!JSON.stringify(getProviderHealthSummary()).includes(OR_SECRET));
    ok('all-providers-quota throws ChatError(quota) with retryAfterSeconds and zero leaked secrets');
  }

  // 5. Auto-detection: gsk_ key saved under GROQ_API_KEY still works cleanly
  {
    resetProviderState();
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROK_API_KEY;
    delete process.env.XAI_API_KEY;
    process.env.GROQ_API_KEY = GROQ_SECRET;
    delete process.env.OPENROUTER_API_KEY;

    let hitUrl = '';
    globalThis.fetch = (async (url: any) => {
      hitUrl = String(url);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Groq backup active.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    const { result: res5 } = await quiet(() =>
      runMultiProviderChat({
        messages: [{ role: 'user', text: 'Show pants' }],
        shop
      })
    );
    assert.strictEqual(res5.provider, 'groq');
    assert.strictEqual(hitUrl, 'https://api.groq.com/openai/v1/chat/completions');
    ok('backward-compatible GROQ_API_KEY continues routing to Groq');
  }

  // 6. 404 model_not_found triggers /models discovery, skips non-chat models, and caches working model
  {
    resetProviderState();
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROK_API_KEY;
    delete process.env.XAI_API_KEY;
    process.env.GROQ_API_KEY = GROQ_SECRET;
    process.env.OPENROUTER_API_KEY = OR_SECRET;

    const calls: Array<{ url: string; model?: string }> = [];
    globalThis.fetch = (async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr === 'https://api.groq.com/openai/v1/models') {
        calls.push({ url: urlStr });
        return new Response(
          JSON.stringify({
            data: [
              { id: 'whisper-large-v3', active: true },
              { id: 'llama-guard-3-8b', active: true },
              { id: 'openai/gpt-oss-20b', active: true }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const body = JSON.parse(String(init?.body || '{}'));
      calls.push({ url: urlStr, model: body.model });
      if (urlStr === 'https://api.groq.com/openai/v1/chat/completions' && body.model === 'llama-3.3-70b-versatile') {
        return new Response(
          JSON.stringify({ error: { message: 'The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.', code: 'model_not_found' } }),
          { status: 404 }
        );
      }
      if (urlStr === 'https://api.groq.com/openai/v1/chat/completions' && body.model === 'openai/gpt-oss-20b') {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'Discovered Groq model works.' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch ${urlStr} model=${body.model}`);
    }) as any;

    const { result: res6 } = await quiet(() =>
      runMultiProviderChat({ messages: [{ role: 'user', text: 'Show pants' }], shop })
    );
    assert.strictEqual(res6.provider, 'groq');
    assert.strictEqual(res6.model, 'openai/gpt-oss-20b');
    // Must not waste a 404 on llama-3.1-8b-instant once /models pruned it
    assert.ok(!calls.some((c) => c.model === 'llama-3.1-8b-instant'));

    // Next turn uses cached working model directly
    calls.length = 0;
    const { result: res6b } = await quiet(() =>
      runMultiProviderChat({ messages: [{ role: 'user', text: 'Any shirts?' }], shop })
    );
    assert.strictEqual(res6b.provider, 'groq');
    assert.strictEqual(res6b.model, 'openai/gpt-oss-20b');
    assert.strictEqual(calls.length, 1);
    ok('404 model_not_found triggers /models discovery, prunes inaccessible models, and caches working model');
  }

  // 7. Provider with zero accessible models enters cooldown and switches straight to OpenRouter (openrouter/free)
  {
    resetProviderState();
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROK_API_KEY;
    delete process.env.XAI_API_KEY;
    process.env.GROQ_API_KEY = GROQ_SECRET;
    process.env.OPENROUTER_API_KEY = OR_SECRET;

    let groqCalls = 0;
    let orFirstModel = '';
    globalThis.fetch = (async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr === 'https://api.groq.com/openai/v1/models') {
        groqCalls++;
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (urlStr.includes('api.groq.com')) {
        groqCalls++;
        return new Response(
          JSON.stringify({ error: { message: 'model does not exist', code: 'model_not_found' } }),
          { status: 404 }
        );
      }
      if (urlStr === 'https://openrouter.ai/api/v1/chat/completions') {
        const body = JSON.parse(String(init?.body || '{}'));
        if (!orFirstModel) orFirstModel = body.model;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'OpenRouter free router active.' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch ${urlStr}`);
    }) as any;

    const { result: res7 } = await quiet(() =>
      runMultiProviderChat({ messages: [{ role: 'user', text: 'Show pants' }], shop })
    );
    assert.strictEqual(res7.provider, 'openrouter');
    assert.strictEqual(orFirstModel, 'openrouter/free');
    const callsAfterFirst = groqCalls;

    // Next turn skips Groq completely via cooldown (0 additional Groq calls)
    const { result: res7b } = await quiet(() =>
      runMultiProviderChat({ messages: [{ role: 'user', text: 'Any shoes?' }], shop })
    );
    assert.strictEqual(res7b.provider, 'openrouter');
    assert.strictEqual(groqCalls, callsAfterFirst, 'Groq with zero accessible models must be skipped on cooldown');
    ok('inaccessible provider cools down and OpenRouter defaults immediately to openrouter/free');
  }

  console.log(`\nAll ${passed} multi-provider fast-switch checks passed.`);
} finally {
  resetProviderState();
  globalThis.fetch = origFetch;
  for (const [k, v] of Object.entries(origEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}
