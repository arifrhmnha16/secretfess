import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  applySecurityHeaders,
  checkDistributedRateLimit,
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

function hasRecentNotification(trackingCode) {
  if (!trackingCode) return false;
  const now = Date.now();
  for (const [k, ts] of recentNotifications.entries()) {
    if (now - ts > 60000) recentNotifications.delete(k);
  }
  const key = String(trackingCode).trim().toUpperCase();
  return recentNotifications.has(key);
}

function markRecentNotification(trackingCode) {
  if (!trackingCode) return;
  const key = String(trackingCode).trim().toUpperCase();
  recentNotifications.set(key, Date.now());
}

async function fetchTelegramWithTimeout(url, body, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isAllowedCloudinaryCardUrl(rawUrl) {
  if (!isSafeExternalUrl(rawUrl, ['res.cloudinary.com'])) return false;
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || process.env.VITE_CLOUDINARY_CLOUD_NAME || '').trim();
  if (!cloudName) return true;
  try {
    const parsed = new URL(String(rawUrl).trim());
    return parsed.pathname.startsWith(`/${cloudName}/image/upload/`);
  } catch {
    return false;
  }
}

export function buildServerTelegramMessage(sub) {
  const isSong = sub.type === 'songfess';
  const isNoToFrom =
    !isSong && (Boolean(sub.hideToFrom) || !String(sub.recipient || '').trim() || String(sub.recipient).trim() === '-');
  const typeLabel = isSong ? '<b>[NEW SONGFESS] 🎵</b>' : '<b>[NEW MENFESS] 💌</b>';
  const dateStr = new Date(sub.createdAt || Date.now()).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const safeCode = escapeHtml(sub.trackingCode);
  const safeRecipient = escapeHtml(sub.recipient);
  const safeSender = sub.isAnonymous ? '<i>Anonim</i>' : escapeHtml(sub.senderAlias || 'Anonim');
  const safeMessage = escapeHtml(sub.message);

  let text = `${typeLabel}\n\n`;
  text += `<b>Kode Tiket:</b> <code>#${safeCode}</code>\n`;
  text += `<b>Waktu:</b> ${escapeHtml(dateStr)} WIB\n`;
  if (!isNoToFrom) {
    text += `<b>Untuk:</b> ${safeRecipient}\n`;
    text += `<b>Dari:</b> ${safeSender}\n`;
  }
  text += `\n`;

  if (isSong && sub.songData) {
    text += `<b>Lagu:</b> ${escapeHtml(sub.songData.title)}\n`;
    text += `<b>Artis:</b> ${escapeHtml(sub.songData.artist)}\n`;
    if (sub.songData.formattedTimeRange) {
      text += `<b>Potongan Musik:</b> ${escapeHtml(sub.songData.formattedTimeRange)} (${Number(sub.songData.duration) || 45}s)\n`;
    }
    if (sub.songData.favoriteLyric) {
      text += `<b>Cuplikan Lirik:</b> <i>"${escapeHtml(sub.songData.favoriteLyric)}"</i>\n`;
    }
    text += `\n`;
  }

  text += `<b>Pesan Pengirim:</b>\n`;
  text += `<blockquote>${safeMessage}</blockquote>\n`;
  if (!isSong && Array.isArray(sub.cardImageUrls) && sub.cardImageUrls.length > 1) {
    text += `<b>Format IG:</b> 📑 ${sub.cardImageUrls.length} Slide (Auto Carousel)\n`;
  }
  text += `\n<i>Pilih aksi moderasi melalui tombol di bawah:</i>`;
  return text;
}

export function buildServerInlineKeyboard(cleanCode, type) {
  if (type === 'songfess') {
    return {
      inline_keyboard: [
        [
          { text: '✅ Sudah Tayang di Story', callback_data: `mod:posted:${cleanCode}` },
          { text: '❌ Tolak', callback_data: `mod:reject:${cleanCode}` },
        ],
      ],
    };
  }
  return {
    inline_keyboard: [
      [
        { text: '🚀 Post ke IG', callback_data: `mod:post_ig:${cleanCode}` },
        { text: '❌ Tolak', callback_data: `mod:reject:${cleanCode}` },
      ],
    ],
  };
}

export default async function handler(req, res) {
  if (!applySecurityHeaders(req, res, 'POST,OPTIONS')) return;

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  // Distributed per-IP spam / DDoS guard: max 6 submissions per 10 minutes per IP hash
  const rl = await checkDistributedRateLimit(req, { bucket: 'notify_telegram', limit: 6, windowMs: 10 * 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Terlalu banyak kiriman dari perangkat ini. Tunggu sebentar ya.' });
  }

  try {
    const botToken = process.env.TELEGRAM_BOT_TOKEN || process.env.VITE_TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID || process.env.VITE_TELEGRAM_CHAT_ID;

    if (!botToken || !chatId || botToken.includes('your_') || chatId.includes('your_')) {
      return res.status(500).json({ ok: false, error: 'Telegram credentials not configured on server' });
    }

    // Require valid submission object; untrusted client telegramPayload (text / parse_mode / reply_markup) is ignored
    const rawSub = req.body?.submission;
    const cleanCode = sanitizeTrackingCode(rawSub?.trackingCode);
    if (!cleanCode) {
      return res.status(400).json({ ok: false, error: 'Kode tiket tidak valid.' });
    }

    const isSongInput = rawSub?.type === 'songfess';
    const hideToFromInput =
      !isSongInput &&
      (Boolean(rawSub?.hideToFrom) || !String(rawSub?.recipient || '').trim() || String(rawSub?.recipient).trim() === '-');
    const recipientText = hideToFromInput
      ? '-'
      : String(rawSub?.recipient || '').trim().slice(0, 80);
    const messageText = String(rawSub?.message || '').trim().slice(0, 2000);
    if (!recipientText || !messageText) {
      return res.status(400).json({ ok: false, error: 'Data pengiriman tidak lengkap.' });
    }

    // Dedup check BEFORE Firestore write or Telegram send (only marked AFTER Telegram actually succeeds)
    if (hasRecentNotification(cleanCode)) {
      return res.status(200).json({ ok: true, deduplicated: true });
    }

    const safeCardUrl = isAllowedCloudinaryCardUrl(rawSub?.cardImageUrl)
      ? String(rawSub.cardImageUrl).trim()
      : '';
    const safeCardUrls = Array.isArray(rawSub?.cardImageUrls)
      ? rawSub.cardImageUrls
          .filter((u) => isAllowedCloudinaryCardUrl(u))
          .slice(0, 10)
      : [];

    const sanitizedSubmission = {
      trackingCode: cleanCode,
      type: isSongInput ? 'songfess' : 'menfess',
      recipient: recipientText,
      senderAlias: (hideToFromInput || rawSub?.isAnonymous) ? 'Anonim' : String(rawSub?.senderAlias || 'Anonim').trim().slice(0, 60),
      isAnonymous: hideToFromInput ? true : Boolean(rawSub?.isAnonymous),
      hideToFrom: hideToFromInput,
      category: 'general',
      message: messageText,
      theme: String(rawSub?.theme || 'maroon_cream').slice(0, 32),
      status: 'PENDING', // ALWAYS forced server-side
      telegramNotified: false, // Marked true ONLY after Telegram API confirms delivery
      ...(safeCardUrl ? { cardImageUrl: safeCardUrl } : {}),
      ...(safeCardUrls.length > 0 ? { cardImageUrls: safeCardUrls } : {}),
      ...(rawSub?.songData && typeof rawSub.songData === 'object'
        ? {
            songData: {
              title: String(rawSub.songData.title || '').slice(0, 120),
              artist: String(rawSub.songData.artist || '').slice(0, 100),
              duration: Number(rawSub.songData.duration) || 45,
              formattedTimeRange: String(rawSub.songData.formattedTimeRange || '').slice(0, 60),
              ...(rawSub.songData.note
                ? { note: String(rawSub.songData.note).trim().slice(0, 120) }
                : {}),
              ...(rawSub.songData.favoriteLyric
                ? { favoriteLyric: String(rawSub.songData.favoriteLyric).trim().slice(0, 180) }
                : {}),
              ...(Number.isFinite(Number(rawSub.songData.startTime))
                ? { startTime: Math.max(0, Math.floor(Number(rawSub.songData.startTime))) }
                : {}),
              ...(Number.isFinite(Number(rawSub.songData.endTime))
                ? { endTime: Math.max(0, Math.floor(Number(rawSub.songData.endTime))) }
                : {}),
              ...(isSafeExternalUrl(rawSub.songData.albumArtUrl, ['mzstatic.com', 'res.cloudinary.com'])
                ? { albumArtUrl: rawSub.songData.albumArtUrl }
                : {}),
              ...(isSafeExternalUrl(rawSub.songData.previewUrl, ['itunes.apple.com', 'mzstatic.com'])
                ? { previewUrl: rawSub.songData.previewUrl }
                : {}),
              ...(typeof rawSub.songData.youtubeVideoId === 'string' &&
              /^[A-Za-z0-9_-]{11}$/.test(rawSub.songData.youtubeVideoId)
                ? { youtubeVideoId: rawSub.songData.youtubeVideoId }
                : {}),
            },
          }
        : {}),
      createdAt: typeof rawSub?.createdAt === 'string' ? rawSub.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Create-only / anti-overwrite guard: NEVER overwrite existing submission content or reset moderation status.
    // IMPORTANT: Do NOT set telegramNotified=true before Telegram API confirms delivery — otherwise a
    // transient network hiccup or VPS->Vercel failover causes a 409 and permanently drops the notification.
    let effectiveSubmission = sanitizedSubmission;
    const subRef = doc(db, 'submissions', cleanCode);
    try {
      const existingSnap = await getDoc(subRef);
      if (existingSnap.exists()) {
        const existing = existingSnap.data() || {};
        // Reject attempts to overwrite or re-notify already moderated / already notified submissions
        if (existing.status !== 'PENDING' || existing.telegramNotified === true) {
          return res.status(409).json({ ok: false, error: 'Kode tiket sudah diproses.' });
        }
        // Use authoritative stored submission fields
        effectiveSubmission = {
          ...existing,
          trackingCode: cleanCode,
          type: existing.type === 'songfess' ? 'songfess' : 'menfess',
          cardImageUrl: isAllowedCloudinaryCardUrl(existing.cardImageUrl) ? existing.cardImageUrl : safeCardUrl,
          cardImageUrls: Array.isArray(existing.cardImageUrls)
            ? existing.cardImageUrls.filter((u) => isAllowedCloudinaryCardUrl(u)).slice(0, 10)
            : safeCardUrls,
        };
      } else {
        await setDoc(subRef, sanitizedSubmission);
      }
    } catch (dbErr) {
      console.warn('[notify-telegram Firestore backup warning]:', dbErr.message);
    }

    const serverText = buildServerTelegramMessage(effectiveSubmission);
    const serverMarkup = buildServerInlineKeyboard(cleanCode, effectiveSubmission.type);

    const rawChatIds = Array.from(new Set(String(chatId).split(',').map((s) => s.trim()).filter(Boolean)));
    const threadId = process.env.TELEGRAM_THREAD_ID ? Number(process.env.TELEGRAM_THREAD_ID) : undefined;
    const isSong = effectiveSubmission.type === 'songfess' || Boolean(effectiveSubmission.songData);
    const songCardUrl = isSong && isAllowedCloudinaryCardUrl(effectiveSubmission.cardImageUrl)
      ? effectiveSubmission.cardImageUrl
      : '';

    let anySuccess = false;
    let lastMessageId = null;

    for (const targetChatId of rawChatIds) {
      let data = { ok: false };

      if (songCardUrl) {
        const photoBody = {
          chat_id: targetChatId,
          photo: songCardUrl,
          caption: serverText.slice(0, 1020),
          parse_mode: 'HTML',
          reply_markup: serverMarkup,
          ...(threadId && !Number.isNaN(threadId) ? { message_thread_id: threadId } : {})
        };
        try {
          data = await fetchTelegramWithTimeout(`https://api.telegram.org/bot${botToken}/sendPhoto`, photoBody, 7500);
        } catch (photoErr) {
          console.warn('[notify-telegram] sendPhoto error:', photoErr?.message || photoErr);
        }

        if (!data.ok) {
          console.warn('[notify-telegram] sendPhoto failed, falling back to sendMessage:', data.description);
        }
      }

      if (!data.ok) {
        const sendBody = {
          chat_id: targetChatId,
          text: serverText,
          parse_mode: 'HTML',
          reply_markup: serverMarkup,
          ...(threadId && !Number.isNaN(threadId) ? { message_thread_id: threadId } : {})
        };

        try {
          data = await fetchTelegramWithTimeout(`https://api.telegram.org/bot${botToken}/sendMessage`, sendBody, 7500);
        } catch (msgErr) {
          console.error('[notify-telegram] sendMessage error:', msgErr?.message || msgErr);
        }

        if (!data.ok && /parse entities/i.test(data.description || '')) {
          console.warn('[notify-telegram] HTML parse failed, retrying without parse_mode:', data.description);
          const plainBody = {
            chat_id: targetChatId,
            text: serverText.replace(/<[^>]+>/g, ''),
            reply_markup: serverMarkup,
            ...(threadId && !Number.isNaN(threadId) ? { message_thread_id: threadId } : {})
          };
          try {
            data = await fetchTelegramWithTimeout(`https://api.telegram.org/bot${botToken}/sendMessage`, plainBody, 7500);
          } catch (retryErr) {
            console.error('[notify-telegram] plain retry error:', retryErr?.message || retryErr);
          }
        }
      }

      if (data.ok) {
        anySuccess = true;
        if (data.result?.message_id) lastMessageId = data.result.message_id;
      } else {
        console.error('[notify-telegram] Telegram send failed:', data.description || 'unknown error');
      }
    }

    // Project minimal safe response ONLY — NEVER leak raw Telegram JSON (result.chat.id, chat.title, etc.)
    if (!anySuccess) {
      return res.status(502).json({ ok: false, error: 'Gagal mengirim notifikasi ke server moderasi.' });
    }

    // Mark delivered in dedup cache & Firestore ONLY AFTER Telegram actually confirmed delivery
    markRecentNotification(cleanCode);
    try {
      await updateDoc(subRef, { telegramNotified: true, updatedAt: new Date().toISOString() });
    } catch (markErr) {
      console.warn('[notify-telegram mark notified warning]:', markErr?.message || markErr);
    }

    return res.status(200).json({ ok: true, messageId: lastMessageId });
  } catch (err) {
    console.error('[API notify-telegram error]:', err?.message || err);
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
}
