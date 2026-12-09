import { initializeApp, getApps } from 'firebase/app';
import { 
  getFirestore, 
  collection, 
  getDocs, 
  doc, 
  getDoc, 
  setDoc, 
  updateDoc, 
  runTransaction,
  query, 
  where, 
  orderBy, 
  limit 
} from 'firebase/firestore';
import {
  listScheduledPosts,
  getScheduledPost,
  removeScheduledPost,
  executePublishScheduledPost,
  summarizeMediaItems,
  formatWibDateTime,
  escapeHtml as escapeSchedHtml,
} from './_lib/ig-scheduler.js';
import { sanitizeTrackingCode, timingSafeEqualStr } from './_lib/security.js';

const ADMIN_ROUTE_PATH = (process.env.VITE_ADMIN_PATH || '/ruang-kendali-himase26').trim();
const ADMIN_BASE_URL = `https://secretfess.my.id${ADMIN_ROUTE_PATH.startsWith('/') ? ADMIN_ROUTE_PATH : `/${ADMIN_ROUTE_PATH}`}`;

// Initialize Firebase SDK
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

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || process.env.VITE_TELEGRAM_BOT_TOKEN;
const TELEGRAM_API_URL = `https://api.telegram.org/bot${BOT_TOKEN}`;

// Telegram API Helper Functions
async function callTelegram(method, body) {
  try {
    const res = await fetch(`${TELEGRAM_API_URL}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return await res.json();
  } catch (err) {
    console.error(`[Telegram Webhook Error: ${method}]`, err);
    return null;
  }
}

async function sendChatAction(chatId, action = 'typing') {
  return callTelegram('sendChatAction', {
    chat_id: chatId,
    action: action
  });
}

async function answerCallbackQuery(callbackQueryId, text, showAlert = false) {
  return callTelegram('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text: text || '',
    show_alert: showAlert
  });
}

async function sendMessage(chatId, text, replyMarkup, replyToMessageId) {
  return callTelegram('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(replyToMessageId ? { reply_parameters: { message_id: replyToMessageId } } : {}),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}

async function sendPhoto(chatId, photoUrl, caption, replyMarkup, replyToMessageId) {
  return callTelegram('sendPhoto', {
    chat_id: chatId,
    photo: photoUrl,
    caption: caption || '',
    parse_mode: 'HTML',
    ...(replyToMessageId ? { reply_parameters: { message_id: replyToMessageId } } : {}),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}

async function editMessageText(chatId, messageId, text, replyMarkup) {
  return callTelegram('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}

async function editMessageCaption(chatId, messageId, caption, replyMarkup) {
  return callTelegram('editMessageCaption', {
    chat_id: chatId,
    message_id: messageId,
    caption: String(caption || '').slice(0, 1020),
    parse_mode: 'HTML',
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}

async function editMessageOrCaption(chatId, message, newText, replyMarkup) {
  if (!chatId || !message?.message_id) return null;
  if (message.photo && message.photo.length > 0) {
    return editMessageCaption(chatId, message.message_id, newText, replyMarkup);
  }
  return editMessageText(chatId, message.message_id, newText, replyMarkup);
}

async function deleteMessage(chatId, messageId) {
  if (!chatId || !messageId) return null;
  return callTelegram('deleteMessage', {
    chat_id: chatId,
    message_id: messageId
  });
}

// =========================================================================
// INSTAGRAM GRAPH API HELPERS (AUTO-POST FEED 4:5)
// =========================================================================
const IG_GRAPH_VERSION = process.env.IG_GRAPH_VERSION || 'v21.0';

function buildInstagramImageUrl(rawUrl, ratio = '3:4') {
  const url = (rawUrl || process.env.IG_DEFAULT_IMAGE_URL || '').trim();
  if (!url) return '';

  // Instagram Graph API membutuhkan JPEG. Default 3:4 (1080x1440) sesuai grid IG terbaru,
  // dengan fallback 4:5 (1080x1350) jika API Meta menolak 3:4.
  const dim = ratio === '4:5' ? 'w_1080,h_1350' : 'w_1080,h_1440';
  if (url.includes('res.cloudinary.com') && url.includes('/image/upload/')) {
    const marker = '/image/upload/';
    const idx = url.indexOf(marker);
    const prefix = url.slice(0, idx + marker.length);
    const rest = url.slice(idx + marker.length);
    if (!rest.startsWith('f_jpg,')) {
      return `${prefix}f_jpg,q_90,${dim},c_pad,b_rgb:FAF7F2/${rest}`;
    }
  }

  return url;
}

function isNoToFromSubmission(item) {
  return (
    item?.type !== 'songfess' &&
    (Boolean(item?.hideToFrom) || !String(item?.recipient || '').trim() || String(item?.recipient).trim() === '-')
  );
}

function buildInstagramCaption(item) {
  const sender = item.isAnonymous ? 'Anonim' : (item.senderAlias || 'Anonim');
  const lines = [];

  lines.push(item.message || '');
  if (!isNoToFromSubmission(item)) {
    lines.push('');
    lines.push(`Untuk: ${item.recipient || '-'}`);
    lines.push(`Dari: ${sender}`);
  }

  if (item.type === 'songfess' && item.songData?.title) {
    const artist = item.songData.artist ? ` — ${item.songData.artist}` : '';
    lines.push(`🎵 ${item.songData.title}${artist}`);
  }

  lines.push('');
  lines.push(`#${item.trackingCode} #secretfess #himase`);

  // Batas caption Instagram = 2.200 karakter
  return lines.join('\n').slice(0, 2200);
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createIgImageContainer(baseUrl, igUserId, igAccessToken, rawUrl, options = {}) {
  const { caption, isCarouselItem = false } = options;
  const imageUrl34 = buildInstagramImageUrl(rawUrl, '3:4');
  if (!imageUrl34) {
    return { ok: false, error: 'URL gambar tidak valid.' };
  }

  const makeBody = (imgUrl) => ({
    image_url: imgUrl,
    ...(isCarouselItem ? { is_carousel_item: true } : {}),
    ...(caption ? { caption } : {}),
    access_token: igAccessToken
  });

  let createRes = await fetch(`${baseUrl}/${igUserId}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(makeBody(imageUrl34))
  });
  let createData = await createRes.json();

  if ((!createRes.ok || !createData.id) && /aspect ratio/i.test(createData?.error?.message || '')) {
    const imageUrl45 = buildInstagramImageUrl(rawUrl, '4:5');
    createRes = await fetch(`${baseUrl}/${igUserId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeBody(imageUrl45))
    });
    createData = await createRes.json();
  }

  if (!createRes.ok || !createData.id) {
    const errMsg = createData?.error?.message || `HTTP ${createRes.status}`;
    return { ok: false, error: errMsg };
  }

  return { ok: true, id: createData.id };
}

async function waitForIgContainer(baseUrl, containerId, igAccessToken, maxAttempts = 4) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const statusRes = await fetch(
        `${baseUrl}/${containerId}?fields=status_code&access_token=${encodeURIComponent(igAccessToken)}`
      );
      const statusData = await statusRes.json();
      if (statusData?.status_code === 'FINISHED') return { ok: true };
      if (statusData?.status_code === 'ERROR' || statusData?.status_code === 'EXPIRED') {
        return { ok: false, error: `Container IG gagal diproses (${statusData.status_code}).` };
      }
    } catch {
      // Abaikan error sementara saat polling
    }
    await sleep(1000);
  }
  return { ok: true };
}

async function publishToInstagramFeed(item) {
  const igUserId = process.env.IG_USER_ID;
  const igAccessToken = process.env.IG_ACCESS_TOKEN;

  if (!igUserId || !igAccessToken || igUserId.includes('your_') || igAccessToken.includes('your_')) {
    return {
      ok: false,
      error: 'IG_USER_ID atau IG_ACCESS_TOKEN belum diatur di Environment Variables Vercel.'
    };
  }

  const slideUrls = Array.isArray(item.cardImageUrls) && item.cardImageUrls.length > 1
    ? item.cardImageUrls.slice(0, 10)
    : (item.cardImageUrl ? [item.cardImageUrl] : (process.env.IG_DEFAULT_IMAGE_URL ? [process.env.IG_DEFAULT_IMAGE_URL] : []));

  if (slideUrls.length === 0) {
    return {
      ok: false,
      error: 'Gambar kartu 3:4 tidak ditemukan di Cloudinary dan IG_DEFAULT_IMAGE_URL belum diatur.'
    };
  }

  const caption = buildInstagramCaption(item);
  const baseUrl = `https://graph.facebook.com/${IG_GRAPH_VERSION}`;
  let creationId = null;

  if (slideUrls.length === 1) {
    // Single-photo Feed post
    const singleRes = await createIgImageContainer(baseUrl, igUserId, igAccessToken, slideUrls[0], { caption });
    if (!singleRes.ok) {
      return { ok: false, error: `Gagal membuat media container IG: ${singleRes.error}` };
    }
    creationId = singleRes.id;
  } else {
    // Multi-slide Carousel Feed post (2..10 slides)
    const childResults = await Promise.all(
      slideUrls.map((url) => createIgImageContainer(baseUrl, igUserId, igAccessToken, url, { isCarouselItem: true }))
    );
    const failedChild = childResults.find((r) => !r.ok);
    if (failedChild) {
      return { ok: false, error: `Gagal membuat slide carousel IG: ${failedChild.error}` };
    }

    const childIds = childResults.map((r) => r.id);
    const carouselRes = await fetch(`${baseUrl}/${igUserId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        media_type: 'CAROUSEL',
        children: childIds.join(','),
        caption,
        access_token: igAccessToken
      })
    });
    const carouselData = await carouselRes.json();
    if (!carouselRes.ok || !carouselData.id) {
      const errMsg = carouselData?.error?.message || `HTTP ${carouselRes.status}`;
      return { ok: false, error: `Gagal membuat carousel container IG: ${errMsg}` };
    }
    creationId = carouselData.id;
  }

  // 2. Cek kesiapan container
  const waitRes = await waitForIgContainer(baseUrl, creationId, igAccessToken, 4);
  if (!waitRes.ok) {
    return waitRes;
  }

  // 3. Publish Media ke Feed IG
  const publishRes = await fetch(`${baseUrl}/${igUserId}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      creation_id: creationId,
      access_token: igAccessToken
    })
  });
  const publishData = await publishRes.json();

  if (!publishRes.ok || !publishData.id) {
    const errMsg = publishData?.error?.message || `HTTP ${publishRes.status}`;

    // Meta Graph API sometimes commits the post to IG Feed while still returning a rate-limit / transient error.
    // Reconcile against container status and recent feed media so admins don't get a false failure or double-post.
    try {
      await new Promise((r) => setTimeout(r, 2000));
      const cleanTag = `#${String(item.trackingCode || '').trim().toUpperCase().replace(/^#/, '')}`;
      let containerPublished = false;

      const stRes = await fetch(
        `${baseUrl}/${creationId}?fields=status_code&access_token=${encodeURIComponent(igAccessToken)}`
      );
      const stData = await stRes.json().catch(() => ({}));
      if (stData?.status_code === 'PUBLISHED') {
        containerPublished = true;
      }

      const recentRes = await fetch(
        `${baseUrl}/${igUserId}/media?fields=id,caption,permalink,timestamp&limit=5&access_token=${encodeURIComponent(igAccessToken)}`
      );
      const recentData = await recentRes.json().catch(() => ({}));
      const recentList = Array.isArray(recentData?.data) ? recentData.data : [];
      const nowMs = Date.now();
      const matched = recentList.find((m) => {
        const cap = String(m?.caption || '').toUpperCase();
        const ts = m?.timestamp ? Date.parse(m.timestamp) : 0;
        const isRecent = !ts || nowMs - ts < 5 * 60 * 1000;
        return isRecent && cleanTag.length > 3 && cap.includes(cleanTag);
      });

      if (matched?.id) {
        return {
          ok: true,
          mediaId: matched.id,
          permalink: matched.permalink || null,
          slideCount: slideUrls.length,
        };
      }
      if (containerPublished) {
        return {
          ok: true,
          mediaId: creationId,
          permalink: null,
          slideCount: slideUrls.length,
        };
      }
    } catch {
      // Fall through to original error
    }

    return { ok: false, error: `Gagal publish ke IG Feed: ${errMsg}` };
  }

  // 4. Ambil permalink post (opsional, best-effort)
  let permalink = null;
  try {
    const metaRes = await fetch(
      `${baseUrl}/${publishData.id}?fields=permalink&access_token=${encodeURIComponent(igAccessToken)}`
    );
    const metaData = await metaRes.json();
    if (metaData?.permalink) permalink = metaData.permalink;
  } catch {
    // Opsional
  }

  return { ok: true, mediaId: publishData.id, permalink, slideCount: slideUrls.length };
}

// Resilient memory cache in case of restricted Firestore rules or network delays
const memorySession = {
  isOpen: true,
  isMenfessOpen: true,
  sessionNumber: 1,
  quotaTotal: 50,
  operatingHours: '18:00 – 23:00 WIB',
  title: 'HIMASEFESS',
  announcement: ''
};

async function safeSaveSession(updates) {
  Object.assign(memorySession, updates);
  try {
    const sessionRef = doc(db, 'config', 'session');
    await setDoc(sessionRef, updates, { merge: true });
    return { ok: true };
  } catch (err) {
    console.warn('[Firestore safeSaveSession warning]:', err.message);
    return { ok: false, error: err.message };
  }
}

async function safeUpdateSubmission(id, updates) {
  try {
    await updateDoc(doc(db, 'submissions', id), updates);
    return { ok: true };
  } catch (err) {
    console.warn('[Firestore safeUpdateSubmission warning]:', err.message);
    return { ok: false, error: err.message };
  }
}

async function claimSubmissionForPublish(docId) {
  const safeId = sanitizeTrackingCode(docId);
  if (!safeId) return { ok: false, reason: 'invalid_code' };
  const ref = doc(db, 'submissions', safeId);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return { ok: false, reason: 'not_found' };
      const data = snap.data() || {};
      if (data.status === 'POSTED' || data.igMediaId) return { ok: false, reason: 'already_posted' };
      if (data.status === 'PUBLISHING') return { ok: false, reason: 'already_publishing' };
      if (data.status === 'REJECTED') return { ok: false, reason: 'rejected' };
      tx.update(ref, { status: 'PUBLISHING', updatedAt: new Date().toISOString() });
      return { ok: true, prevStatus: data.status || 'PENDING' };
    });
  } catch (err) {
    console.warn('[Firestore claimSubmissionForPublish warning]:', err.message);
    return { ok: false, reason: 'tx_error' };
  }
}

async function findSubmissionByCode(code, fallbackMessageText) {
  if (!code) return null;
  const clean = sanitizeTrackingCode(code);
  if (!clean) return null;
  
  // 1. Coba cari di Firestore lewat query trackingCode
  try {
    const q = query(collection(db, 'submissions'), where('trackingCode', '==', clean), limit(1));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const d = snap.docs[0];
      return { ...d.data(), id: d.id };
    }
    // Coba langsung lewat doc ID
    const directDoc = await getDoc(doc(db, 'submissions', clean));
    if (directDoc.exists()) {
      return { ...directDoc.data(), id: directDoc.id };
    }
  } catch (err) {
    console.warn('[Firestore findSubmission warning]:', err.message);
  }

  // 2. Cek apakah gambar kartu sudah ter-upload di Cloudinary
  const cloudName = process.env.VITE_CLOUDINARY_CLOUD_NAME || 'dzkopapli';
  const expectedCloudUrl = `https://res.cloudinary.com/${cloudName}/image/upload/himasefess_cards/himasefess_${clean}`;
  
  let hasCloudImage = false;
  try {
    const headRes = await fetch(expectedCloudUrl, { method: 'HEAD' });
    if (headRes.ok) {
      hasCloudImage = true;
    }
  } catch (e) {
    console.warn('Cloudinary HEAD check warning:', e.message);
  }

  // Jika ada teks pesan dari Telegram atau gambar Cloudinary ditemukan, auto-rekonstruksi kiriman
  if (fallbackMessageText || hasCloudImage) {
    let recipient = 'Pengunjung';
    let senderAlias = 'Anonim';
    let message = 'Pesan Songfess';
    let isSong = false;
    let songData = null;

    if (fallbackMessageText) {
      if (fallbackMessageText.includes('[NEW SONGFESS]')) isSong = true;
      const matchRecipient = fallbackMessageText.match(/Untuk:\s*(.+)/i);
      if (matchRecipient) recipient = matchRecipient[1].trim();

      const matchSender = fallbackMessageText.match(/Dari:\s*(.+)/i);
      if (matchSender) senderAlias = matchSender[1].replace(/<[^>]+>/g, '').trim();

      const matchBlock = fallbackMessageText.match(/<blockquote>([\s\S]*?)<\/blockquote>/i);
      if (matchBlock) {
        message = matchBlock[1].trim();
      } else {
        const matchPesan = fallbackMessageText.match(/Pesan Pengirim:\s*\n*"?([^"]+)"?/i);
        if (matchPesan) message = matchPesan[1].trim();
      }

      const matchLagu = fallbackMessageText.match(/Lagu[^:]*:\s*(.+)/i);
      const matchArtis = fallbackMessageText.match(/Channel \/ Artis:\s*(.+)/i);
      if (matchLagu || matchArtis) {
        songData = {
          title: matchLagu ? matchLagu[1].trim() : 'Musik Pilihan',
          artist: matchArtis ? matchArtis[1].trim() : 'Artist'
        };
      }
    }

    const recovered = {
      id: clean,
      trackingCode: clean,
      type: isSong ? 'songfess' : 'menfess',
      recipient,
      senderAlias,
      isAnonymous: senderAlias.toLowerCase() === 'anonim',
      message,
      songData,
      cardImageUrl: hasCloudImage ? expectedCloudUrl : null,
      status: 'PENDING',
      createdAt: new Date().toISOString()
    };

    // Auto-save recovered item ke Firestore
    try {
      await setDoc(doc(db, 'submissions', clean), recovered, { merge: true });
    } catch (saveErr) {
      console.warn('Recovered item auto-save warning:', saveErr.message);
    }

    return recovered;
  }

  return null;
}

async function getSessionData() {
  try {
    const sessionRef = doc(db, 'config', 'session');
    const snap = await getDoc(sessionRef);
    if (snap.exists()) {
      const data = snap.data();
      const loaded = {
        isOpen: data.isOpen ?? memorySession.isOpen,
        isMenfessOpen: data.isMenfessOpen ?? memorySession.isMenfessOpen,
        sessionNumber: data.sessionNumber === 12 ? 1 : (data.sessionNumber || memorySession.sessionNumber),
        quotaTotal: data.quotaTotal || memorySession.quotaTotal,
        operatingHours: data.operatingHours || memorySession.operatingHours,
        title: data.title || memorySession.title,
        announcement: data.announcement || memorySession.announcement
      };
      Object.assign(memorySession, loaded);
      return loaded;
    }
  } catch (err) {
    console.warn('[Firestore getSession warning]:', err.message);
  }

  return { ...memorySession };
}

async function getStats() {
  const session = await getSessionData();
  
  let total = 0;
  let pending = 0;
  let designed = 0;
  let ready = 0;
  let posted = 0;
  let rejected = 0;
  let hasDbError = false;

  try {
    const subsSnap = await getDocs(collection(db, 'submissions'));
    subsSnap.forEach((docSnap) => {
      total++;
      const st = docSnap.data().status;
      if (st === 'PENDING') pending++;
      else if (st === 'DESIGNED') designed++;
      else if (st === 'READY') ready++;
      else if (st === 'POSTED') posted++;
      else if (st === 'REJECTED') rejected++;
    });
  } catch (err) {
    hasDbError = true;
    console.warn('[Firestore getStats warning]:', err.message);
  }

  return { session, total, pending, designed, ready, posted, rejected, hasDbError };
}

/**
 * Fetch PENDING submissions without requiring a Firestore composite index
 * (where('status','==','PENDING') + orderBy('createdAt','desc') fails if no composite index exists).
 */
async function fetchPendingSubmissions(maxItems = 10) {
  let items = [];
  try {
    const q = query(collection(db, 'submissions'), where('status', '==', 'PENDING'));
    const snap = await getDocs(q);
    items = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
  } catch (err) {
    console.warn('[fetchPendingSubmissions indexed query fallback]:', err?.message || err);
    try {
      const snap = await getDocs(collection(db, 'submissions'));
      items = snap.docs
        .map((d) => ({ ...d.data(), id: d.id }))
        .filter((d) => d.status === 'PENDING');
    } catch (fallbackErr) {
      console.warn('[fetchPendingSubmissions scan warning]:', fallbackErr?.message || fallbackErr);
    }
  }
  items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return items.slice(0, maxItems);
}

function buildPanelContent(stats) {
  const { session, total, pending, designed, ready, posted, hasDbError } = stats;
  const menfessOpen = session.isMenfessOpen !== false;
  const menfessBadge = menfessOpen ? '🟢 <b>BUKA</b>' : '🔴 <b>TUTUP</b>';
  const statusBadge = session.isOpen ? '🟢 <b>BUKA</b>' : '🔴 <b>TUTUP</b>';
  const remaining = Math.max(0, session.quotaTotal - total);

  let text = `<b>🎛️ PANEL KONTROL PENGURUS SE.CRETFESS</b>\n`;
  text += `──────────────────────────────\n`;
  text += `💌 <b>Status Menfess:</b> ${menfessBadge}\n`;
  text += `🎵 <b>Status Songfess:</b> ${statusBadge}\n`;
  text += `🎫 <b>Nomor Sesi:</b> <code>Sesi #${session.sessionNumber}</code>\n`;
  text += `🎯 <b>Kuota Terisi:</b> <b>${total}</b> / ${session.quotaTotal} (Sisa: <b>${remaining}</b>)\n`;
  text += `⏰ <b>Jam Tayang:</b> ${session.operatingHours}\n\n`;
  text += `📊 <b>Status Kiriman Saat Ini:</b>\n`;
  text += `• ⏳ Pending: <b>${pending}</b>\n`;
  text += `• 🎨 Designed: <b>${designed}</b>\n`;
  text += `• ✅ Siap Tayang: <b>${ready}</b>\n`;
  text += `• 🚀 Sudah Post: <b>${posted}</b>\n`;
  text += `──────────────────────────────\n`;
  if (hasDbError) {
    text += `⚠️ <i>Catatan: Database Firestore mengaktifkan aturan proteksi. Mode fallback aktif.</i>\n`;
  }
  text += `<i>Gunakan tombol di bawah untuk kontrol instan:</i>`;

  const toggleMenfessText = menfessOpen ? '🔴 Tutup Menfess' : '🟢 Buka Menfess';
  const toggleBtnText = session.isOpen ? '🔴 Tutup Songfess' : '🟢 Buka Songfess';

  const replyMarkup = {
    inline_keyboard: [
      [
        { text: toggleMenfessText, callback_data: 'ctrl:toggle_menfess' },
        { text: toggleBtnText, callback_data: 'ctrl:toggle_session' }
      ],
      [
        { text: '➕ Sesi Berikutnya (+1)', callback_data: 'ctrl:session_plus1' },
        { text: '🔄 Refresh Data', callback_data: 'ctrl:refresh_panel' }
      ],
      [
        { text: `⏳ Antrean Pending (${pending})`, callback_data: 'ctrl:list_pending' }
      ],
      [
        { text: '🔢 Kuota 30', callback_data: 'ctrl:set_quota:30' },
        { text: '🔢 Kuota 50', callback_data: 'ctrl:set_quota:50' },
        { text: '🔢 Kuota 100', callback_data: 'ctrl:set_quota:100' }
      ],
      [
        { text: '🌐 Buka Dashboard Admin', url: `https://secretfess.my.id${process.env.VITE_ADMIN_PATH || '/ruang-kendali-himase26'}` }
      ]
    ]
  };

  return { text, replyMarkup };
}

function buildSubmissionButtons(trackingCode, type = 'menfess') {
  const cleanCode = trackingCode.trim().toUpperCase().replace(/^#/, '');
  if (type === 'songfess') {
    return {
      inline_keyboard: [
        [
          { text: '✅ Sudah Tayang di Story', callback_data: `mod:posted:${cleanCode}` },
          { text: '❌ Tolak', callback_data: `mod:reject:${cleanCode}` }
        ]
      ]
    };
  }
  return {
    inline_keyboard: [
      [
        { text: '🚀 Post ke IG', callback_data: `mod:post_ig:${cleanCode}` },
        { text: '❌ Tolak', callback_data: `mod:reject:${cleanCode}` }
      ]
    ]
  };
}

// =========================================================================
// GROUP TAG-ALL & MEMBER ROSTER HELPERS (config/telegram_members)
// =========================================================================
const MEMBERS_DOC_REF = () => doc(db, 'config', 'telegram_members');

function sanitizeTgUsername(raw) {
  const clean = String(raw || '').trim().replace(/^@+/, '');
  return /^[a-zA-Z0-9_]{3,32}$/.test(clean) ? clean : '';
}

async function loadGroupRoster(chatId) {
  const key = String(chatId);
  try {
    const snap = await getDoc(MEMBERS_DOC_REF());
    if (snap.exists()) {
      const all = snap.data() || {};
      const entry = all[key] || {};
      return {
        users: entry.users && typeof entry.users === 'object' ? { ...entry.users } : {},
        manualUsernames: Array.isArray(entry.manualUsernames) ? [...entry.manualUsernames] : []
      };
    }
  } catch (err) {
    console.warn('[Firestore loadGroupRoster warning]:', err.message);
  }
  return { users: {}, manualUsernames: [] };
}

async function saveGroupRoster(chatId, roster) {
  const key = String(chatId);
  try {
    await setDoc(
      MEMBERS_DOC_REF(),
      {
        [key]: {
          users: roster.users || {},
          manualUsernames: roster.manualUsernames || [],
          updatedAt: Date.now()
        }
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('[Firestore saveGroupRoster warning]:', err.message);
  }
}

async function recordGroupUser(chatId, user) {
  if (!chatId || !user || user.is_bot || !user.id) return;
  const uid = String(user.id);
  const uname = sanitizeTgUsername(user.username || '');
  const firstName = String(user.first_name || uname || 'Member').trim().slice(0, 64);
  try {
    const roster = await loadGroupRoster(chatId);
    const prev = roster.users[uid];
    if (prev && prev.username === uname && prev.name === firstName) return;
    roster.users[uid] = { id: Number(user.id), username: uname, name: firstName };
    // Avoid duplicating a username that is now tracked with full user id
    if (uname) {
      roster.manualUsernames = roster.manualUsernames.filter(
        (u) => u.toLowerCase() !== uname.toLowerCase()
      );
    }
    await saveGroupRoster(chatId, roster);
  } catch (err) {
    console.warn('[recordGroupUser warning]:', err.message);
  }
}

async function removeGroupUser(chatId, user) {
  if (!chatId || !user || !user.id) return;
  const uid = String(user.id);
  const uname = sanitizeTgUsername(user.username || '').toLowerCase();
  try {
    const roster = await loadGroupRoster(chatId);
    let changed = false;
    if (roster.users[uid]) {
      delete roster.users[uid];
      changed = true;
    }
    if (uname) {
      const before = roster.manualUsernames.length;
      roster.manualUsernames = roster.manualUsernames.filter((u) => u.toLowerCase() !== uname);
      if (roster.manualUsernames.length !== before) changed = true;
    }
    if (changed) await saveGroupRoster(chatId, roster);
  } catch (err) {
    console.warn('[removeGroupUser warning]:', err.message);
  }
}

async function getAllTaggableMembers(chatId) {
  const roster = await loadGroupRoster(chatId);
  let rosterDirty = false;

  // Auto-sync semua admin grup dari Telegram API agar langsung bekerja tanpa daftar manual
  try {
    const adminRes = await callTelegram('getChatAdministrators', { chat_id: chatId });
    if (adminRes?.ok && Array.isArray(adminRes.result)) {
      for (const m of adminRes.result) {
        const u = m?.user;
        if (!u || u.is_bot || !u.id) continue;
        const uid = String(u.id);
        const uname = sanitizeTgUsername(u.username || '');
        const name = String(u.first_name || uname || 'Admin').trim().slice(0, 64);
        const prev = roster.users[uid];
        if (!prev || prev.username !== uname || prev.name !== name) {
          roster.users[uid] = { id: Number(u.id), username: uname, name };
          rosterDirty = true;
        }
      }
    }
  } catch (err) {
    console.warn('[getChatAdministrators warning]:', err.message);
  }

  if (rosterDirty) {
    await saveGroupRoster(chatId, roster);
  }

  const seenUsernames = new Set();
  const list = [];

  for (const entry of Object.values(roster.users)) {
    if (!entry || !entry.id) continue;
    const uname = sanitizeTgUsername(entry.username || '');
    if (uname) seenUsernames.add(uname.toLowerCase());
    list.push({
      id: Number(entry.id),
      username: uname,
      name: String(entry.name || uname || 'Member').trim()
    });
  }

  for (const raw of roster.manualUsernames) {
    const uname = sanitizeTgUsername(raw);
    if (!uname || seenUsernames.has(uname.toLowerCase())) continue;
    seenUsernames.add(uname.toLowerCase());
    list.push({ id: null, username: uname, name: `@${uname}` });
  }

  return list;
}

function formatMemberMentionHtml(member) {
  if (member.username) {
    return `@${member.username}`;
  }
  const safeName = escapeSchedHtml(member.name || 'Member');
  return `<a href="tg://user?id=${member.id}">${safeName}</a>`;
}

async function executeTagAll(chatId, msg, customNote = '') {
  await sendChatAction(chatId, 'typing');
  const allMembers = await getAllTaggableMembers(chatId);
  const senderId = msg.from?.id ? Number(msg.from.id) : null;
  const senderUname = sanitizeTgUsername(msg.from?.username || '').toLowerCase();

  const targets = allMembers.filter((m) => {
    if (senderId && m.id && m.id === senderId) return false;
    if (senderUname && m.username && m.username.toLowerCase() === senderUname) return false;
    return true;
  });

  const replyTargetId = msg.reply_to_message?.message_id || msg.message_id;

  if (targets.length === 0) {
    await sendMessage(
      chatId,
      `ℹ️ Belum ada anggota lain yang tercatat untuk di-tag.\n\n• Anggota grup bisa ketik <code>/daftar</code> sekali\n• Atau tambahkan manual: <code>/tambahmember @user1 @user2</code>\n• Cek daftar saat ini: <code>/listmember</code>`,
      null,
      msg.message_id
    );
    return;
  }

  const noteClean = String(customNote || '').trim().slice(0, 300);
  const chunkSize = 5; // Maks 5 mention per pesan agar Telegram pasti kirim notifikasi ke semua orang

  for (let i = 0; i < targets.length; i += chunkSize) {
    const chunk = targets.slice(i, i + chunkSize);
    const mentions = chunk.map(formatMemberMentionHtml).join(' ');

    if (i === 0) {
      let header = `📢 <b>Panggilan Semua Pengurus</b>`;
      if (noteClean) {
        header += `\n💬 <i>${escapeSchedHtml(noteClean)}</i>`;
      }
      await sendMessage(chatId, `${header}\n\n${mentions}`, null, replyTargetId);
    } else {
      await sendMessage(chatId, mentions, null, replyTargetId);
    }
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).json({ status: 'Telegram Webhook Endpoint Ready' });
  }

  // Webhook secret header verification (anti-spoofing, timing-safe, fail-closed in production)
  const expectedWebhookSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (!expectedWebhookSecret) {
    if (process.env.VERCEL_ENV === 'production') {
      return res.status(503).json({ error: 'Webhook secret not configured' });
    }
  } else {
    const provided = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (!timingSafeEqualStr(provided, expectedWebhookSecret)) {
      return res.status(401).json({ error: 'Invalid webhook secret' });
    }
  }

  const update = req.body;
  if (!update) {
    return res.status(400).json({ error: 'No update payload' });
  }

  // Broken Access Control guard: FAIL CLOSED when TELEGRAM_CHAT_ID is unset, incomingChatId is empty, or not allowlisted
  const allowedChatsRaw = process.env.TELEGRAM_CHAT_ID || process.env.VITE_TELEGRAM_CHAT_ID || '';
  const allowedChatIds = new Set(
    String(allowedChatsRaw)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const incomingChatId = String(
    update.callback_query?.message?.chat?.id ??
    update.message?.chat?.id ??
    ''
  ).trim();
  if (allowedChatIds.size === 0 || !incomingChatId || !allowedChatIds.has(incomingChatId)) {
    return res.status(200).json({ ok: true, ignored: 'unauthorized_chat' });
  }

  // Webhook Replay Protection: deduplicate Telegram update_id via Firestore
  if (typeof update.update_id === 'number') {
    const updateDocId = String(update.update_id);
    try {
      const updateRef = doc(db, 'telegram_updates', updateDocId);
      const existingUpdate = await getDoc(updateRef);
      if (existingUpdate.exists()) {
        return res.status(200).json({ ok: true, replayed: true });
      }
      await setDoc(updateRef, { processedAt: Date.now() });
    } catch {
      // non-fatal if Firestore temporarily unavailable
    }
  }

  try {
    // =========================================================================
    // 1. HANDLE CALLBACK QUERIES (INTERACTIVE INLINE BUTTONS)
    // =========================================================================
    if (update.callback_query) {
      const cb = update.callback_query;
      const data = cb.data || '';
      const chatId = cb.message?.chat?.id;
      const messageId = cb.message?.message_id;
      const fromUser = cb.from?.username ? `@${cb.from.username}` : (cb.from?.first_name || 'Pengurus');
      if (chatId && cb.from) {
        recordGroupUser(chatId, cb.from).catch(() => {});
      }

      // A0. AUTO-POST KE FEED INSTAGRAM (4:5 + CAPTION MENFESS)
      if (data.startsWith('mod:post_ig:')) {
        const code = data.replace('mod:post_ig:', '').trim();

        await answerCallbackQuery(cb.id, `⏳ Sedang memposting #${code} ke Feed Instagram...`);
        await sendChatAction(chatId, 'upload_photo');

        const fallbackText = cb.message?.text || cb.message?.caption || '';
        const item = await findSubmissionByCode(code, fallbackText);
        if (!item) {
          await sendMessage(chatId, `❌ Tiket <code>#${code}</code> tidak ditemukan di database.`, null, messageId);
          return res.status(200).json({ ok: true });
        }

        const claim = await claimSubmissionForPublish(item.id);
        if (!claim.ok) {
          if (claim.reason === 'already_posted') {
            await sendMessage(chatId, `ℹ️ Tiket <code>#${escapeSchedHtml(code)}</code> sudah pernah diposting ke Instagram sebelumnya.`, null, messageId);
          } else if (claim.reason === 'already_publishing') {
            await sendMessage(chatId, `⏳ Tiket <code>#${escapeSchedHtml(code)}</code> sedang diproses ke Instagram oleh admin lain.`, null, messageId);
          } else if (claim.reason === 'rejected') {
            await sendMessage(chatId, `❌ Tiket <code>#${escapeSchedHtml(code)}</code> berstatus DITOLAK dan tidak dapat diposting.`, null, messageId);
          } else {
            await sendMessage(chatId, `❌ Gagal mengunci tiket <code>#${escapeSchedHtml(code)}</code> sebelum publish.`, null, messageId);
          }
          return res.status(200).json({ ok: true });
        }

        const igResult = await publishToInstagramFeed(item);
        if (!igResult.ok) {
          await safeUpdateSubmission(item.id, { status: claim.prevStatus || 'PENDING' });
          await sendMessage(
            chatId,
            `❌ <b>Gagal Post ke IG (#${escapeSchedHtml(code)})</b>\n<code>${escapeSchedHtml(igResult.error)}</code>`,
            null,
            messageId
          );
          return res.status(200).json({ ok: true });
        }

        const note = 'Sudah tayang di website dan Feed Instagram @se.cretfess.';
        await safeUpdateSubmission(item.id, {
          status: 'POSTED',
          statusNote: note,
          igMediaId: igResult.mediaId,
          ...(igResult.permalink ? { igPermalink: igResult.permalink, instagramPostUrl: igResult.permalink } : {}),
          reviewedAt: new Date().toISOString()
        });

        const originalText = cb.message?.text || cb.message?.caption || '';
        const updatedNotice = `\n\n📌 <b>STATUS:</b> [SUDAH TAYANG DI IG 🚀]\n👤 <b>Moderator:</b> ${fromUser}\n📝 <i>${note}</i>`;
        const doneMarkup = igResult.permalink
          ? { inline_keyboard: [[{ text: '📸 Lihat Post di Instagram', url: igResult.permalink }]] }
          : { inline_keyboard: [] };

        if (chatId && messageId) {
          await editMessageText(chatId, messageId, originalText + updatedNotice, doneMarkup);
        }

        return res.status(200).json({ ok: true });
      }

      // A. GENERATE DESAIN KARTU & KIRIM GAMBAR LANGSUNG KE GRUP
      if (data.startsWith('mod:generate:') || data.startsWith('mod:generate_image:')) {
        const code = data.replace('mod:generate:', '').replace('mod:generate_image:', '').trim();
        
        // 1. Respon feedback instan di Telegram
        await answerCallbackQuery(cb.id, '⏳ Sedang meng-generate gambar kartu, mohon tunggu...');
        await sendChatAction(chatId, 'upload_photo');

        // 2. Beri pesan notifikasi progress sementara di chat
        const progressMsg = await sendMessage(
          chatId, 
          `⏳ <b>Sedang memproses desain kartu #${code}...</b>\nBot sedang menyiapkan dan mengunggah gambar resolusi tinggi ke grup.`, 
          null, 
          messageId
        );

        const fallbackText = cb.message?.text || cb.message?.caption || '';
        const item = await findSubmissionByCode(code, fallbackText);
        if (!item) {
          if (progressMsg?.result?.message_id) await deleteMessage(chatId, progressMsg.result.message_id);
          await sendMessage(chatId, `❌ Kiriman dengan kode <code>#${code}</code> tidak ditemukan di database.`, null, messageId);
          return res.status(200).json({ ok: true });
        }

        const isSong = item.type === 'songfess';
        let caption = `🖼️ <b>KARTU STORY INSTAGRAM #${escapeSchedHtml(item.trackingCode)}</b>\n`;
        caption += `──────────────────────────────\n`;
        caption += `📌 <b>Tipe:</b> ${isSong ? 'Songfess 🎵' : 'Menfess 💌'}\n`;
        if (!isNoToFromSubmission(item)) {
          caption += `👤 <b>Untuk:</b> ${escapeSchedHtml(item.recipient)}\n`;
          caption += `💌 <b>Dari:</b> ${item.isAnonymous ? '<i>Anonim</i>' : escapeSchedHtml(item.senderAlias || 'Anonim')}\n`;
        }
        if (isSong && item.songData) {
          caption += `🎶 <b>Lagu:</b> ${escapeSchedHtml(item.songData.title)} (${escapeSchedHtml(item.songData.artist)})\n`;
          if (item.songData.formattedTimeRange) {
            caption += `⏱️ <b>Potongan Musik:</b> ${escapeSchedHtml(item.songData.formattedTimeRange)}\n`;
          }
          if (item.songData.favoriteLyric) {
            caption += `📝 <b>Cuplikan Lirik:</b> <i>"${escapeSchedHtml(item.songData.favoriteLyric)}"</i>\n`;
          }
        }
        caption += `\n💬 <b>Pesan:</b>\n<blockquote>${escapeSchedHtml(item.message)}</blockquote>\n`;
        caption += `──────────────────────────────\n`;
        caption += `<i>✅ Foto siap disimpan langsung ke galeri & diposting ke Instagram Story!</i>`;

        const actionButtons = {
          inline_keyboard: [
            [
              { text: '🎨 Tandai Designed', callback_data: `mod:designed:${item.trackingCode}` },
              { text: '✅ Siap Tayang (Ready)', callback_data: `mod:ready:${item.trackingCode}` }
            ],
            [
              { text: '🚀 Sudah Tayang (Posted)', callback_data: `mod:posted:${item.trackingCode}` }
            ]
          ]
        };

        if (item.cardImageUrl) {
          // Kirim foto resolusi tinggi langsung ke grup
          const photoRes = await sendPhoto(chatId, item.cardImageUrl, caption, actionButtons, messageId);
          if (photoRes && photoRes.ok) {
            if (progressMsg?.result?.message_id) {
              await deleteMessage(chatId, progressMsg.result.message_id);
            }
            return res.status(200).json({ ok: true });
          }
        }

        // Fallback jika gambar cloud belum tersedia
        if (progressMsg?.result?.message_id) await deleteMessage(chatId, progressMsg.result.message_id);
        const previewUrl = `${ADMIN_BASE_URL}?preview=${encodeURIComponent(item.trackingCode)}`;
        await sendMessage(
          chatId,
          `${caption}\n\n⚠️ <i>Gambar kartu belum sempat di-render otomatis ke cloud. Klik tombol di bawah untuk membuka kartu dan unduh PNG HD:</i>`,
          {
            inline_keyboard: [
              [{ text: '📥 Buka & Unduh Kartu HD', url: previewUrl }],
              ...actionButtons.inline_keyboard
            ]
          },
          messageId
        );

        return res.status(200).json({ ok: true });
      }

      // B. MODERASI STATUS (Designed, Ready, Posted, Reject)
      if (data.startsWith('mod:')) {
        const parts = data.split(':');
        const action = parts[1];
        const code = parts[2];

        // 1. Berikan notifikasi proses instan ke Telegram
        await answerCallbackQuery(cb.id, `⏳ Sedang memproses update status #${code}...`);
        await sendChatAction(chatId, 'typing');

        const fallbackText = cb.message?.text || cb.message?.caption || '';
        const item = await findSubmissionByCode(code, fallbackText);
        if (!item) {
          await answerCallbackQuery(cb.id, `Tiket #${code} tidak ditemukan`, true);
          return res.status(200).json({ ok: true });
        }

        let targetStatus = 'READY';
        let statusText = 'SIAP TAYANG (READY) ✅';
        let note = 'Disetujui oleh Admin.';

        if (action === 'designed' || action === 'design') {
          targetStatus = 'DESIGNED';
          statusText = 'DESIGNED 🎨';
          note = 'Sedang disiapkan oleh Admin.';
        } else if (action === 'ready' || action === 'approve') {
          targetStatus = 'READY';
          statusText = 'SIAP TAYANG (READY) ✅';
          note = 'Disetujui oleh Admin dan siap tayang.';
        } else if (action === 'posted') {
          targetStatus = 'POSTED';
          statusText = 'SUDAH TAYANG (POSTED) 🚀';
          note = 'Sudah tayang di website dan Instagram @se.cretfess.';
        } else if (action.startsWith('reject')) {
          targetStatus = 'REJECTED';
          statusText = 'DITOLAK (REJECTED) ❌';
          note = 'Ditolak oleh Admin karena belum sesuai aturan komunitas.';
        }

        await safeUpdateSubmission(item.id, {
          status: targetStatus,
          statusNote: note,
          reviewedAt: new Date().toISOString()
        });

        await answerCallbackQuery(cb.id, `✅ Tiket #${code}: ${statusText}`);

        const originalText = cb.message?.text || cb.message?.caption || '';
        const updatedNotice = `\n\n📌 <b>STATUS TERBARU:</b> [${statusText}]\n👤 <b>Moderator:</b> ${fromUser}\n📝 <i>${note}</i>`;
        const itemType = item.type === 'songfess' || Boolean(item.songData) ? 'songfess' : 'menfess';
        const nextButtons = targetStatus === 'REJECTED' || targetStatus === 'POSTED'
          ? { inline_keyboard: [] }
          : buildSubmissionButtons(code, itemType);

        if (chatId && messageId) {
          await editMessageOrCaption(chatId, cb.message, originalText + updatedNotice, nextButtons);
        }

        return res.status(200).json({ ok: true });
      }

      // C. PANEL CONTROLLER BUTTONS (Toggle Menfess, Toggle Songfess, +1 Sesi, Refresh, Kuota)
      if (data === 'ctrl:toggle_menfess') {
        await answerCallbackQuery(cb.id, '⏳ Sedang mengubah status Menfess...');
        await sendChatAction(chatId, 'typing');

        const session = await getSessionData();
        const newMenfessOpen = !(session.isMenfessOpen !== false);
        await safeSaveSession({ isMenfessOpen: newMenfessOpen });

        await answerCallbackQuery(cb.id, `Status Menfess sekarang: ${newMenfessOpen ? 'DIBUKA 🟢' : 'DITUTUP 🔴'}`);
        const stats = await getStats();
        const { text, replyMarkup } = buildPanelContent(stats);
        await editMessageText(chatId, messageId, text, replyMarkup);
        return res.status(200).json({ ok: true });
      }

      if (data === 'ctrl:toggle_session') {
        await answerCallbackQuery(cb.id, '⏳ Sedang mengubah status sesi...');
        await sendChatAction(chatId, 'typing');

        const session = await getSessionData();
        const newOpen = !session.isOpen;
        await safeSaveSession({ isOpen: newOpen });

        await answerCallbackQuery(cb.id, `Status Sesi sekarang: ${newOpen ? 'DIBUKA 🟢' : 'DITUTUP 🔴'}`);
        const stats = await getStats();
        const { text, replyMarkup } = buildPanelContent(stats);
        await editMessageText(chatId, messageId, text, replyMarkup);
        return res.status(200).json({ ok: true });
      }

      if (data === 'ctrl:session_plus1') {
        await answerCallbackQuery(cb.id, '⏳ Sedang menambah nomor sesi...');
        await sendChatAction(chatId, 'typing');

        const session = await getSessionData();
        const newNumber = session.sessionNumber + 1;
        await safeSaveSession({ sessionNumber: newNumber });

        await answerCallbackQuery(cb.id, `Nomor Sesi dinaikkan ke #${newNumber} ➕`);
        const stats = await getStats();
        const { text, replyMarkup } = buildPanelContent(stats);
        await editMessageText(chatId, messageId, text, replyMarkup);
        return res.status(200).json({ ok: true });
      }

      if (data === 'ctrl:refresh_panel') {
        await answerCallbackQuery(cb.id, '🔄 Memperbarui ringkasan data...');
        await sendChatAction(chatId, 'typing');

        const stats = await getStats();
        const { text, replyMarkup } = buildPanelContent(stats);
        await editMessageText(chatId, messageId, text, replyMarkup);
        return res.status(200).json({ ok: true });
      }

      if (data === 'ctrl:list_pending') {
        await answerCallbackQuery(cb.id, '⏳ Mengambil antrean kiriman pending...');
        await sendChatAction(chatId, 'typing');

        const pendingItems = await fetchPendingSubmissions(10);

        if (pendingItems.length === 0) {
          await sendMessage(chatId, '🎉 <b>Tidak ada antrean kiriman pending saat ini!</b> Semua kiriman telah diproses.', null, messageId);
          return res.status(200).json({ ok: true });
        }

        await sendMessage(chatId, `⏳ <b>Daftar ${pendingItems.length} Kiriman Pending Terbaru:</b>`, null, messageId);
        for (const item of pendingItems) {
          let msg = `<b>[${escapeSchedHtml(String(item.type || 'menfess').toUpperCase())}]</b> <code>#${escapeSchedHtml(item.trackingCode)}</code>\n`;
          if (!isNoToFromSubmission(item)) {
            msg += `<b>Untuk:</b> ${escapeSchedHtml(item.recipient)} | <b>Dari:</b> ${item.isAnonymous ? '<i>Anonim</i>' : escapeSchedHtml(item.senderAlias || 'Anonim')}\n`;
          }
          if (item.songData) {
            msg += `<b>Lagu:</b> ${escapeSchedHtml(item.songData.title)} (${escapeSchedHtml(item.songData.artist)})\n`;
          }
          msg += `<b>Pesan:</b> <i>"${escapeSchedHtml(item.message)}"</i>`;
          await sendMessage(chatId, msg, buildSubmissionButtons(item.trackingCode, item.type));
        }
        return res.status(200).json({ ok: true });
      }

      if (data.startsWith('ctrl:set_quota:')) {
        const quota = parseInt(data.replace('ctrl:set_quota:', ''));
        if (!isNaN(quota)) {
          await answerCallbackQuery(cb.id, `⏳ Sedang mengatur kuota ke ${quota}...`);
          await sendChatAction(chatId, 'typing');

          await safeSaveSession({ quotaTotal: quota });
          const stats = await getStats();
          const { text, replyMarkup } = buildPanelContent(stats);
          await editMessageText(chatId, messageId, text, replyMarkup);
        }
        return res.status(200).json({ ok: true });
      }

      // Callback: Scheduled Custom IG Posts (sched_post:<id>, sched_del:<id>, sched_run)
      const cbActor = fromUser.replace(/^@/, '');
      if (data.startsWith('sched_post:')) {
        const schedId = data.slice('sched_post:'.length).trim();
        await answerCallbackQuery(cb.id, '⏳ Memposting ke Instagram...');
        await sendChatAction(chatId, 'upload_photo');
        const existing = await getScheduledPost(schedId);
        if (!existing) {
          await sendMessage(chatId, `❌ Jadwal <code>${escapeSchedHtml(schedId)}</code> tidak ditemukan.`);
          return res.status(200).json({ ok: true });
        }
        const pub = await executePublishScheduledPost(schedId, `Telegram @${cbActor}`);
        if (pub.ok) {
          await editMessageOrCaption(
            chatId,
            cb.message,
            `✅ <b>POSTINGAN CUSTOM TAYANG DI IG!</b>\n` +
            `📌 <b>ID:</b> <code>${escapeSchedHtml(schedId)}</code>\n` +
            `🖼️ <b>Media:</b> ${escapeSchedHtml(summarizeMediaItems(existing.mediaItems))}\n` +
            `👤 <b>Dipost oleh:</b> @${escapeSchedHtml(cbActor)}\n` +
            `🆔 <b>IG Media ID:</b> <code>${escapeSchedHtml(pub.mediaId || '-')}</code>`,
            null
          );
        } else {
          await sendMessage(chatId, `❌ <b>Gagal Post Jadwal <code>${escapeSchedHtml(schedId)}</code></b>\n<code>${escapeSchedHtml(pub.error || 'Error')}</code>`);
        }
        return res.status(200).json({ ok: true });
      }

      if (data.startsWith('sched_del:')) {
        const schedId = data.slice('sched_del:'.length).trim();
        await answerCallbackQuery(cb.id, '🗑️ Jadwal dihapus');
        await removeScheduledPost(schedId);
        await editMessageOrCaption(
          chatId,
          cb.message,
          `🗑️ <b>JADWAL DIHAPUS</b>\n📌 <b>ID:</b> <code>${escapeSchedHtml(schedId)}</code>\n👤 <b>Oleh:</b> @${escapeSchedHtml(cbActor)}`,
          null
        );
        return res.status(200).json({ ok: true });
      }

      if (data === 'sched_run') {
        await answerCallbackQuery(cb.id, '⏳ Mengecek jadwal jatuh tempo...');
        const all = await listScheduledPosts();
        const nowMs = Date.now();
        const due = all.filter((p) => p.status === 'SCHEDULED' && new Date(p.scheduledAt || 0).getTime() <= nowMs);
        if (due.length === 0) {
          await sendMessage(chatId, '✅ Tidak ada jadwal posting yang jatuh tempo saat ini.');
          return res.status(200).json({ ok: true });
        }
        let okCount = 0;
        for (const p of due.slice(0, 3)) {
          const r = await executePublishScheduledPost(p.id, `Telegram @${cbActor}`);
          if (r.ok) okCount++;
        }
        await sendMessage(chatId, `🚀 Selesai memproses jadwal jatuh tempo: <b>${okCount}/${due.slice(0, 3).length}</b> berhasil tayang di IG.`);
        return res.status(200).json({ ok: true });
      }
    }

    // Auto-track member masuk / keluar grup
    if (update.message) {
      const m = update.message;
      const mChatId = m.chat?.id;
      if (mChatId && Array.isArray(m.new_chat_members)) {
        for (const nm of m.new_chat_members) {
          await recordGroupUser(mChatId, nm);
        }
      }
      if (mChatId && m.left_chat_member) {
        await removeGroupUser(mChatId, m.left_chat_member);
      }
      if (mChatId && m.from) {
        await recordGroupUser(mChatId, m.from);
      }
    }

    // =========================================================================
    // 2. HANDLE MESSAGE COMMANDS (/buka, /tutup, /status, /panel, /all, dll)
    // =========================================================================
    if (update.message && update.message.text) {
      const msg = update.message;
      const text = msg.text.trim();
      const chatId = msg.chat.id;
      const parts = text.split(/\s+/);
      
      // Hapus bot suffix grup (misal: /buka@himasefess_bot -> /buka)
      const rawCmd = parts[0].toLowerCase();
      const cmd = rawCmd.split('@')[0];
      const arg1 = parts[1];
      const arg2 = parts.slice(2).join(' ');
      const username = msg.from?.username || msg.from?.first_name || 'Pengurus';

      // Trigger cepat "@all" di pesan biasa (contoh: "@all rapat jam 8 ya")
      if (!cmd.startsWith('/')) {
        if (/(^|\s)@all\b/i.test(text)) {
          const noteText = text.replace(/(^|\s)@all\b/gi, ' ').replace(/\s+/g, ' ').trim();
          await executeTagAll(chatId, msg, noteText);
        }
        return res.status(200).json({ ok: true });
      }

      // Berikan chat action "typing" seketika
      await sendChatAction(chatId, 'typing');

      // Command: /start atau /help
      if (cmd === '/start' || cmd === '/help') {
        const helpMsg = `<b>🤖 BOT ADMIN SE.CRETFESS</b>
Halo <b>@${username}</b>! Pakai perintah simpel ini aja:

<b>⚡ PALING SERING DIPAKAI</b>
• <code>/menu</code> — Buka panel tombol (buka/tutup, kuota, antrean)
• <code>/menfess</code> — Buka / tutup Menfess (atau <code>/menfess buka</code> / <code>tutup</code>)
• <code>/songfess</code> — Buka / tutup Songfess (atau <code>/songfess buka</code> / <code>tutup</code>)
• <code>/pending</code> — Lihat pesan yang belum diproses
• <code>/status</code> — Cek status Menfess, Songfess & kuota

<b>🚀 AKSI CEPAT</b>
• <code>/all [pesan]</code> atau <code>@all</code> — Tag semua anggota grup sekaligus
• <code>/listmember</code> — Lihat daftar anggota yang di-tag
• <code>/daftar</code> / <code>/tambahmember @user</code> — Daftar/tambah anggota ke daftar tag
• <code>/jadwal</code> — Lihat & kelola jadwal posting custom IG (Foto/Video/Carousel)
• <code>/post &lt;kode&gt;</code> — Langsung post ke Feed IG
• <code>/tolak &lt;kode&gt; &lt;alasan&gt;</code> — Tolak pesan
• <code>/kuota &lt;angka&gt;</code> — Atur kuota Songfess
• <code>/jam &lt;teks&gt;</code> — Atur jam buka

<i>💡 Ketik <code>/setmenu</code> sekali buat memunculkan menu otomatis saat ketik <code>/</code> di Telegram.</i>`;
        await sendMessage(chatId, helpMsg, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /setmenu — Daftarkan menu autocomplete "/" di semua scope Telegram (default + grup + admin grup)
      if (cmd === '/setmenu') {
        const commands = [
          { command: 'all', description: 'Tag semua anggota grup (/all pesan)' },
          { command: 'menu', description: 'Buka panel tombol admin' },
          { command: 'jadwal', description: 'Kelola jadwal posting custom IG' },
          { command: 'menfess', description: 'Buka / tutup Menfess' },
          { command: 'songfess', description: 'Buka / tutup Songfess' },
          { command: 'pending', description: 'Lihat antrean pesan masuk' },
          { command: 'status', description: 'Cek status & statistik' },
          { command: 'post', description: 'Post tiket ke IG (/post KODE)' },
          { command: 'tolak', description: 'Tolak tiket (/tolak KODE alasan)' },
          { command: 'daftar', description: 'Daftarkan dirimu ke list tag /all' },
          { command: 'listmember', description: 'Lihat daftar anggota tag /all' },
          { command: 'tambahmember', description: 'Tambah @username ke list tag' },
          { command: 'hapusmember', description: 'Hapus @username dari list tag' },
          { command: 'kuota', description: 'Ubah kuota (/kuota 50)' },
          { command: 'jam', description: 'Ubah jam buka (/jam 18:00-23:00)' },
          { command: 'help', description: 'Daftar perintah singkat' }
        ];
        await Promise.all([
          callTelegram('setMyCommands', { commands }),
          callTelegram('setMyCommands', { commands, scope: { type: 'all_group_chats' } }),
          callTelegram('setMyCommands', { commands, scope: { type: 'all_chat_administrators' } })
        ]);
        await sendMessage(chatId, '✅ <b>Menu perintah otomatis Telegram berhasil dipasang!</b>\nRefresh / buka ulang chat lalu ketik <code>/</code>.', null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /all, /tagall, /everyone, /panggil — Tag semua anggota grup (chunk 5 per pesan)
      if (cmd === '/all' || cmd === '/tagall' || cmd === '/everyone' || cmd === '/panggil') {
        const noteText = parts.slice(1).join(' ').trim();
        await executeTagAll(chatId, msg, noteText);
        return res.status(200).json({ ok: true });
      }

      // Command: /daftar — Daftarkan pengirim ke daftar tag /all
      if (cmd === '/daftar') {
        if (msg.from) {
          await recordGroupUser(chatId, msg.from);
        }
        const label = msg.from?.username ? `@${msg.from.username}` : escapeSchedHtml(msg.from?.first_name || 'Kamu');
        await sendMessage(chatId, `✅ <b>${label}</b> sudah terdaftar di daftar <code>/all</code>.`, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /tambahmember atau /addtag — Tambah 1 atau lebih @username manual
      if (cmd === '/tambahmember' || cmd === '/addtag') {
        const rawTokens = parts.slice(1);
        const valid = [...new Set(rawTokens.map(sanitizeTgUsername).filter(Boolean))];
        if (valid.length === 0) {
          await sendMessage(
            chatId,
            '⚠️ Masukkan username Telegram. Contoh:\n<code>/tambahmember @budi @siti</code>',
            null,
            msg.message_id
          );
          return res.status(200).json({ ok: true });
        }
        const roster = await loadGroupRoster(chatId);
        const existingLower = new Set([
          ...Object.values(roster.users).map((u) => String(u?.username || '').toLowerCase()).filter(Boolean),
          ...roster.manualUsernames.map((u) => u.toLowerCase())
        ]);
        const added = [];
        for (const u of valid) {
          if (!existingLower.has(u.toLowerCase())) {
            roster.manualUsernames.push(u);
            existingLower.add(u.toLowerCase());
            added.push(u);
          }
        }
        if (added.length > 0) {
          await saveGroupRoster(chatId, roster);
        }
        const msgText = added.length > 0
          ? `✅ Berhasil menambahkan <b>${added.length}</b> username ke daftar <code>/all</code>:\n${added.map((u) => `• <code>@${u}</code>`).join('\n')}`
          : 'ℹ️ Semua username tersebut sudah ada di daftar <code>/all</code>.';
        await sendMessage(chatId, msgText, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /hapusmember atau /deltag — Hapus @username dari daftar /all
      if (cmd === '/hapusmember' || cmd === '/deltag') {
        const target = sanitizeTgUsername(arg1 || '');
        if (!target) {
          await sendMessage(
            chatId,
            '⚠️ Masukkan username yang mau dihapus. Contoh:\n<code>/hapusmember @budi</code>',
            null,
            msg.message_id
          );
          return res.status(200).json({ ok: true });
        }
        const roster = await loadGroupRoster(chatId);
        const targetLower = target.toLowerCase();
        let removed = false;
        const beforeManual = roster.manualUsernames.length;
        roster.manualUsernames = roster.manualUsernames.filter((u) => u.toLowerCase() !== targetLower);
        if (roster.manualUsernames.length !== beforeManual) removed = true;
        for (const [uid, entry] of Object.entries(roster.users)) {
          if (String(entry?.username || '').toLowerCase() === targetLower) {
            delete roster.users[uid];
            removed = true;
          }
        }
        if (removed) {
          await saveGroupRoster(chatId, roster);
          await sendMessage(chatId, `🗑️ <code>@${target}</code> dihapus dari daftar <code>/all</code>.`, null, msg.message_id);
        } else {
          await sendMessage(chatId, `ℹ️ <code>@${target}</code> tidak ditemukan di daftar <code>/all</code>.`, null, msg.message_id);
        }
        return res.status(200).json({ ok: true });
      }

      // Command: /listmember atau /listtag — Lihat daftar anggota tanpa ping
      if (cmd === '/listmember' || cmd === '/listtag') {
        const members = await getAllTaggableMembers(chatId);
        if (members.length === 0) {
          await sendMessage(
            chatId,
            'ℹ️ Daftar anggota <code>/all</code> masih kosong.\nKetik <code>/daftar</code> atau <code>/tambahmember @username</code>.',
            null,
            msg.message_id
          );
          return res.status(200).json({ ok: true });
        }
        const rows = members.map((m, idx) => {
          const unameStr = m.username ? `<code>@${m.username}</code>` : '<i>(tanpa username)</i>';
          return `${idx + 1}. ${escapeSchedHtml(m.name)} — ${unameStr}`;
        });
        await sendMessage(
          chatId,
          `👥 <b>DAFTAR TAG /all (${members.length} anggota)</b>\n──────────────────────\n${rows.join('\n')}\n\n<i>Gunakan <code>/all pesan</code> atau <code>@all pesan</code> untuk memanggil semua.</i>`,
          null,
          msg.message_id
        );
        return res.status(200).json({ ok: true });
      }

      // Command: /jadwal — Kelola jadwal posting custom IG (Foto, Video/Reels, Carousel)
      if (cmd === '/jadwal') {
        const all = await listScheduledPosts();
        const active = all.filter((p) => p.status === 'SCHEDULED' || p.status === 'FAILED').slice(0, 6);

        if (active.length === 0) {
          await sendMessage(
            chatId,
            `📅 <b>JADWAL POSTING CUSTOM IG</b>\n\nBelum ada jadwal posting yang menunggu.\nBuat jadwal baru lewat Panel Admin → tab <b>Jadwal IG</b> (https://secretfess.my.id).`,
            null,
            msg.message_id
          );
          return res.status(200).json({ ok: true });
        }

        const lines = ['📅 <b>ANTREAN JADWAL POSTING IG</b>', '━━━━━━━━━━━━━━━━━━━'];
        const keyboard = [];

        active.forEach((p, idx) => {
          const icon = p.status === 'FAILED' ? '⚠️' : '🕒';
          const shortCap = (p.caption || '(Tanpa caption)').replace(/\s+/g, ' ').slice(0, 60);
          lines.push(
            `${idx + 1}. ${icon} <code>${escapeSchedHtml(p.id)}</code>\n` +
            `   🖼️ ${escapeSchedHtml(summarizeMediaItems(p.mediaItems))} • ${escapeSchedHtml(formatWibDateTime(p.scheduledAt))}\n` +
            `   💬 <i>${escapeSchedHtml(shortCap)}${(p.caption || '').length > 60 ? '...' : ''}</i>`
          );
          keyboard.push([
            { text: `🚀 Post #${idx + 1} Sekarang`, callback_data: `sched_post:${p.id}` },
            { text: `🗑️ Hapus #${idx + 1}`, callback_data: `sched_del:${p.id}` },
          ]);
        });

        keyboard.push([{ text: '⚡ Publish Semua Jatuh Tempo', callback_data: 'sched_run' }]);

        await sendMessage(chatId, lines.join('\n\n'), { inline_keyboard: keyboard }, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /menu atau /panel
      if (cmd === '/menu' || cmd === '/panel') {
        const stats = await getStats();
        const { text: panelText, replyMarkup } = buildPanelContent(stats);
        await sendMessage(chatId, panelText, replyMarkup, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /post <kode> atau /postig <kode>
      if (cmd === '/post' || cmd === '/postig') {
        if (!arg1) {
          await sendMessage(chatId, '⚠️ Masukkan kode tiket. Contoh: <code>/post SF-2026-8691</code>', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }

        const safeArg = escapeSchedHtml(arg1);
        await sendChatAction(chatId, 'upload_photo');
        const progMsg = await sendMessage(chatId, `⏳ <i>Memposting #${safeArg} ke Feed Instagram...</i>`, null, msg.message_id);
        const item = await findSubmissionByCode(arg1);

        if (!item) {
          if (progMsg?.result?.message_id) await deleteMessage(chatId, progMsg.result.message_id);
          await sendMessage(chatId, `❌ Kiriman <code>#${safeArg}</code> tidak ditemukan di database.`, null, msg.message_id);
          return res.status(200).json({ ok: true });
        }

        const claim = await claimSubmissionForPublish(item.id);
        if (!claim.ok) {
          if (progMsg?.result?.message_id) await deleteMessage(chatId, progMsg.result.message_id);
          const safeCode = escapeSchedHtml(item.trackingCode);
          if (claim.reason === 'already_posted') {
            await sendMessage(chatId, `ℹ️ Tiket <code>#${safeCode}</code> sudah pernah diposting ke Instagram sebelumnya.`, null, msg.message_id);
          } else if (claim.reason === 'already_publishing') {
            await sendMessage(chatId, `⏳ Tiket <code>#${safeCode}</code> sedang diproses ke Instagram oleh admin lain.`, null, msg.message_id);
          } else if (claim.reason === 'rejected') {
            await sendMessage(chatId, `❌ Tiket <code>#${safeCode}</code> berstatus DITOLAK dan tidak dapat diposting.`, null, msg.message_id);
          } else {
            await sendMessage(chatId, `❌ Gagal mengunci tiket <code>#${safeCode}</code> sebelum publish.`, null, msg.message_id);
          }
          return res.status(200).json({ ok: true });
        }

        const igResult = await publishToInstagramFeed(item);
        if (progMsg?.result?.message_id) await deleteMessage(chatId, progMsg.result.message_id);

        if (!igResult.ok) {
          await safeUpdateSubmission(item.id, { status: claim.prevStatus || 'PENDING' });
          await sendMessage(chatId, `❌ <b>Gagal Post ke IG (#${escapeSchedHtml(item.trackingCode)})</b>\n<code>${escapeSchedHtml(igResult.error)}</code>`, null, msg.message_id);
          return res.status(200).json({ ok: true });
        }

        const note = 'Sudah tayang di website dan Feed Instagram @se.cretfess.';
        await safeUpdateSubmission(item.id, {
          status: 'POSTED',
          statusNote: note,
          igMediaId: igResult.mediaId,
          ...(igResult.permalink ? { igPermalink: igResult.permalink, instagramPostUrl: igResult.permalink } : {}),
          reviewedAt: new Date().toISOString()
        });

        const doneMarkup = igResult.permalink
          ? { inline_keyboard: [[{ text: '📸 Lihat Post di Instagram', url: igResult.permalink }]] }
          : null;
        await sendMessage(chatId, `🚀 <b>Tiket #${escapeSchedHtml(item.trackingCode)} berhasil diposting ke Feed Instagram!</b>`, doneMarkup, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /generate atau /unduh
      if (cmd === '/generate' || cmd === '/unduh') {
        if (!arg1) {
          await sendMessage(chatId, '⚠️ Masukkan kode tiket. Contoh: <code>/generate SF-2026-8691</code>', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }

        const safeArg = escapeSchedHtml(arg1);
        await sendChatAction(chatId, 'upload_photo');
        const progressMsg = await sendMessage(
          chatId, 
          `⏳ <b>Sedang memproses desain kartu #${safeArg}...</b>\nBot sedang menyiapkan dan mengunggah gambar resolusi tinggi ke grup.`, 
          null, 
          msg.message_id
        );

        const item = await findSubmissionByCode(arg1);
        if (!item) {
          if (progressMsg?.result?.message_id) await deleteMessage(chatId, progressMsg.result.message_id);
          await sendMessage(chatId, `❌ Kiriman dengan kode <code>#${safeArg}</code> tidak ditemukan di database.`, null, msg.message_id);
          return res.status(200).json({ ok: true });
        }

        if (item.cardImageUrl) {
          await sendPhoto(
            chatId, 
            item.cardImageUrl, 
            `🖼️ <b>Desain Kartu #${escapeSchedHtml(item.trackingCode)}</b>\n• <b>Untuk:</b> ${escapeSchedHtml(item.recipient)}\n• <b>Dari:</b> ${item.isAnonymous ? 'Anonim' : escapeSchedHtml(item.senderAlias || 'Anonim')}\n\nSiap diposting ke Instagram Story! 🚀`,
            buildSubmissionButtons(item.trackingCode),
            msg.message_id
          );
          if (progressMsg?.result?.message_id) await deleteMessage(chatId, progressMsg.result.message_id);
        } else {
          if (progressMsg?.result?.message_id) await deleteMessage(chatId, progressMsg.result.message_id);
          const previewUrl = `${ADMIN_BASE_URL}?preview=${encodeURIComponent(item.trackingCode)}`;
          await sendMessage(
            chatId,
            `🖼️ <b>Generate Desain #${escapeSchedHtml(item.trackingCode)}</b>\nBuka link untuk unduh kartu HD: ${escapeSchedHtml(previewUrl)}`,
            {
              inline_keyboard: [[{ text: '📥 Unduh Kartu HD', url: previewUrl }]]
            },
            msg.message_id
          );
        }
        return res.status(200).json({ ok: true });
      }

      // Command: /menfess [buka|tutup]
      if (cmd === '/menfess') {
        const sub = (arg1 || '').toLowerCase();
        if (sub === 'buka' || sub === 'open' || sub === 'on') {
          await safeSaveSession({ isMenfessOpen: true });
          await sendMessage(chatId, '🟢 <b>Menfess DIBUKA!</b> Pengunjung sekarang bisa kirim Menfess di web.', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }
        if (sub === 'tutup' || sub === 'close' || sub === 'off') {
          await safeSaveSession({ isMenfessOpen: false });
          await sendMessage(chatId, '🔴 <b>Menfess DITUTUP!</b> Form Menfess di web sekarang dikunci sementara.', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }
        const session = await getSessionData();
        const isOpen = session.isMenfessOpen !== false;
        await sendMessage(
          chatId,
          `💌 <b>Status Menfess saat ini:</b> ${isOpen ? '🟢 BUKA' : '🔴 TUTUP'}\nKlik tombol di bawah untuk mengubah:`,
          {
            inline_keyboard: [[{ text: isOpen ? '🔴 Tutup Menfess' : '🟢 Buka Menfess', callback_data: 'ctrl:toggle_menfess' }]]
          },
          msg.message_id
        );
        return res.status(200).json({ ok: true });
      }

      // Command: /songfess [buka|tutup]
      if (cmd === '/songfess') {
        const sub = (arg1 || '').toLowerCase();
        if (sub === 'buka' || sub === 'open' || sub === 'on') {
          await safeSaveSession({ isOpen: true });
          await sendMessage(chatId, '🟢 <b>Songfess DIBUKA!</b> Pengunjung sekarang bisa kirim Songfess di web.', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }
        if (sub === 'tutup' || sub === 'close' || sub === 'off') {
          await safeSaveSession({ isOpen: false });
          await sendMessage(chatId, '🔴 <b>Songfess DITUTUP!</b> Form Songfess di web sekarang dikunci.', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }
        const session = await getSessionData();
        await sendMessage(
          chatId,
          `🎵 <b>Status Songfess saat ini:</b> ${session.isOpen ? '🟢 BUKA' : '🔴 TUTUP'}\nKlik tombol di bawah untuk mengubah:`,
          {
            inline_keyboard: [[{ text: session.isOpen ? '🔴 Tutup Songfess' : '🟢 Buka Songfess', callback_data: 'ctrl:toggle_session' }]]
          },
          msg.message_id
        );
        return res.status(200).json({ ok: true });
      }

      // Command: /buka_menfess (alias)
      if (cmd === '/buka_menfess') {
        await safeSaveSession({ isMenfessOpen: true });
        await sendMessage(chatId, `🟢 <b>Pengiriman Menfess BERHASIL DIBUKA!</b>\nPengunjung sekarang bisa mengirim Menfess di website.`, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /tutup_menfess (alias)
      if (cmd === '/tutup_menfess') {
        await safeSaveSession({ isMenfessOpen: false });
        await sendMessage(chatId, `🔴 <b>Pengiriman Menfess TELAH DITUTUP.</b>\nFormulir Menfess di website sekarang dikunci sementara.`, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /buka
      if (cmd === '/buka' || cmd === '/buka_songfess') {
        await safeSaveSession({ isOpen: true });
        const stats = await getStats();
        await sendMessage(chatId, `🟢 <b>Sesi Songfess #${stats.session.sessionNumber} BERHASIL DIBUKA!</b>`, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /tutup
      if (cmd === '/tutup' || cmd === '/tutup_songfess') {
        await safeSaveSession({ isOpen: false });
        const stats = await getStats();
        await sendMessage(chatId, `🔴 <b>Sesi Songfess #${stats.session.sessionNumber} TELAH DITUTUP.</b>`, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /status
      if (cmd === '/status') {
        const stats = await getStats();
        const menfessBadge = stats.session.isMenfessOpen !== false ? '🟢 BUKA' : '🔴 TUTUP';
        const statusBadge = stats.session.isOpen ? '🟢 BUKA' : '🔴 TUTUP';
        const remaining = Math.max(0, stats.session.quotaTotal - stats.total);

        let statusMsg = `<b>📊 STATUS SE.CRETFESS</b>\n`;
        statusMsg += `──────────────────────────────\n`;
        statusMsg += `• <b>Menfess:</b> ${menfessBadge}\n`;
        statusMsg += `• <b>Songfess:</b> ${statusBadge} (Sesi #${stats.session.sessionNumber})\n`;
        statusMsg += `• <b>Kuota:</b> ${stats.total} / ${stats.session.quotaTotal} (Sisa: ${remaining})\n`;
        statusMsg += `• <b>Jam Buka:</b> ${stats.session.operatingHours}\n\n`;
        statusMsg += `<b>Antrean Pesan:</b>\n`;
        statusMsg += `• ⏳ Menunggu: <b>${stats.pending}</b>\n`;
        statusMsg += `• 🚀 Sudah Tayang: <b>${stats.posted}</b>\n`;
        statusMsg += `• ❌ Ditolak: <b>${stats.rejected}</b>`;
        await sendMessage(chatId, statusMsg, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /sesi <nomor>
      if (cmd === '/sesi') {
        const num = parseInt(arg1);
        if (isNaN(num) || num < 1) {
          await sendMessage(chatId, '⚠️ Format salah. Gunakan: <code>/sesi &lt;nomor&gt;</code> (contoh: <code>/sesi 2</code>)', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }
        await safeSaveSession({ sessionNumber: num });
        await sendMessage(chatId, `✅ <b>Nomor Sesi berhasil diubah menjadi: Sesi #${num}</b>`, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /kuota <jumlah>
      if (cmd === '/kuota') {
        const quota = parseInt(arg1);
        if (isNaN(quota) || quota < 1) {
          await sendMessage(chatId, '⚠️ Format salah. Gunakan: <code>/kuota &lt;jumlah&gt;</code> (contoh: <code>/kuota 50</code>)', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }
        await safeSaveSession({ quotaTotal: quota });
        await sendMessage(chatId, `✅ <b>Maksimal Kuota berhasil diubah menjadi: ${quota} kiriman</b>`, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /jam <teks>
      if (cmd === '/jam') {
        const hours = parts.slice(1).join(' ').trim();
        if (!hours) {
          await sendMessage(chatId, '⚠️ Format salah. Gunakan: <code>/jam 18:00 – 23:00 WIB</code>', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }
        await safeSaveSession({ operatingHours: hours });
        await sendMessage(chatId, `✅ <b>Jam Operasional diubah menjadi: ${hours}</b>`, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command: /pending
      if (cmd === '/pending') {
        const progMsg = await sendMessage(chatId, '⏳ <i>Sedang mengambil daftar antrean pending...</i>', null, msg.message_id);
        
        const pendingItems = await fetchPendingSubmissions(10);

        if (progMsg?.result?.message_id) await deleteMessage(chatId, progMsg.result.message_id);

        if (pendingItems.length === 0) {
          await sendMessage(chatId, '🎉 <b>Tidak ada antrean kiriman pending saat ini!</b> Semua kiriman telah diproses.', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }

        await sendMessage(chatId, `⏳ <b>Daftar ${pendingItems.length} Kiriman Pending Terbaru:</b>`, null, msg.message_id);
        for (const item of pendingItems) {
          let pMsg = `<b>[${escapeSchedHtml(String(item.type || 'menfess').toUpperCase())}]</b> <code>#${escapeSchedHtml(item.trackingCode)}</code>\n`;
          if (!isNoToFromSubmission(item)) {
            pMsg += `<b>Untuk:</b> ${escapeSchedHtml(item.recipient)} | <b>Dari:</b> ${item.isAnonymous ? '<i>Anonim</i>' : escapeSchedHtml(item.senderAlias || 'Anonim')}\n`;
          }
          if (item.songData) {
            pMsg += `<b>Lagu:</b> ${escapeSchedHtml(item.songData.title)} (${escapeSchedHtml(item.songData.artist)})\n`;
          }
          pMsg += `<b>Pesan:</b> <i>"${escapeSchedHtml(item.message)}"</i>`;
          await sendMessage(chatId, pMsg, buildSubmissionButtons(item.trackingCode, item.type));
        }
        return res.status(200).json({ ok: true });
      }

      // Command: /detail <kode>
      if (cmd === '/detail') {
        if (!arg1) {
          await sendMessage(chatId, '⚠️ Masukkan kode tiket. Contoh: <code>/detail SF-2026-1234</code>', null, msg.message_id);
          return res.status(200).json({ ok: true });
        }

        const safeArg = escapeSchedHtml(arg1);
        const progMsg = await sendMessage(chatId, `⏳ <i>Mencari data #${safeArg}...</i>`, null, msg.message_id);
        const item = await findSubmissionByCode(arg1);
        if (progMsg?.result?.message_id) await deleteMessage(chatId, progMsg.result.message_id);

        if (!item) {
          await sendMessage(chatId, `❌ Kiriman dengan kode <code>#${safeArg}</code> tidak ditemukan di database.`, null, msg.message_id);
          return res.status(200).json({ ok: true });
        }

        let detailMsg = `<b>DETAIL KIRIMAN #${escapeSchedHtml(item.trackingCode)}</b>\n`;
        detailMsg += `──────────────────────────────\n`;
        detailMsg += `<b>Tipe:</b> ${escapeSchedHtml(String(item.type || 'menfess').toUpperCase())}\n`;
        detailMsg += `<b>Status:</b> <b>${escapeSchedHtml(item.status)}</b>\n`;
        if (!isNoToFromSubmission(item)) {
          detailMsg += `<b>Penerima:</b> ${escapeSchedHtml(item.recipient)}\n`;
          detailMsg += `<b>Pengirim:</b> ${item.isAnonymous ? '<i>Anonim</i>' : escapeSchedHtml(item.senderAlias || 'Anonim')}\n`;
        }
        detailMsg += `<b>Kategori:</b> ${escapeSchedHtml(item.category || 'general')}\n\n`;

        if (item.songData) {
          detailMsg += `<b>Lagu:</b> ${escapeSchedHtml(item.songData.title)}\n`;
          detailMsg += `<b>Artis:</b> ${escapeSchedHtml(item.songData.artist)}\n`;
          if (item.songData.formattedTimeRange) {
            detailMsg += `<b>Potongan Musik:</b> ${escapeSchedHtml(item.songData.formattedTimeRange)}\n`;
          }
        }
        detailMsg += `<b>Isi Pesan:</b>\n<blockquote>${escapeSchedHtml(item.message)}</blockquote>\n`;
        if (item.statusNote) {
          detailMsg += `\n<b>Catatan Status:</b> <i>${escapeSchedHtml(item.statusNote)}</i>\n`;
        }

        await sendMessage(chatId, detailMsg, buildSubmissionButtons(item.trackingCode, item.type), msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Command moderasi: /tolak, /reject, /posted, /ready, /approve, /design
      if (cmd === '/tolak' || cmd === '/reject' || cmd === '/posted' || cmd === '/ready' || cmd === '/approve' || cmd === '/design') {
        if (!arg1) {
          await sendMessage(chatId, `⚠️ Masukkan kode tiket. Contoh: <code>${cmd} SF-2026-1234</code>`, null, msg.message_id);
          return res.status(200).json({ ok: true });
        }

        const progMsg = await sendMessage(chatId, `⏳ <i>Memproses update status #${arg1}...</i>`, null, msg.message_id);
        const item = await findSubmissionByCode(arg1);
        if (progMsg?.result?.message_id) await deleteMessage(chatId, progMsg.result.message_id);

        if (!item) {
          await sendMessage(chatId, `❌ Kiriman dengan kode <code>#${arg1}</code> tidak ditemukan di database.`, null, msg.message_id);
          return res.status(200).json({ ok: true });
        }

        let newStatus = 'READY';
        let note = 'Disetujui oleh Admin.';

        if (cmd === '/design') {
          newStatus = 'DESIGNED';
          note = 'Sedang disiapkan oleh Admin.';
        } else if (cmd === '/posted') {
          newStatus = 'POSTED';
          note = 'Sudah tayang di @se.cretfess.';
        } else if (cmd === '/reject' || cmd === '/tolak') {
          newStatus = 'REJECTED';
          note = arg2 || 'Ditolak oleh Admin karena belum sesuai aturan komunitas.';
        }

        await safeUpdateSubmission(item.id, {
          status: newStatus,
          statusNote: note,
          reviewedAt: new Date().toISOString()
        });

        await sendMessage(chatId, `✅ <b>Tiket #${item.trackingCode} berhasil diubah statusnya menjadi: ${newStatus}</b>\nCatatan: <i>${note}</i>`, null, msg.message_id);
        return res.status(200).json({ ok: true });
      }

      // Fallback untuk command asing yang diawali '/'
      await sendMessage(
        chatId, 
        `❓ Perintah <code>${cmd}</code> tidak dikenali.\nKetik <code>/help</code> atau <code>/panel</code> untuk membuka daftar fitur kontrol bot.`, 
        null, 
        msg.message_id
      );
      return res.status(200).json({ ok: true });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[Webhook error]:', err);
    return res.status(200).json({ ok: false, error: err.message });
  }
}
