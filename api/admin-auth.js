import crypto from 'crypto';
import { applySecurityHeaders, checkRateLimit, getUserAgentHash } from './_lib/security.js';

const TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

export function getAuthSecret() {
  return (
    process.env.ADMIN_TOKEN_SECRET ||
    process.env.MAINTENANCE_PASSWORD ||
    process.env.ADMIN_PASSWORD ||
    ''
  );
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
    // Session hijacking guard: bind token to User-Agent fingerprint when req is provided
    if (req && parsed.ua && parsed.ua !== getUserAgentHash(req)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function timingSafeCompare(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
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

  const { action, password, token } = req.body || {};

  if (action === 'verify') {
    const verified = verifyToken(token, req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Sesi tidak valid atau sudah habis.' });
    }
    return res.status(200).json({ ok: true, role: verified.role, exp: verified.exp });
  }

  if (action === 'login') {
    // Brute-force guard: max 5 login attempts per 15 minutes per IP
    const rl = checkRateLimit(req, { bucket: 'admin_login', limit: 5, windowMs: 15 * 60 * 1000 });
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

    // Check maintenance first so maintenance password always grants maintenance role
    if (maintenancePass && timingSafeCompare(input, maintenancePass.trim())) {
      matchedRole = 'maintenance';
    } else if (adminPass && timingSafeCompare(input, adminPass.trim())) {
      matchedRole = 'admin';
    }

    if (!matchedRole) {
      return res.status(401).json({ ok: false, error: 'Kata sandi salah.' });
    }

    const exp = Date.now() + TOKEN_TTL_MS;
    const signedToken = signToken({
      role: matchedRole,
      ua: getUserAgentHash(req),
      iat: Date.now(),
      exp
    });
    return res.status(200).json({ ok: true, role: matchedRole, token: signedToken, exp });
  }

  return res.status(400).json({ ok: false, error: 'Aksi tidak dikenal.' });
}
