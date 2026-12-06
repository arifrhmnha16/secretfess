import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// Isolated test env (never touches production)
process.env.ADMIN_PASSWORD = 'TestAdminPassword!2026';
process.env.MAINTENANCE_PASSWORD = 'TestMaintPassword!2026';
process.env.ADMIN_TOKEN_SECRET = 'isolated_test_hmac_secret_32_bytes_minimum!!';
process.env.TELEGRAM_WEBHOOK_SECRET = 'test_webhook_secret_xyz';
process.env.TELEGRAM_CHAT_ID = '-1001234567890';
process.env.CRON_SECRET = 'test_cron_secret_abc_32_bytes_min';
delete process.env.VITE_FIREBASE_API_KEY;
delete process.env.VITE_FIREBASE_PROJECT_ID;

const {
  isPrivateOrReservedIp,
  isSafeExternalUrl,
  assertSafeExternalUrl,
  applySecurityHeaders,
  sanitizeTrackingCode,
  parseCookies,
  getClientIp,
} = await import('../api/_lib/security.js');

const {
  default: adminAuthHandler,
  verifyTokenAsync,
  verifyTotpCode,
  getAuthSecret,
} = await import('../api/admin-auth.js');

const { default: webhookHandler } = await import('../api/telegram-webhook.js');
const { default: backupHandler } = await import('../api/system-backup.js');
const { default: cronPublishHandler } = await import('../api/cron-publish-ig.js');
const {
  buildServerTelegramMessage,
  buildServerInlineKeyboard,
} = await import('../api/notify-telegram.js');

function createMockRes() {
  const headers = {};
  const res = {
    statusCode: 200,
    body: null,
    headers,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    send(data) {
      this.body = data;
      return this;
    },
    end() {
      return this;
    },
  };
  return res;
}

function extractCookieHeader(setCookieStr) {
  return String(setCookieStr || '').split(';')[0] || '';
}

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

// 1. SSRF IPv4 / IPv6 / Expanded IPv6 / IPv4-mapped IPv6 / NAT64 / DNS / Allowlist
await runTest('SSRF: blocks loopback, RFC1918, cloud metadata, expanded IPv6 & IPv4-mapped IPv6', async () => {
  const blockedIps = [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.5.4',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::',
    '0:0:0:0:0:0:0:1',
    '0000:0000:0000:0000:0000:0000:0000:0001',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '64:ff9b::127.0.0.1',
  ];
  for (const ip of blockedIps) {
    assert.equal(isPrivateOrReservedIp(ip), true, `Expected ${ip} to be blocked`);
  }
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(isSafeExternalUrl('http://res.cloudinary.com/a.jpg', ['res.cloudinary.com']), false);
  assert.equal(isSafeExternalUrl('https://user:pass@res.cloudinary.com/a.jpg', ['res.cloudinary.com']), false);
  assert.equal(isSafeExternalUrl('https://res.cloudinary.com:8443/a.jpg', ['res.cloudinary.com']), false);
  assert.equal(isSafeExternalUrl('https://evil.com/a.jpg', ['res.cloudinary.com']), false);
  assert.equal(isSafeExternalUrl('https://res.cloudinary.com/demo/image/upload/a.jpg', ['res.cloudinary.com']), true);
  const dnsBlock = await assertSafeExternalUrl('https://localhost/secret');
  assert.equal(dnsBlock.safe, false);
});

// 2. CORS / CSRF cross-origin blocking + production localhost blocking
await runTest('CSRF/CORS: blocks cross-origin POST and blocks localhost in production', async () => {
  const req = { method: 'POST', headers: { origin: 'https://evil-attacker.example' } };
  const res = createMockRes();
  assert.equal(applySecurityHeaders(req, res, 'POST,OPTIONS'), false);
  assert.equal(res.statusCode, 403);

  const prevVercelEnv = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'production';
  const localReq = { method: 'POST', headers: { origin: 'http://localhost:5173' } };
  const localRes = createMockRes();
  assert.equal(applySecurityHeaders(localReq, localRes, 'POST,OPTIONS'), false);
  assert.equal(localRes.statusCode, 403);
  if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = prevVercelEnv;

  const goodReq = { method: 'POST', headers: { origin: 'https://secretfess.my.id' } };
  const goodRes = createMockRes();
  assert.equal(applySecurityHeaders(goodReq, goodRes, 'POST,OPTIONS'), true);
  assert.equal(goodRes.headers['access-control-allow-origin'], 'https://secretfess.my.id');
  assert.equal(goodRes.headers['x-frame-options'], 'DENY');
  assert.equal(goodRes.headers['x-content-type-options'], 'nosniff');
});

// 3. NoSQL Injection & Tracking Code Sanitization
await runTest('Injection: sanitizeTrackingCode rejects traversal/NoSQL operators', async () => {
  assert.equal(sanitizeTrackingCode('SF-2026-A9K2M7'), 'SF-2026-A9K2M7');
  assert.equal(sanitizeTrackingCode('#SF-2026-9999'), 'SF-2026-9999');
  assert.equal(sanitizeTrackingCode('../../etc/passwd'), '');
  assert.equal(sanitizeTrackingCode('{"$ne": ""}'), '');
  assert.equal(sanitizeTrackingCode('A'.repeat(40)), '');
});

// 4. Auth Login, Cookie-Only HttpOnly (NO token in JSON body), UA binding, Revocation on Logout
await runTest('Session: login issues HttpOnly cookie without JSON token leak, UA-binds, and revokes on logout', async () => {
  const loginReq = {
    method: 'POST',
    headers: { 'user-agent': 'TestBrowser/1.0', 'x-forwarded-for': '203.0.113.10' },
    body: { action: 'login', password: process.env.ADMIN_PASSWORD },
  };
  const loginRes = createMockRes();
  await adminAuthHandler(loginReq, loginRes);
  assert.equal(loginRes.statusCode, 200);
  assert.equal(loginRes.body.ok, true);
  assert.equal(loginRes.body.role, 'admin');
  assert.equal(loginRes.body.token, undefined, 'Raw session token must NOT be echoed in JSON body');
  assert.match(loginRes.headers['set-cookie'] || '', /HttpOnly/i);
  assert.match(loginRes.headers['set-cookie'] || '', /SameSite=Strict/i);

  const cookieHeader = extractCookieHeader(loginRes.headers['set-cookie']);
  assert.ok(cookieHeader.startsWith('secretfess_session='));

  // Valid UA + Cookie passes
  const validSession = await verifyTokenAsync('', { headers: { 'user-agent': 'TestBrowser/1.0', cookie: cookieHeader } });
  assert.equal(validSession?.role, 'admin');

  // Hijacked cookie from different User-Agent MUST fail
  const hijacked = await verifyTokenAsync('', { headers: { 'user-agent': 'AttackerCurl/9.9', cookie: cookieHeader } });
  assert.equal(hijacked, null);

  // Logout via cookie revokes token jti
  const logoutReq = {
    method: 'POST',
    headers: { 'user-agent': 'TestBrowser/1.0', cookie: cookieHeader },
    body: { action: 'logout' },
  };
  const logoutRes = createMockRes();
  await adminAuthHandler(logoutReq, logoutRes);
  assert.equal(logoutRes.statusCode, 200);

  // Revoked cookie MUST fail even with original UA
  const afterLogout = await verifyTokenAsync('', { headers: { 'user-agent': 'TestBrowser/1.0', cookie: cookieHeader } });
  assert.equal(afterLogout, null);
});

// 5. Brute-Force Rate Limiting & XFF Spoofing Guard
await runTest('Brute Force & XFF: ignores spoofed leftmost XFF and blocks 6th attempt with 429', async () => {
  let lastStatus = 0;
  for (let i = 0; i < 6; i++) {
    const req = {
      method: 'POST',
      headers: {
        'user-agent': 'BruteBot/1.0',
        'x-forwarded-for': `10.0.0.${i + 1}, 198.51.100.77`,
      },
      body: { action: 'login', password: `wrong-pass-${i}` },
    };
    const res = createMockRes();
    await adminAuthHandler(req, res);
    lastStatus = res.statusCode;
  }
  assert.equal(lastStatus, 429);
  assert.equal(getClientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.9' } }), '203.0.113.9');
  assert.equal(getClientIp({ headers: { 'x-vercel-forwarded-for': '198.51.100.5', 'x-forwarded-for': '1.2.3.4' } }), '198.51.100.5');
});

// 6. Privilege Escalation: Admin role CANNOT access Maintenance-only Backup API
await runTest('Privilege Escalation: admin cookie rejected on /api/system-backup (maintenance only)', async () => {
  const loginReq = {
    method: 'POST',
    headers: { 'user-agent': 'AdminClient/1.0', 'x-forwarded-for': '203.0.113.20' },
    body: { action: 'login', password: process.env.ADMIN_PASSWORD },
  };
  const loginRes = createMockRes();
  await adminAuthHandler(loginReq, loginRes);
  const adminCookie = extractCookieHeader(loginRes.headers['set-cookie']);

  const backupReq = {
    method: 'GET',
    query: {},
    headers: {
      'user-agent': 'AdminClient/1.0',
      cookie: adminCookie,
    },
  };
  const backupRes = createMockRes();
  await backupHandler(backupReq, backupRes);
  assert.equal(backupRes.statusCode, 401);
});

// 7. Telegram Webhook Spoofing, Unauthorized Chat ID & Empty incomingChatId Bypass Guard
await runTest('Telegram Webhook: rejects wrong secret, blocks unauthorized chat & empty callback_query chatId', async () => {
  const badSecretReq = {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'wrong_secret' },
    body: { update_id: 1001, message: { chat: { id: -1001234567890 }, text: '/menu' } },
  };
  const badSecretRes = createMockRes();
  await webhookHandler(badSecretReq, badSecretRes);
  assert.equal(badSecretRes.statusCode, 401);

  const strangerReq = {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': process.env.TELEGRAM_WEBHOOK_SECRET },
    body: { update_id: 1002, message: { chat: { id: 999999999 }, text: '/menu' } },
  };
  const strangerRes = createMockRes();
  await webhookHandler(strangerReq, strangerRes);
  assert.equal(strangerRes.statusCode, 200);
  assert.equal(strangerRes.body?.ignored, 'unauthorized_chat');

  // Empty incomingChatId bypass attempt (callback_query omitting message.chat.id)
  const emptyChatCbReq = {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': process.env.TELEGRAM_WEBHOOK_SECRET },
    body: {
      update_id: 1003,
      callback_query: { id: 'cb-1', from: { id: 123, username: 'attacker' }, data: 'ctrl:toggle_session' },
    },
  };
  const emptyChatCbRes = createMockRes();
  await webhookHandler(emptyChatCbReq, emptyChatCbRes);
  assert.equal(emptyChatCbRes.statusCode, 200);
  assert.equal(emptyChatCbRes.body?.ignored, 'unauthorized_chat');
});

// 8. TOTP MFA RFC 6238 Verification
await runTest('MFA TOTP: verifies valid RFC 6238 6-digit code and rejects invalid code', async () => {
  const secret = 'JBSWY3DPEHPK3PXP';
  const step = Math.floor(Date.now() / 30000);
  const key = Buffer.from('Hello!\xde\xad\xbe\xef', 'binary');
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  buf.writeUInt32BE(step >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const pos = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[pos] & 0x7f) << 24) |
    ((hmac[pos + 1] & 0xff) << 16) |
    ((hmac[pos + 2] & 0xff) << 8) |
    (hmac[pos + 3] & 0xff);
  const validCode = String(bin % 1000000).padStart(6, '0');

  assert.equal(verifyTotpCode(secret, validCode).valid, true);
  assert.equal(verifyTotpCode(secret, '000000').valid, false);
});

// 9. parseCookies Malformed Percent-Encoding (no URIError crash) & HMAC Secret Production Fail-Closed
await runTest('Security Core: parseCookies survives malformed % encoding; getAuthSecret fails closed in prod', async () => {
  const parsed = parseCookies({ headers: { cookie: 'bad=%E0%A4%A; good=ok%20value' } });
  assert.equal(parsed.bad, '%E0%A4%A');
  assert.equal(parsed.good, 'ok value');

  const prevSecret = process.env.ADMIN_TOKEN_SECRET;
  const prevEnv = process.env.VERCEL_ENV;
  delete process.env.ADMIN_TOKEN_SECRET;
  process.env.VERCEL_ENV = 'production';
  assert.equal(getAuthSecret(), '');
  process.env.ADMIN_TOKEN_SECRET = prevSecret;
  if (prevEnv === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = prevEnv;
});

// 10. System Backup CRON_SECRET Least-Privilege & Fail-Closed Guard
await runTest('System Backup: CRON_SECRET cannot GET dump or POST restore; fails closed when unset', async () => {
  // CRON_SECRET on GET download MUST be rejected
  const cronGetReq = {
    method: 'GET',
    query: {},
    headers: { 'x-cron-secret': process.env.CRON_SECRET },
  };
  const cronGetRes = createMockRes();
  await backupHandler(cronGetReq, cronGetRes);
  assert.equal(cronGetRes.statusCode, 401);

  // CRON_SECRET on POST restore MUST be rejected
  const cronRestoreReq = {
    method: 'POST',
    query: {},
    headers: { 'x-cron-secret': process.env.CRON_SECRET },
    body: { action: 'restore', backup: { collections: {} } },
  };
  const cronRestoreRes = createMockRes();
  await backupHandler(cronRestoreReq, cronRestoreRes);
  assert.equal(cronRestoreRes.statusCode, 401);

  // mode=cron_telegram when CRON_SECRET unset MUST fail closed with 503
  const prevCron = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  const openReq = { method: 'GET', query: { mode: 'cron_telegram' }, headers: {} };
  const openRes = createMockRes();
  await backupHandler(openReq, openRes);
  assert.equal(openRes.statusCode, 503);
  process.env.CRON_SECRET = prevCron;
});

// 11. Cron Publish IG Fail-Closed, No Wildcard CORS, No Query Secret
await runTest('Cron Publish IG: fails closed when CRON_SECRET unset, rejects ?secret=, no wildcard CORS', async () => {
  // Reject query string secret
  const qReq = { method: 'GET', query: { secret: process.env.CRON_SECRET }, headers: {} };
  const qRes = createMockRes();
  await cronPublishHandler(qReq, qRes);
  assert.equal(qRes.statusCode, 401);
  assert.notEqual(qRes.headers['access-control-allow-origin'], '*');

  // Fail closed when CRON_SECRET unset
  const prevCron = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  const unsetReq = { method: 'GET', query: {}, headers: {} };
  const unsetRes = createMockRes();
  await cronPublishHandler(unsetReq, unsetRes);
  assert.equal(unsetRes.statusCode, 503);
  process.env.CRON_SECRET = prevCron;
});

// 12. Notify Telegram Server-Side Escaping & Allowlisted Inline Keyboard
await runTest('Notify Telegram: server-side builder escapes HTML and restricts inline keyboard actions', async () => {
  const html = buildServerTelegramMessage({
    trackingCode: 'SF-2026-TEST01',
    type: 'menfess',
    recipient: '<a href="https://evil.example">Admin</a>',
    senderAlias: 'User "X"',
    isAnonymous: false,
    message: 'Hello <script>alert(1)</script> & <3',
    createdAt: new Date().toISOString(),
  });
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<a href="https://evil.example">'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&quot;X&quot;'));

  const kb = buildServerInlineKeyboard('SF-2026-TEST01', 'menfess');
  assert.deepEqual(
    kb.inline_keyboard[0].map((b) => b.callback_data),
    ['mod:post_ig:SF-2026-TEST01', 'mod:reject:SF-2026-TEST01']
  );
});

// 13. ENV Backup: Strict Maintenance Role, Step-Up Password Verification, No System Env Leak
await runTest('ENV Backup: blocks admin/cron, requires maintenance password step-up, allowlists keys only', async () => {
  // 13a. Login as maintenance
  const mLoginReq = {
    method: 'POST',
    headers: { 'user-agent': 'MaintClient/1.0', 'x-forwarded-for': '203.0.113.55' },
    body: { action: 'login', password: process.env.MAINTENANCE_PASSWORD },
  };
  const mLoginRes = createMockRes();
  await adminAuthHandler(mLoginReq, mLoginRes);
  assert.equal(mLoginRes.statusCode, 200);
  const maintCookie = extractCookieHeader(mLoginRes.headers['set-cookie']);

  // 13b. Inject non-allowlisted runtime secret & allowlisted app secret
  process.env.AWS_SECRET_ACCESS_KEY = 'SHOULD_NEVER_LEAK_AWS_KEY';
  process.env.VERCEL_OIDC_TOKEN = 'SHOULD_NEVER_LEAK_OIDC';

  // 13c. CRON_SECRET rejected on export_env
  const cronEnvRes = createMockRes();
  await backupHandler(
    {
      method: 'POST',
      query: {},
      headers: { 'x-cron-secret': process.env.CRON_SECRET },
      body: { action: 'export_env', confirmPassword: process.env.MAINTENANCE_PASSWORD, format: 'dotenv' },
    },
    cronEnvRes
  );
  assert.equal(cronEnvRes.statusCode, 401);

  // 13d. env_status returns metadata only, NEVER plaintext secrets
  const statusRes = createMockRes();
  await backupHandler(
    {
      method: 'POST',
      query: {},
      headers: { 'user-agent': 'MaintClient/1.0', cookie: maintCookie },
      body: { action: 'env_status' },
    },
    statusRes
  );
  assert.equal(statusRes.statusCode, 200);
  assert.equal(statusRes.body.ok, true);
  assert.ok(!JSON.stringify(statusRes.body).includes(process.env.MAINTENANCE_PASSWORD));

  // 13e. Wrong step-up password rejected with 403
  const badPassRes = createMockRes();
  await backupHandler(
    {
      method: 'POST',
      query: {},
      headers: { 'user-agent': 'MaintClient/1.0', cookie: maintCookie },
      body: { action: 'export_env', confirmPassword: 'wrong-password', format: 'dotenv' },
    },
    badPassRes
  );
  assert.equal(badPassRes.statusCode, 403);

  // 13f. Valid step-up password returns allowlisted .env with no-store & ZERO runtime secret leaks
  const goodEnvRes = createMockRes();
  await backupHandler(
    {
      method: 'POST',
      query: {},
      headers: { 'user-agent': 'MaintClient/1.0', cookie: maintCookie },
      body: { action: 'export_env', confirmPassword: process.env.MAINTENANCE_PASSWORD, format: 'dotenv' },
    },
    goodEnvRes
  );
  assert.equal(goodEnvRes.statusCode, 200);
  assert.match(goodEnvRes.headers['cache-control'] || '', /no-store/i);
  assert.ok(String(goodEnvRes.body).includes('ADMIN_PASSWORD='));
  assert.ok(!String(goodEnvRes.body).includes('SHOULD_NEVER_LEAK_AWS_KEY'));
  assert.ok(!String(goodEnvRes.body).includes('SHOULD_NEVER_LEAK_OIDC'));

  delete process.env.AWS_SECRET_ACCESS_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

// 14. Deploy & ENV Sync Controls: Strict Maintenance Step-Up, SSRF Hook Allowlist, VPS Guard
await runTest('Deploy & ENV Sync: enforces maintenance step-up, blocks SSRF deploy hook, blocks non-VPS exec', async () => {
  const mLoginRes = createMockRes();
  await adminAuthHandler(
    {
      method: 'POST',
      headers: { 'user-agent': 'DeployTest/1.0', 'x-forwarded-for': '203.0.113.88' },
      body: { action: 'login', password: process.env.MAINTENANCE_PASSWORD },
    },
    mLoginRes
  );
  assert.equal(mLoginRes.statusCode, 200);
  const maintCookie = extractCookieHeader(mLoginRes.headers['set-cookie']);

  // 14a. Wrong step-up password rejected with 403
  const wrongPassRes = createMockRes();
  await backupHandler(
    {
      method: 'POST',
      query: {},
      headers: { 'user-agent': 'DeployTest/1.0', cookie: maintCookie },
      body: { action: 'deploy_vps', confirmPassword: 'wrong' },
    },
    wrongPassRes
  );
  assert.equal(wrongPassRes.statusCode, 403);

  // 14b. Non-VPS runtime blocked cleanly (400) on deploy_vps and sync_env_from_vercel
  const prevIsVps = process.env.IS_VPS_RUNTIME;
  delete process.env.IS_VPS_RUNTIME;
  const nonVpsRes = createMockRes();
  await backupHandler(
    {
      method: 'POST',
      query: {},
      headers: { 'user-agent': 'DeployTest/1.0', cookie: maintCookie },
      body: { action: 'deploy_vps', confirmPassword: process.env.MAINTENANCE_PASSWORD },
    },
    nonVpsRes
  );
  assert.equal(nonVpsRes.statusCode, 400);
  if (prevIsVps !== undefined) process.env.IS_VPS_RUNTIME = prevIsVps;

  // 14c. SSRF deploy hook rejected (400) when not official api.vercel.com/v1/integrations/deploy/
  const prevHook = process.env.VERCEL_DEPLOY_HOOK_URL;
  process.env.VERCEL_DEPLOY_HOOK_URL = 'https://evil.example/ssrf-hook';
  const badHookRes = createMockRes();
  await backupHandler(
    {
      method: 'POST',
      query: {},
      headers: { 'user-agent': 'DeployTest/1.0', cookie: maintCookie },
      body: { action: 'deploy_vercel', confirmPassword: process.env.MAINTENANCE_PASSWORD },
    },
    badHookRes
  );
  assert.equal(badHookRes.statusCode, 400);
  if (prevHook === undefined) delete process.env.VERCEL_DEPLOY_HOOK_URL;
  else process.env.VERCEL_DEPLOY_HOOK_URL = prevHook;
});

const failed = results.filter((r) => !r.pass);
console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} security tests passed.`);
if (failed.length > 0) process.exit(1);
