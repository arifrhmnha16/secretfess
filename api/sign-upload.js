import crypto from 'crypto';
import { verifyTokenAsync } from './admin-auth.js';
import { applySecurityHeaders, checkDistributedRateLimit } from './_lib/security.js';

/**
 * Generates server-side Cloudinary Signed Upload parameters for authenticated admins.
 * Activates automatically when CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET are configured in Vercel.
 */
export default async function handler(req, res) {
  if (!applySecurityHeaders(req, res, 'POST,OPTIONS')) return;
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  const verified = await verifyTokenAsync('', req);
  if (!verified) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  const rl = await checkDistributedRateLimit(req, {
    bucket: 'sign_upload',
    limit: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Terlalu banyak permintaan upload.' });
  }

  const cloudName = process.env.VITE_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME || '';
  const apiKey = process.env.CLOUDINARY_API_KEY || '';
  const apiSecret = process.env.CLOUDINARY_API_SECRET || '';

  if (!cloudName || !apiKey || !apiSecret) {
    return res.status(200).json({
      ok: false,
      signedAvailable: false,
      message: 'CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET belum diatur; fallback ke unsigned preset.',
    });
  }

  const folder = 'secretfess_custom';
  const timestamp = Math.floor(Date.now() / 1000);
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  const signature = crypto
    .createHash('sha1')
    .update(`${paramsToSign}${apiSecret}`)
    .digest('hex');

  return res.status(200).json({
    ok: true,
    signedAvailable: true,
    cloudName,
    apiKey,
    timestamp,
    folder,
    signature,
  });
}
