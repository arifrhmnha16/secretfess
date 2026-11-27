import crypto from 'crypto';

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function getSecret() {
  return process.env.ADMIN_TOKEN_SECRET || process.env.ADMIN_PASSWORD || '';
}

function signToken(payloadObj) {
  const secret = getSecret();
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const secret = getSecret();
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
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const configuredPassword = process.env.ADMIN_PASSWORD;
  if (!configuredPassword) {
    return res.status(503).json({
      ok: false,
      error: 'ADMIN_PASSWORD belum diatur di Environment Variables Vercel.'
    });
  }

  const { action, password, token } = req.body || {};

  if (action === 'verify') {
    const verified = verifyToken(token);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Sesi admin tidak valid atau sudah habis.' });
    }
    return res.status(200).json({ ok: true, exp: verified.exp });
  }

  if (action === 'login') {
    if (!password || typeof password !== 'string') {
      return res.status(400).json({ ok: false, error: 'Masukkan kata sandi admin.' });
    }

    if (!timingSafeCompare(password.trim(), configuredPassword.trim())) {
      return res.status(401).json({ ok: false, error: 'Kata sandi salah.' });
    }

    const exp = Date.now() + TOKEN_TTL_MS;
    const signedToken = signToken({ role: 'admin', iat: Date.now(), exp });
    return res.status(200).json({ ok: true, token: signedToken, exp });
  }

  return res.status(400).json({ ok: false, error: 'Aksi tidak dikenal.' });
}
