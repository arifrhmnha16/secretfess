import assert from 'node:assert/strict';
import { createFailoverHandler } from '../infra/cloudflare-failover/worker.js';

const ENV = {
  PRIMARY_ORIGIN: 'https://vps.secretfess.my.id',
  FALLBACK_ORIGIN: 'https://vercel.secretfess.my.id',
  PRIMARY_TIMEOUT_MS: '120',
  SLOW_API_TIMEOUT_MS: '300',
};

const results = [];
async function runTest(name, fn) {
  try {
    await fn();
    results.push({ name, pass: true });
    console.log(`PASS | ${name}`);
  } catch (err) {
    results.push({ name, pass: false, error: err?.message || String(err) });
    console.error(`FAIL | ${name}: ${err?.message || err}`);
  }
}

// 1. Primary healthy -> serves from VPS without touching Vercel
await runTest('Primary healthy (200) serves directly from VPS', async () => {
  let fallbackCalls = 0;
  const mockFetch = async (url, init) => {
    if (url.startsWith(ENV.PRIMARY_ORIGIN)) {
      assert.equal(init.headers.get('Host'), 'vps.secretfess.my.id');
      assert.equal(init.headers.get('X-Forwarded-Host'), 'secretfess.my.id');
      return new Response('OK-VPS', { status: 200 });
    }
    fallbackCalls++;
    return new Response('OK-VERCEL', { status: 200 });
  };
  const handler = createFailoverHandler(mockFetch);
  const res = await handler(new Request('https://secretfess.my.id/'), ENV);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'OK-VPS');
  assert.equal(res.headers.get('X-Served-By'), 'vps-primary');
  assert.equal(fallbackCalls, 0);
});

// 2. Primary 502 Bad Gateway -> automatic failover to Vercel
await runTest('Primary 502 automatically fails over to Vercel', async () => {
  const mockFetch = async (url) => {
    if (url.startsWith(ENV.PRIMARY_ORIGIN)) {
      return new Response('Bad Gateway', { status: 502 });
    }
    return new Response('OK-VERCEL', { status: 200 });
  };
  const handler = createFailoverHandler(mockFetch);
  const res = await handler(new Request('https://secretfess.my.id/feed'), ENV);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'OK-VERCEL');
  assert.equal(res.headers.get('X-Served-By'), 'vercel-fallback');
  assert.equal(res.headers.get('X-Failover-Reason'), 'http-502');
});

// 3. Primary timeout -> automatic failover to Vercel with POST body intact
await runTest('Primary timeout fails over to Vercel and preserves POST JSON body', async () => {
  let fallbackPayload = '';
  const mockFetch = async (url, init) => {
    if (url.startsWith(ENV.PRIMARY_ORIGIN)) {
      return await new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        });
      });
    }
    fallbackPayload = new TextDecoder().decode(init.body);
    return new Response(JSON.stringify({ ok: true, from: 'vercel' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const handler = createFailoverHandler(mockFetch);
  const req = new Request('https://secretfess.my.id/api/telegram-webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'sec' },
    body: JSON.stringify({ update_id: 42, message: { text: '/menu' } }),
  });
  const res = await handler(req, ENV);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('X-Served-By'), 'vercel-fallback');
  assert.equal(res.headers.get('X-Failover-Reason'), 'timeout');
  assert.deepEqual(JSON.parse(fallbackPayload), { update_id: 42, message: { text: '/menu' } });
});

// 4. Primary 401/403 auth rejection MUST NOT trigger fallback
await runTest('Primary 401/403 security response is NOT failed over', async () => {
  let fallbackCalls = 0;
  const mockFetch = async (url) => {
    if (url.startsWith(ENV.PRIMARY_ORIGIN)) {
      return new Response(JSON.stringify({ ok: false }), { status: 401 });
    }
    fallbackCalls++;
    return new Response('SHOULD-NOT-RUN', { status: 200 });
  };
  const handler = createFailoverHandler(mockFetch);
  const res = await handler(new Request('https://secretfess.my.id/api/system-backup'), ENV);
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('X-Served-By'), 'vps-primary');
  assert.equal(fallbackCalls, 0);
});

// 5. Redirect Location rewriting keeps browser on secretfess.my.id
await runTest('Rewrites upstream origin Location redirects back to secretfess.my.id', async () => {
  const mockFetch = async (url) => {
    if (url.startsWith(ENV.PRIMARY_ORIGIN)) {
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://vps.secretfess.my.id/status' },
      });
    }
    return new Response('err', { status: 500 });
  };
  const handler = createFailoverHandler(mockFetch);
  const res = await handler(new Request('https://secretfess.my.id/old'), ENV);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('Location'), 'https://secretfess.my.id/status');
});

const failed = results.filter((r) => !r.pass);
console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} failover tests passed.`);
if (failed.length > 0) process.exit(1);
