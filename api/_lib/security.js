import crypto from 'crypto';

const RATE_BUCKETS = new Map();

const ALLOWED_ORIGINS = new Set([
  'https://secretfess.my.id',
  'https://www.secretfess.my.id',
]);

export function isAllowedOrigin(origin) {
  if (!origin) return true; // same-origin / server-to-server / curl
  if (ALLOWED_ORIGINS.has(origin)) return true;
  if (/^https:\/\/secretfess-[a-z0-9-]+-arifs-projects-226c3757\.vercel\.app$/i.test(origin)) {
    return true;
  }
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }
  return false;
}

export function applySecurityHeaders(req, res, methods = 'GET,POST,OPTIONS') {
  const origin = req.headers.origin || '';
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  } else if (!origin) {
    res.setHeader('Access-Control-Allow-Origin', 'https://secretfess.my.id');
  }

  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Cron-Secret');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  // Block cross-site state-changing requests from untrusted origins (CSRF protection)
  if (origin && !isAllowedOrigin(origin) && req.method !== 'GET' && req.method !== 'OPTIONS') {
    res.status(403).json({ ok: false, error: 'Origin tidak diizinkan.' });
    return false;
  }
  return true;
}

export function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}

export function getUserAgentHash(req) {
  const ua = String(req.headers['user-agent'] || '').slice(0, 200);
  return crypto.createHash('sha256').update(ua).digest('hex').slice(0, 16);
}

/**
 * In-memory per-IP rate limiter (protects against brute-force, spam, and burst DDoS).
 */
export function checkRateLimit(req, { bucket, limit, windowMs }) {
  const now = Date.now();
  const ip = getClientIp(req);
  const key = `${bucket}:${ip}`;

  let entry = RATE_BUCKETS.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
  }

  entry.count += 1;
  RATE_BUCKETS.set(key, entry);

  // Prevent unbounded memory growth
  if (RATE_BUCKETS.size > 1500) {
    for (const [k, v] of RATE_BUCKETS.entries()) {
      if (now > v.resetAt) RATE_BUCKETS.delete(k);
    }
  }

  const remaining = Math.max(0, limit - entry.count);
  const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  return {
    allowed: entry.count <= limit,
    remaining,
    retryAfterSec,
  };
}

/**
 * Strict SSRF protection: only HTTPS URLs, blocks localhost/private IP ranges,
 * and optionally restricts hostnames to an explicit allowlist.
 */
export function isSafeExternalUrl(rawUrl, allowHosts = []) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;

    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^(fc|fd|fe80):/i.test(host)
    ) {
      return false;
    }

    if (Array.isArray(allowHosts) && allowHosts.length > 0) {
      return allowHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
    }
    return true;
  } catch {
    return false;
  }
}

export function sanitizeTrackingCode(raw) {
  const clean = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^#/, '');
  if (!/^[A-Z0-9-]{4,24}$/.test(clean)) return '';
  return clean;
}
