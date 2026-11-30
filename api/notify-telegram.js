import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, setDoc } from 'firebase/firestore';
import {
  applySecurityHeaders,
  checkRateLimit,
  isSafeExternalUrl,
  sanitizeTrackingCode,
} from './_lib/security.js';

// Initialize Firebase SDK for server-side backup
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

// In-memory dedup map to prevent duplicate Telegram notifications on rapid retries (60s TTL)
const recentNotifications = new Map();

function isDuplicateNotification(trackingCode) {
  if (!trackingCode) return false;
  const now = Date.now();
  for (const [k, ts] of recentNotifications.entries()) {
    if (now - ts > 60000) recentNotifications.delete(k);
  }
  const key = String(trackingCode).trim().toUpperCase();
  if (recentNotifications.has(key)) return true;
  recentNotifications.set(key, now);
  return false;
}

export default async function handler(req, res) {
  if (!applySecurityHeaders(req, res, 'POST,OPTIONS')) return;

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Per-IP spam / DDoS guard: max 6 submissions per 10 minutes per IP
  const rl = checkRateLimit(req, { bucket: 'notify_telegram', limit: 6, windowMs: 10 * 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ error: 'Terlalu banyak kiriman dari perangkat ini. Tunggu sebentar ya.' });
  }

  try {
    const botToken = process.env.TELEGRAM_BOT_TOKEN || process.env.VITE_TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID || process.env.VITE_TELEGRAM_CHAT_ID;

    if (!botToken || !chatId || botToken.includes('your_') || chatId.includes('your_')) {
      return res.status(500).json({ error: 'Telegram credentials not configured on server' });
    }

    const payload = req.body?.telegramPayload;
    if (!payload || !payload.text || String(payload.text).length > 4000) {
      return res.status(400).json({ error: 'Invalid telegramPayload' });
    }

    // Server-side backup: Strictly allowlist fields & ALWAYS force status = 'PENDING' (prevents IDOR & mass-assignment)
    const rawSub = req.body?.submission;
    const cleanCode = sanitizeTrackingCode(rawSub?.trackingCode);
    const safeCardUrl = isSafeExternalUrl(rawSub?.cardImageUrl, ['res.cloudinary.com'])
      ? String(rawSub.cardImageUrl).trim()
      : '';
    const safeCardUrls = Array.isArray(rawSub?.cardImageUrls)
      ? rawSub.cardImageUrls
          .filter((u) => isSafeExternalUrl(u, ['res.cloudinary.com']))
          .slice(0, 10)
      : [];

    if (cleanCode) {
      try {
        const sanitizedSubmission = {
          trackingCode: cleanCode,
          type: rawSub?.type === 'songfess' ? 'songfess' : 'menfess',
          recipient: String(rawSub?.recipient || '').slice(0, 80),
          senderAlias: rawSub?.isAnonymous ? 'Anonim' : String(rawSub?.senderAlias || 'Anonim').slice(0, 60),
          isAnonymous: Boolean(rawSub?.isAnonymous),
          category: 'general',
          message: String(rawSub?.message || '').slice(0, 2000),
          theme: String(rawSub?.theme || 'maroon_cream').slice(0, 32),
          status: 'PENDING', // ALWAYS forced server-side
          ...(safeCardUrl ? { cardImageUrl: safeCardUrl } : {}),
          ...(safeCardUrls.length > 0 ? { cardImageUrls: safeCardUrls } : {}),
          ...(rawSub?.songData && typeof rawSub.songData === 'object'
            ? {
                songData: {
                  title: String(rawSub.songData.title || '').slice(0, 120),
                  artist: String(rawSub.songData.artist || '').slice(0, 100),
                  duration: Number(rawSub.songData.duration) || 15,
                  formattedTimeRange: String(rawSub.songData.formattedTimeRange || '').slice(0, 60),
                  ...(isSafeExternalUrl(rawSub.songData.albumArtUrl, ['mzstatic.com', 'res.cloudinary.com'])
                    ? { albumArtUrl: rawSub.songData.albumArtUrl }
                    : {}),
                },
              }
            : {}),
          createdAt: typeof rawSub?.createdAt === 'string' ? rawSub.createdAt : new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        await setDoc(doc(db, 'submissions', cleanCode), sanitizedSubmission, { merge: true });
      } catch (dbErr) {
        console.warn('[notify-telegram Firestore backup warning]:', dbErr.message);
      }
    }

    const rawChatIds = Array.from(new Set(String(chatId).split(',').map((s) => s.trim()).filter(Boolean)));
    const threadId = process.env.TELEGRAM_THREAD_ID ? Number(process.env.TELEGRAM_THREAD_ID) : undefined;
    const sub = rawSub;

    if (cleanCode && isDuplicateNotification(cleanCode)) {
      return res.status(200).json({ ok: true, deduplicated: true });
    }

    const isSong = sub?.type === 'songfess' || Boolean(sub?.songData);
    const songCardUrl = isSong && safeCardUrl ? safeCardUrl : '';

    let lastStatus = 200;
    let lastData = { ok: false };

    for (const targetChatId of rawChatIds) {
      let telegramRes = null;
      let data = { ok: false };

      // Untuk Songfess: langsung kirim FOTO kartu 9:16 HD ke grup biar admin tinggal Save -> Upload Story -> Klik Sudah Tayang
      if (songCardUrl) {
        const photoBody = {
          chat_id: targetChatId,
          photo: songCardUrl,
          caption: String(payload.text).slice(0, 1020),
          parse_mode: payload.parse_mode || 'HTML',
          reply_markup: payload.reply_markup,
          ...(threadId && !Number.isNaN(threadId) ? { message_thread_id: threadId } : {})
        };
        telegramRes = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(photoBody)
        });
        data = await telegramRes.json();

        if (!data.ok) {
          console.warn('[notify-telegram] sendPhoto failed, falling back to sendMessage:', data.description);
        }
      }

      // Kirim pesan teks (untuk Menfess, atau fallback jika sendPhoto gagal)
      if (!data.ok) {
        const sendBody = {
          chat_id: targetChatId,
          text: payload.text,
          parse_mode: payload.parse_mode || 'HTML',
          reply_markup: payload.reply_markup,
          ...(threadId && !Number.isNaN(threadId) ? { message_thread_id: threadId } : {})
        };

        telegramRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sendBody)
        });
        data = await telegramRes.json();

        // Fallback plain text jika HTML entity parsing ditolak
        if (!data.ok && /parse entities/i.test(data.description || '')) {
          console.warn('[notify-telegram] HTML parse failed, retrying without parse_mode:', data.description);
          const plainBody = {
            chat_id: targetChatId,
            text: String(payload.text).replace(/<[^>]+>/g, ''),
            reply_markup: payload.reply_markup,
            ...(threadId && !Number.isNaN(threadId) ? { message_thread_id: threadId } : {})
          };
          telegramRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(plainBody)
          });
          data = await telegramRes.json();
        }
      }

      if (!data.ok) {
        console.error(`[notify-telegram] Failed sending to ${targetChatId}:`, data);
      }
      lastStatus = telegramRes ? telegramRes.status : 500;
      lastData = data;
    }

    return res.status(lastStatus).json(lastData);
  } catch (err) {
    console.error('[API notify-telegram error]:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
