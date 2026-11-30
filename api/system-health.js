import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, collection, getDocs, doc, getDoc } from 'firebase/firestore';
import { verifyToken } from './admin-auth.js';
import { applySecurityHeaders, isSafeExternalUrl } from './_lib/security.js';

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const db = getFirestore(app);

async function checkDatabase() {
  const start = Date.now();
  try {
    const [sessionSnap, subsSnap] = await Promise.all([
      getDoc(doc(db, 'config', 'session')),
      getDocs(collection(db, 'submissions'))
    ]);
    const latencyMs = Date.now() - start;

    let pending = 0;
    let posted = 0;
    let rejected = 0;
    subsSnap.forEach((d) => {
      const st = d.data()?.status;
      if (st === 'PENDING') pending++;
      else if (st === 'POSTED') posted++;
      else if (st === 'REJECTED') rejected++;
    });

    return {
      status: latencyMs > 1200 ? 'degraded' : 'healthy',
      latencyMs,
      projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'unknown',
      sessionDocExists: sessionSnap.exists(),
      totalDocs: subsSnap.size,
      breakdown: { pending, posted, rejected }
    };
  } catch (err) {
    return {
      status: 'error',
      latencyMs: Date.now() - start,
      projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'unknown',
      error: err?.message || 'Firestore connection failed'
    };
  }
}

async function checkVpsAndRuntime() {
  const mem = process.memoryUsage();
  const runtime = {
    nodeVersion: process.version,
    platform: process.platform,
    region: process.env.VERCEL_REGION || 'local',
    environment: process.env.VERCEL_ENV || 'development',
    uptimeSec: Math.round(process.uptime()),
    memoryMb: {
      rss: Math.round(mem.rss / 1024 / 1024),
      heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
      heapTotal: Math.round(mem.heapTotal / 1024 / 1024)
    }
  };

  const vpsUrl = (process.env.VPS_HEALTH_URL || '').trim();
  if (!vpsUrl) {
    return {
      status: 'healthy',
      mode: 'Vercel Serverless',
      runtime,
      vps: { configured: false, message: 'Tidak pakai VPS eksternal (jalan di Vercel Serverless). Set VPS_HEALTH_URL jika ada VPS.' }
    };
  }

  if (!isSafeExternalUrl(vpsUrl)) {
    return {
      status: 'error',
      mode: 'Vercel + VPS',
      runtime,
      vps: { configured: true, error: 'VPS_HEALTH_URL ditolak (harus HTTPS publik, bukan localhost/IP privat).' }
    };
  }

  const start = Date.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(vpsUrl, { method: 'GET', signal: controller.signal });
    clearTimeout(timeout);
    const latencyMs = Date.now() - start;

    return {
      status: res.ok ? (latencyMs > 1500 ? 'degraded' : 'healthy') : 'error',
      mode: 'Vercel + VPS',
      runtime,
      vps: {
        configured: true,
        url: vpsUrl,
        httpStatus: res.status,
        latencyMs,
        ok: res.ok
      }
    };
  } catch (err) {
    return {
      status: 'error',
      mode: 'Vercel + VPS',
      runtime,
      vps: {
        configured: true,
        url: vpsUrl,
        ok: false,
        latencyMs: Date.now() - start,
        error: err?.message || 'VPS tidak merespon'
      }
    };
  }
}

async function checkTelegram() {
  const token = process.env.TELEGRAM_BOT_TOKEN || process.env.VITE_TELEGRAM_BOT_TOKEN;
  if (!token || token.includes('your_')) {
    return { status: 'error', error: 'TELEGRAM_BOT_TOKEN belum diatur.' };
  }

  const start = Date.now();
  try {
    const [meRes, hookRes] = await Promise.all([
      fetch(`https://api.telegram.org/bot${token}/getMe`),
      fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`)
    ]);
    const [meData, hookData] = await Promise.all([meRes.json(), hookRes.json()]);
    const latencyMs = Date.now() - start;

    if (!meData?.ok) {
      return { status: 'error', latencyMs, error: meData?.description || 'Token bot tidak valid.' };
    }

    const hook = hookData?.result || {};
    const hasHookError = Boolean(hook.last_error_message);
    return {
      status: hasHookError ? 'degraded' : 'healthy',
      latencyMs,
      botUsername: meData.result?.username ? `@${meData.result.username}` : 'unknown',
      webhookUrl: hook.url || '(belum diset)',
      pendingUpdates: hook.pending_update_count || 0,
      lastError: hook.last_error_message || null
    };
  } catch (err) {
    return { status: 'error', latencyMs: Date.now() - start, error: err?.message || 'Gagal konek ke Telegram API' };
  }
}

async function checkInstagram() {
  const igUserId = process.env.IG_USER_ID;
  const igToken = process.env.IG_ACCESS_TOKEN;
  if (!igUserId || !igToken || igUserId.includes('your_') || igToken.includes('your_')) {
    return { status: 'warn', error: 'IG_USER_ID atau IG_ACCESS_TOKEN belum diatur.' };
  }

  const version = process.env.IG_GRAPH_VERSION || 'v21.0';
  const start = Date.now();
  try {
    const res = await fetch(
      `https://graph.facebook.com/${version}/${igUserId}?fields=id,username&access_token=${encodeURIComponent(igToken)}`
    );
    const data = await res.json();
    const latencyMs = Date.now() - start;

    if (!res.ok || data?.error) {
      return {
        status: 'error',
        latencyMs,
        error: data?.error?.message || `HTTP ${res.status}`
      };
    }

    return {
      status: 'healthy',
      latencyMs,
      username: data.username ? `@${data.username}` : igUserId
    };
  } catch (err) {
    return { status: 'error', latencyMs: Date.now() - start, error: err?.message || 'Gagal konek ke Meta Graph API' };
  }
}

function buildSecurityAudit(dbCheck, igCheck) {
  const checks = [];

  const adminPass = process.env.ADMIN_PASSWORD || '';
  if (!adminPass) {
    checks.push({
      id: 'admin-pass',
      title: 'Kata Sandi Admin',
      severity: 'critical',
      detail: 'ADMIN_PASSWORD belum diatur di server.',
      fix: 'Tambahkan ADMIN_PASSWORD minimal 12 karakter di Vercel Environment Variables.'
    });
  } else if (adminPass.length < 10 || adminPass.toLowerCase().includes('himase2026')) {
    checks.push({
      id: 'admin-pass',
      title: 'Kekuatan Kata Sandi Admin',
      severity: 'warn',
      detail: 'ADMIN_PASSWORD terlalu pendek atau masih memakai pola default.',
      fix: 'Ganti ke kombinasi huruf besar, kecil, angka, & simbol (min. 12 karakter).'
    });
  } else {
    checks.push({
      id: 'admin-pass',
      title: 'Kata Sandi Admin',
      severity: 'pass',
      detail: `Terkonfigurasi kuat (${adminPass.length} karakter, server-side only).`
    });
  }

  const maintPass = process.env.MAINTENANCE_PASSWORD || '';
  if (!maintPass) {
    checks.push({
      id: 'maint-pass',
      title: 'Kata Sandi Role Maintenance',
      severity: 'warn',
      detail: 'MAINTENANCE_PASSWORD belum diatur.',
      fix: 'Set MAINTENANCE_PASSWORD yang berbeda dari ADMIN_PASSWORD di Vercel.'
    });
  } else if (maintPass === adminPass) {
    checks.push({
      id: 'maint-pass',
      title: 'Pemisahan Role Admin & Maintenance',
      severity: 'warn',
      detail: 'MAINTENANCE_PASSWORD sama persis dengan ADMIN_PASSWORD.',
      fix: 'Gunakan kata sandi berbeda untuk masing-masing role.'
    });
  } else {
    checks.push({
      id: 'maint-pass',
      title: 'Pemisahan Role Admin & Maintenance',
      severity: 'pass',
      detail: 'Role Maintenance terpisah dengan kata sandi khusus.'
    });
  }

  const tokenSecret = process.env.ADMIN_TOKEN_SECRET || '';
  if (!tokenSecret || tokenSecret.length < 24) {
    checks.push({
      id: 'hmac-secret',
      title: 'Kunci Enkripsi Sesi (HMAC)',
      severity: 'warn',
      detail: 'ADMIN_TOKEN_SECRET belum diisi atau kurang dari 24 karakter.',
      fix: 'Set ADMIN_TOKEN_SECRET dengan string acak minimal 32 karakter.'
    });
  } else {
    checks.push({
      id: 'hmac-secret',
      title: 'Kunci Enkripsi Sesi (HMAC)',
      severity: 'pass',
      detail: 'Token sesi ditandatangani HMAC-SHA256 dengan secret kuat.'
    });
  }

  // Client-exposed secret leak check
  if (process.env.VITE_TELEGRAM_BOT_TOKEN) {
    checks.push({
      id: 'vite-tg-leak',
      title: 'Kebocoran Token Telegram ke Frontend',
      severity: 'critical',
      detail: 'VITE_TELEGRAM_BOT_TOKEN masih aktif — variabel berawalan VITE_ ikut ter-bundle ke JS publik!',
      fix: 'Pindahkan ke TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID (tanpa prefix VITE_), lalu hapus versi VITE_ di Vercel.'
    });
  } else {
    checks.push({
      id: 'vite-tg-leak',
      title: 'Isolasi Token Telegram',
      severity: 'pass',
      detail: 'Tidak ada token Telegram yang terekspos ke bundle frontend.'
    });
  }

  if (igCheck.status === 'healthy') {
    checks.push({
      id: 'ig-token',
      title: 'Token Instagram Graph API',
      severity: 'pass',
      detail: `Aktif & valid untuk akun ${igCheck.username}.`
    });
  } else {
    checks.push({
      id: 'ig-token',
      title: 'Token Instagram Graph API',
      severity: 'warn',
      detail: igCheck.error || 'Token IG bermasalah / kadaluarsa.',
      fix: 'Perbarui IG_ACCESS_TOKEN di Vercel dengan Long-Lived / System User Token.'
    });
  }

  if (dbCheck.status === 'error') {
    checks.push({
      id: 'db-conn',
      title: 'Koneksi & Akses Firestore',
      severity: 'critical',
      detail: dbCheck.error || 'Firestore gagal diakses.',
      fix: 'Cek Firebase API key & Firestore Security Rules di Firebase Console.'
    });
  } else {
    checks.push({
      id: 'db-conn',
      title: 'Koneksi Firestore',
      severity: 'pass',
      detail: `Tersambung normal (${dbCheck.latencyMs}ms).`
    });
  }

  const penalty = checks.reduce((acc, c) => {
    if (c.severity === 'critical') return acc + 25;
    if (c.severity === 'warn') return acc + 10;
    return acc;
  }, 0);

  return {
    score: Math.max(0, 100 - penalty),
    checks
  };
}

export default async function handler(req, res) {
  if (!applySecurityHeaders(req, res, 'GET,OPTIONS')) return;

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const verified = verifyToken(token, req);

  if (!verified) {
    return res.status(401).json({ ok: false, error: 'Unauthorized: token tidak valid.' });
  }

  if (verified.role !== 'maintenance') {
    return res.status(403).json({ ok: false, error: 'Forbidden: khusus role Maintenance.' });
  }

  const [database, server, telegram, instagram] = await Promise.all([
    checkDatabase(),
    checkVpsAndRuntime(),
    checkTelegram(),
    checkInstagram()
  ]);

  const security = buildSecurityAudit(database, instagram);

  return res.status(200).json({
    ok: true,
    checkedAt: new Date().toISOString(),
    database,
    server,
    integrations: {
      telegram,
      instagram,
      cloudinary: {
        status: process.env.VITE_CLOUDINARY_CLOUD_NAME ? 'healthy' : 'warn',
        cloudName: process.env.VITE_CLOUDINARY_CLOUD_NAME || '(belum diset)'
      }
    },
    security
  });
}
