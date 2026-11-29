import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, setDoc } from 'firebase/firestore';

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
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const botToken = process.env.TELEGRAM_BOT_TOKEN || process.env.VITE_TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID || process.env.VITE_TELEGRAM_CHAT_ID;

    if (!botToken || !chatId || botToken.includes('your_') || chatId.includes('your_')) {
      return res.status(500).json({ error: 'Telegram credentials not configured on server' });
    }

    const payload = req.body?.telegramPayload;
    if (!payload || !payload.text) {
      return res.status(400).json({ error: 'Missing telegramPayload' });
    }

    // Server-side backup: Save submission to Firestore directly in case client-side failed
    if (req.body?.submission?.trackingCode) {
      try {
        const sub = req.body.submission;
        const cleanCode = sub.trackingCode.trim().toUpperCase().replace(/^#/, '');
        await setDoc(doc(db, 'submissions', cleanCode), {
          ...sub,
          trackingCode: cleanCode,
          updatedAt: new Date().toISOString()
        }, { merge: true });
        console.log(`[notify-telegram] Backup saved #${cleanCode} to Firestore`);
      } catch (dbErr) {
        console.warn('[notify-telegram Firestore backup warning]:', dbErr.message);
      }
    }

    const rawChatIds = Array.from(new Set(String(chatId).split(',').map((s) => s.trim()).filter(Boolean)));
    const threadId = process.env.TELEGRAM_THREAD_ID ? Number(process.env.TELEGRAM_THREAD_ID) : undefined;
    const sub = req.body?.submission;

    if (sub?.trackingCode && isDuplicateNotification(sub.trackingCode)) {
      return res.status(200).json({ ok: true, deduplicated: true });
    }

    const isSong = sub?.type === 'songfess' || Boolean(sub?.songData);
    const songCardUrl = isSong && sub?.cardImageUrl ? String(sub.cardImageUrl).trim() : '';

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
