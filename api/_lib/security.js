import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, runTransaction } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID,
};

let dbInstance = null;
function getDb() {
  if (dbInstance) return dbInstance;
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId) return null;
  const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
  dbInstance = getFirestore(app);
  return dbInstance;
}

const RATE_BUCKETS = new Map();

const ALLOWED_ORIGINS = new Set([
  'https://secretfess.my.id',
  'https://www.secretfess.my.id',
]);

export function isAllowedOrigin(origin) {
  if (!origin) return true; // same-origin / server-to-server
  if (ALLOWED_ORIGINS.has(origin)) return true;
  if (/^https:\/\/secretfess-[a-z0-9-]+-arifs-projects-226c3757\.vercel\.app$/i.test(origin)) {
    return true;
  }
  const isProd = process.env.VERCEL_ENV === 'production';
  if (!isProd && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }
  return false;
}

export function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a ?? ''));
  const bufB = Buffer.from(String(b ?? ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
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

  if (origin && !isAllowedOrigin(origin) && req.method !== 'GET' && req.method !== 'OPTIONS') {
    res.status(403).json({ ok: false, error: 'Origin tidak diizinkan.' });
    return false;
  }
  return true;
}

export function parseCookies(req) {
  const raw = req?.headers?.cookie || '';
  const map = {};
  for (const part of String(raw).split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (!k) continue;
    try {
      map[k] = decodeURIComponent(v);
    } catch {
      map[k] = v;
    }
  }
  return map;
}

export function getClientIp(req) {
  // Prefer trusted platform-set headers first to prevent leftmost XFF spoofing
  const vercelFwd = req?.headers?.['x-vercel-forwarded-for'];
  if (typeof vercelFwd === 'string' && vercelFwd.trim()) {
    const parts = vercelFwd.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  const cfIp = req?.headers?.['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) {
    return cfIp.trim();
  }
  const realIp = req?.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  const xff = req?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return req?.socket?.remoteAddress || 'unknown';
}

export function getClientIpHash(req) {
  const ip = getClientIp(req);
  const salt = process.env.ADMIN_TOKEN_SECRET || process.env.VITE_FIREBASE_PROJECT_ID || 'sf-rl';
  return crypto.createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 24);
}

export function getUserAgentHash(req) {
  const ua = String(req?.headers?.['user-agent'] || '').slice(0, 200);
  return crypto.createHash('sha256').update(ua).digest('hex').slice(0, 16);
}

/**
 * Fast in-memory per-IP rate limiter (used as L1 cache & fallback).
 */
export function checkRateLimit(req, { bucket, limit, windowMs, keyOverride = null }) {
  const now = Date.now();
  const key = `${bucket}:${keyOverride || getClientIpHash(req)}`;

  let entry = RATE_BUCKETS.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
  }

  entry.count += 1;
  RATE_BUCKETS.set(key, entry);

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
 * Distributed rate limiter backed by Firestore transactions (works across Vercel Serverless instances).
 * Stores ONLY salted SHA-256 IP hash (zero raw IP / PII stored). Falls back to in-memory on transient error.
 */
export async function checkDistributedRateLimit(req, { bucket, limit, windowMs, keyOverride = null }) {
  const local = checkRateLimit(req, { bucket, limit, windowMs, keyOverride });
  if (!local.allowed) return local;

  const db = getDb();
  if (!db) return local;

  const docId = `${bucket}_${keyOverride || getClientIpHash(req)}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const ref = doc(db, 'rate_limits', docId);
  const now = Date.now();

  try {
    const result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists() ? snap.data() : null;
      let count = 1;
      let resetAt = now + windowMs;

      if (data && typeof data.resetAt === 'number' && now < data.resetAt) {
        count = (Number(data.count) || 0) + 1;
        resetAt = data.resetAt;
      }

      tx.set(ref, { count, resetAt, updatedAt: now }, { merge: true });
      return { count, resetAt };
    });

    const retryAfterSec = Math.max(1, Math.ceil((result.resetAt - now) / 1000));
    return {
      allowed: result.count <= limit,
      remaining: Math.max(0, limit - result.count),
      retryAfterSec,
    };
  } catch {
    return local;
  }
}

function expandIpv6Groups(ip) {
  let clean = ip.toLowerCase().trim();
  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1) to two hex groups
  const lastColon = clean.lastIndexOf(':');
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes('.')) {
    const v4Part = clean.slice(lastColon + 1);
    if (!net.isIPv4(v4Part)) return null;
    const octets = v4Part.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    clean = `${clean.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;

  const full = [...left, ...Array(Math.max(0, missing)).fill('0'), ...right];
  if (full.length !== 8) return null;
  const groups = full.map((g) => parseInt(g, 16));
  if (groups.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return null;
  return groups;
}

/**
 * Checks whether an IPv4 or IPv6 address (including expanded IPv6 & IPv4-mapped IPv6) is private/reserved.
 */
export function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const clean = ip.trim().toLowerCase().replace(/%.*$/, '');

  if (net.isIPv4(clean)) {
    const [a, b] = clean.split('.').map(Number);
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(clean)) {
    const groups = expandIpv6Groups(clean);
    if (!groups) return true;
    const isAllZeroPrefix = groups.slice(0, 6).every((g) => g === 0);
    // :: (unspecified) and ::1 (loopback) in any expanded form (e.g. 0:0:0:0:0:0:0:1)
    if (isAllZeroPrefix && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) return true;
    // IPv4-mapped (::ffff:0:0/96) and IPv4-translated (::ffff:0:0:0/96)
    const isMapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
    const isTranslated = groups.slice(0, 4).every((g) => g === 0) && groups[4] === 0xffff && groups[5] === 0;
    if (isMapped || isTranslated) {
      const hi = groups[6];
      const lo = groups[7];
      const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateOrReservedIp(v4);
    }
    // NAT64 well-known prefix 64:ff9b::/96 -> embedded IPv4
    if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) {
      const hi = groups[6];
      const lo = groups[7];
      const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateOrReservedIp(v4);
    }
    if ((groups[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 Unique Local Address
    if ((groups[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-local
    if ((groups[0] & 0xff00) === 0xff00) return true; // ff00::/8 Multicast
    if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true; // 2001:db8::/32 documentation
    if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true; // 100::/64 discard
    return false;
  }

  return true;
}

/**
 * Synchronous syntactic URL safety check (HTTPS only, no credentials, standard port, allowlist).
 */
export function isSafeExternalUrl(rawUrl, allowHosts = []) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (net.isIP(host) && isPrivateOrReservedIp(host)) return false;

    if (Array.isArray(allowHosts) && allowHosts.length > 0) {
      return allowHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Async SSRF guard with DNS resolution (blocks DNS rebinding, IPv4-mapped IPv6, private IPs).
 */
export async function assertSafeExternalUrl(rawUrl, allowHosts = []) {
  if (!isSafeExternalUrl(rawUrl, allowHosts)) {
    return { safe: false, reason: 'URL gagal validasi protokol/hostname.' };
  }
  try {
    const parsed = new URL(String(rawUrl).trim());
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (net.isIP(host)) {
      return isPrivateOrReservedIp(host)
        ? { safe: false, reason: 'IP privat/lokal diblokir.' }
        : { safe: true };
    }
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) {
      return { safe: false, reason: 'DNS tidak dapat di-resolve.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { safe: false, reason: `DNS resolve ke IP privat (${rec.address}) diblokir.` };
      }
    }
    return { safe: true };
  } catch {
    return { safe: false, reason: 'Gagal verifikasi DNS.' };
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
