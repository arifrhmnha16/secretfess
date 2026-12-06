import crypto from 'crypto';
import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, getDoc, setDoc } from 'firebase/firestore';
import {
  applySecurityHeaders,
  checkDistributedRateLimit,
  getUserAgentHash,
  parseCookies,
} from './_lib/security.js';

const TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const SESSION_COOKIE_NAME = 'secretfess_session';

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

const LOCAL_REVOKED = new Map();
const LOCAL_USED_TOTP = new Map();

export function getAuthSecret() {
  const dedicated = (process.env.ADMIN_TOKEN_SECRET || '').trim();
  if (dedicated) return dedicated;

  // Never fall back to ADMIN_PASSWORD alone (prevents lower-privilege admin -> maintenance forgery).
  // In production, require dedicated ADMIN_TOKEN_SECRET (fail closed).
  if (process.env.VERCEL_ENV === 'production') {
    return '';
  }

  const maint = (process.env.MAINTENANCE_PASSWORD || '').trim();
  if (!maint) return '';
  return crypto
    .createHmac('sha256', 'secretfess-dev-kdf-v2')
    .update(`${maint}:${process.env.TELEGRAM_BOT_TOKEN || ''}`)
    .digest('hex');
}

export function extractSessionToken(req, explicitToken = '') {
  if (explicitToken && typeof explicitToken === 'string') return explicitToken.trim();
  const auth = req?.headers?.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookies = parseCookies(req);
  return cookies[SESSION_COOKIE_NAME] || '';
}

export function signToken(payloadObj) {
  const secret = getAuthSecret();
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(token, req = null) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const secret = getAuthSecret();
  if (!secret) return null;

  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!['admin', 'maintenance'].includes(parsed.role)) return null;
    if (req && parsed.ua && parsed.ua !== getUserAgentHash(req)) {
      return null;
    }
    if (parsed.jti && LOCAL_REVOKED.has(parsed.jti)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function verifyTokenAsync(token, req = null) {
  const resolvedToken = extractSessionToken(req, token);
  const parsed = verifyToken(resolvedToken, req);
  if (!parsed) return null;

  if (parsed.jti) {
    if (LOCAL_REVOKED.has(parsed.jti)) return null;
    const db = getDb();
    if (db) {
      try {
        const snap = await getDoc(doc(db, 'revoked_tokens', parsed.jti));
        if (snap.exists()) {
          LOCAL_REVOKED.set(parsed.jti, parsed.exp);
          return null;
        }
      } catch {
        // fail open to local revocation cache on transient Firestore hiccup
      }
    }
  }
  return parsed;
}

async function revokeTokenJti(jti, exp) {
  if (!jti) return;
  LOCAL_REVOKED.set(jti, exp || Date.now() + TOKEN_TTL_MS);
  const db = getDb();
  if (db) {
    try {
      await setDoc(doc(db, 'revoked_tokens', jti), {
        revokedAt: new Date().toISOString(),
        exp: exp || Date.now() + TOKEN_TTL_MS,
      });
    } catch {
      // ignore
    }
  }
}

function timingSafeCompare(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// RFC 6238 TOTP verification (optional MFA when ADMIN_TOTP_SECRET / MAINTENANCE_TOTP_SECRET is configured)
function base32ToBuffer(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = String(base32 || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of cleaned) {
    const val = alphabet.indexOf(ch);
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

export function verifyTotpCode(secretBase32, code, windowSteps = 1) {
  if (!secretBase32) return { valid: true, matchedStep: null };
  const cleanCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) return { valid: false, matchedStep: null };

  const key = base32ToBuffer(secretBase32);
  if (key.length === 0) return { valid: false, matchedStep: null };
  const currentStep = Math.floor(Date.now() / 30000);

  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const step = currentStep + offset;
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
    const expected = String(bin % 1000000).padStart(6, '0');
    if (timingSafeCompare(cleanCode, expected)) {
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false, matchedStep: null };
}

async function consumeTotpStep(role, step) {
  if (step === null || step === undefined) return true;
  const key = `totp_${role}_${step}`;
  const now = Date.now();
  if (LOCAL_USED_TOTP.has(key)) return false;

  const db = getDb();
  if (db) {
    try {
      const ref = doc(db, 'revoked_tokens', key);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        LOCAL_USED_TOTP.set(key, now + 120000);
        return false;
      }
      await setDoc(ref, {
        type: 'totp_used',
        revokedAt: new Date().toISOString(),
        exp: now + 120000,
      });
    } catch {
      // fall through to local map
    }
  }
  LOCAL_USED_TOTP.set(key, now + 120000);
  if (LOCAL_USED_TOTP.size > 500) {
    for (const [k, exp] of LOCAL_USED_TOTP.entries()) {
      if (now > exp) LOCAL_USED_TOTP.delete(k);
    }
  }
  return true;
}

function setSessionCookie(res, token, maxAgeSec) {
  const isProd = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/api',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isProd) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export default async function handler(req, res) {
  if (!applySecurityHeaders(req, res, 'POST,OPTIONS')) return;

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const adminPass = process.env.ADMIN_PASSWORD || '';
  const maintenancePass = process.env.MAINTENANCE_PASSWORD || '';

  if (!adminPass && !maintenancePass) {
    return res.status(503).json({
      ok: false,
      error: 'ADMIN_PASSWORD / MAINTENANCE_PASSWORD belum diatur di Environment Variables Vercel.'
    });
  }

  const { action, password, token, totpCode } = req.body || {};

  if (action === 'verify') {
    const verified = await verifyTokenAsync(token, req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Sesi tidak valid atau sudah habis.' });
    }
    return res.status(200).json({ ok: true, role: verified.role, exp: verified.exp });
  }

  if (action === 'logout') {
    const verified = await verifyTokenAsync(token, req);
    if (verified?.jti) {
      await revokeTokenJti(verified.jti, verified.exp);
    }
    setSessionCookie(res, '', 0);
    return res.status(200).json({ ok: true });
  }

  if (action === 'login') {
    // Distributed brute-force guard: max 5 login attempts per 15 minutes per IP hash
    const rl = await checkDistributedRateLimit(req, {
      bucket: 'admin_login',
      limit: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: `Terlalu banyak percobaan login. Coba lagi dalam ${Math.ceil(rl.retryAfterSec / 60)} menit.`
      });
    }

    if (!password || typeof password !== 'string' || password.length > 128) {
      return res.status(400).json({ ok: false, error: 'Masukkan kata sandi.' });
    }

    const input = password.trim();
    let matchedRole = null;

    if (maintenancePass && timingSafeCompare(input, maintenancePass.trim())) {
      matchedRole = 'maintenance';
    } else if (adminPass && timingSafeCompare(input, adminPass.trim())) {
      matchedRole = 'admin';
    }

    if (!matchedRole) {
      return res.status(401).json({ ok: false, error: 'Kata sandi salah.' });
    }

    // Optional MFA check if TOTP secret is configured for this role
    const totpSecret = matchedRole === 'maintenance'
      ? (process.env.MAINTENANCE_TOTP_SECRET || '')
      : (process.env.ADMIN_TOTP_SECRET || '');

    if (totpSecret) {
      const totpRes = verifyTotpCode(totpSecret, totpCode);
      if (!totpRes.valid) {
        return res.status(401).json({
          ok: false,
          mfaRequired: true,
          error: totpCode ? 'Kode MFA (6 digit) tidak valid.' : 'Masukkan kode MFA 6 digit dari Authenticator.',
        });
      }
      const fresh = await consumeTotpStep(matchedRole, totpRes.matchedStep);
      if (!fresh) {
        return res.status(401).json({
          ok: false,
          mfaRequired: true,
          error: 'Kode MFA ini sudah pernah dipakai. Tunggu kode baru (30 detik).',
        });
      }
    }

    if (!getAuthSecret()) {
      return res.status(503).json({
        ok: false,
        error: 'ADMIN_TOKEN_SECRET belum dikonfigurasi di Environment Variables Vercel.',
      });
    }

    const exp = Date.now() + TOKEN_TTL_MS;
    const jti = crypto.randomUUID();
    const signedToken = signToken({
      jti,
      role: matchedRole,
      ua: getUserAgentHash(req),
      iat: Date.now(),
      exp,
    });

    setSessionCookie(res, signedToken, Math.floor(TOKEN_TTL_MS / 1000));
    // HttpOnly cookie-only session: never echo raw signedToken into JSON body / JS storage
    return res.status(200).json({ ok: true, role: matchedRole, exp });
  }

  return res.status(400).json({ ok: false, error: 'Aksi tidak dikenal.' });
}
