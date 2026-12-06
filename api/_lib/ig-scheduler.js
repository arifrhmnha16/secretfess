import { initializeApp, getApps } from 'firebase/app';
import {
  getFirestore,
  collection,
  getDocs,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  runTransaction,
} from 'firebase/firestore';
import { assertSafeExternalUrl } from './security.js';

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID,
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const db = getFirestore(app);

const IG_GRAPH_VERSION = process.env.IG_GRAPH_VERSION || 'v21.0';
const COLLECTION_NAME = 'scheduled_posts';

export function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatWibDateTime(isoString) {
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return String(isoString || '-');
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d) + ' WIB';
  } catch {
    return String(isoString || '-');
  }
}

export function generateScheduledId() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `IG-${stamp}-${rand}`;
}

export async function listScheduledPosts() {
  const snap = await getDocs(collection(db, COLLECTION_NAME));
  const items = [];
  snap.forEach((d) => {
    items.push({ id: d.id, ...d.data() });
  });
  return items.sort((a, b) => {
    const aTime = new Date(a.scheduledAt || a.createdAt || 0).getTime();
    const bTime = new Date(b.scheduledAt || b.createdAt || 0).getTime();
    return bTime - aTime;
  });
}

export async function getScheduledPost(id) {
  const ref = doc(db, COLLECTION_NAME, String(id));
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() };
}

export async function saveScheduledPost(post) {
  const ref = doc(db, COLLECTION_NAME, String(post.id));
  await setDoc(ref, post, { merge: true });
  return post;
}

export async function updateScheduledPost(id, updates) {
  const ref = doc(db, COLLECTION_NAME, String(id));
  await updateDoc(ref, updates);
}

export async function removeScheduledPost(id) {
  const ref = doc(db, COLLECTION_NAME, String(id));
  await deleteDoc(ref);
}

function buildInstagramImageUrl(rawUrl, ratio = '3:4') {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (url.includes('res.cloudinary.com') && url.includes('/image/upload/')) {
    const marker = '/image/upload/';
    const idx = url.indexOf(marker);
    const prefix = url.slice(0, idx + marker.length);
    const rest = url.slice(idx + marker.length);
    if (!rest.startsWith('f_jpg,')) {
      const dim = ratio === '4:5' ? 'w_1080,h_1350' : 'w_1080,h_1440';
      return `${prefix}f_jpg,q_90,${dim},c_limit/${rest}`;
    }
  }
  return url;
}

function buildInstagramVideoUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (url.includes('res.cloudinary.com') && url.includes('/video/upload/')) {
    const marker = '/video/upload/';
    const idx = url.indexOf(marker);
    const prefix = url.slice(0, idx + marker.length);
    const rest = url.slice(idx + marker.length);
    if (!rest.startsWith('f_mp4,')) {
      return `${prefix}f_mp4,vc_h264,ac_aac,q_auto/${rest}`;
    }
  }
  return url;
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForContainer(baseUrl, containerId, igAccessToken, isVideo = false) {
  const maxAttempts = isVideo ? 22 : 6;
  const delayMs = isVideo ? 2000 : 1200;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const statusRes = await fetch(
        `${baseUrl}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(igAccessToken)}`
      );
      const statusData = await statusRes.json();
      if (statusData?.status_code === 'FINISHED') return { ok: true };
      if (statusData?.status_code === 'ERROR' || statusData?.status_code === 'EXPIRED') {
        return {
          ok: false,
          error: `IG gagal memproses media (${statusData.status_code}${statusData.status ? `: ${statusData.status}` : ''}).`,
        };
      }
    } catch {
      // ignore transient network hiccup while polling
    }
    await sleep(delayMs);
  }
  return { ok: true };
}

async function createMediaContainer(baseUrl, igUserId, igAccessToken, mediaItem, options = {}) {
  const { caption, isCarouselItem = false, isSingleReel = false } = options;
  const isVideo = String(mediaItem.mediaType || 'IMAGE').toUpperCase() === 'VIDEO';

  if (isVideo) {
    const videoUrl = buildInstagramVideoUrl(mediaItem.url);
    const body = {
      media_type: isSingleReel ? 'REELS' : 'VIDEO',
      video_url: videoUrl,
      ...(isCarouselItem ? { is_carousel_item: true } : {}),
      ...(isSingleReel ? { share_to_feed: true } : {}),
      ...(caption ? { caption } : {}),
      access_token: igAccessToken,
    };

    const res = await fetch(`${baseUrl}/${igUserId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.id) {
      return { ok: false, error: data?.error?.message || `HTTP ${res.status}` };
    }
    return { ok: true, id: data.id, isVideo: true };
  }

  // Image container (try 3:4 / natural first, fallback 4:5 if Meta rejects aspect ratio)
  const makeImgBody = (imgUrl) => ({
    image_url: imgUrl,
    ...(isCarouselItem ? { is_carousel_item: true } : {}),
    ...(caption ? { caption } : {}),
    access_token: igAccessToken,
  });

  let res = await fetch(`${baseUrl}/${igUserId}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(makeImgBody(buildInstagramImageUrl(mediaItem.url, '3:4'))),
  });
  let data = await res.json();

  if ((!res.ok || !data.id) && /aspect ratio/i.test(data?.error?.message || '')) {
    const paddedUrl = mediaItem.url.includes('res.cloudinary.com') && mediaItem.url.includes('/image/upload/')
      ? mediaItem.url.replace('/image/upload/', '/image/upload/f_jpg,q_90,w_1080,h_1350,c_pad,b_rgb:FAF7F2/')
      : mediaItem.url;
    res = await fetch(`${baseUrl}/${igUserId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeImgBody(paddedUrl)),
    });
    data = await res.json();
  }

  if (!res.ok || !data.id) {
    return { ok: false, error: data?.error?.message || `HTTP ${res.status}` };
  }
  return { ok: true, id: data.id, isVideo: false };
}

/**
 * Publishes Single Photo, Single Video (Reels), or Mixed Photo+Video Carousel to Instagram.
 */
export async function publishCustomPostToInstagram(post) {
  const igUserId = process.env.IG_USER_ID;
  const igAccessToken = process.env.IG_ACCESS_TOKEN;

  if (!igUserId || !igAccessToken || igUserId.includes('your_') || igAccessToken.includes('your_')) {
    return { ok: false, error: 'IG_USER_ID / IG_ACCESS_TOKEN belum diatur di Vercel.' };
  }

  const mediaItems = Array.isArray(post.mediaItems) ? post.mediaItems.slice(0, 10) : [];
  if (mediaItems.length === 0) {
    return { ok: false, error: 'Tidak ada foto atau video untuk diposting.' };
  }

  // Re-validate every media URL against SSRF & Cloudinary allowlist before sending to Meta Graph API
  for (let i = 0; i < mediaItems.length; i++) {
    const check = await assertSafeExternalUrl(mediaItems[i]?.url, ['res.cloudinary.com']);
    if (!check.safe) {
      return { ok: false, error: `Media slide ${i + 1} tidak diizinkan: ${check.reason}` };
    }
  }

  const caption = String(post.caption || '').slice(0, 2200);
  const baseUrl = `https://graph.facebook.com/${IG_GRAPH_VERSION}`;
  let creationId = null;

  if (mediaItems.length === 1) {
    const single = mediaItems[0];
    const isVideo = String(single.mediaType || 'IMAGE').toUpperCase() === 'VIDEO';
    const created = await createMediaContainer(baseUrl, igUserId, igAccessToken, single, {
      caption,
      isSingleReel: isVideo,
    });
    if (!created.ok) return { ok: false, error: `Gagal buat container IG: ${created.error}` };
    const ready = await waitForContainer(baseUrl, created.id, igAccessToken, isVideo);
    if (!ready.ok) return ready;
    creationId = created.id;
  } else {
    // Mixed Photo + Video Carousel (2..10 items)
    const childIds = [];
    for (let i = 0; i < mediaItems.length; i++) {
      const item = mediaItems[i];
      const isVideo = String(item.mediaType || 'IMAGE').toUpperCase() === 'VIDEO';
      const child = await createMediaContainer(baseUrl, igUserId, igAccessToken, item, {
        isCarouselItem: true,
      });
      if (!child.ok) {
        return { ok: false, error: `Gagal buat slide ${i + 1}: ${child.error}` };
      }
      const ready = await waitForContainer(baseUrl, child.id, igAccessToken, isVideo);
      if (!ready.ok) {
        return { ok: false, error: `Slide ${i + 1} gagal diproses: ${ready.error}` };
      }
      childIds.push(child.id);
    }

    const carouselRes = await fetch(`${baseUrl}/${igUserId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        media_type: 'CAROUSEL',
        children: childIds.join(','),
        caption,
        access_token: igAccessToken,
      }),
    });
    const carouselData = await carouselRes.json();
    if (!carouselRes.ok || !carouselData.id) {
      return { ok: false, error: `Gagal buat Carousel IG: ${carouselData?.error?.message || `HTTP ${carouselRes.status}`}` };
    }
    const parentReady = await waitForContainer(baseUrl, carouselData.id, igAccessToken, false);
    if (!parentReady.ok) return parentReady;
    creationId = carouselData.id;
  }

  const publishRes = await fetch(`${baseUrl}/${igUserId}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      creation_id: creationId,
      access_token: igAccessToken,
    }),
  });
  const publishData = await publishRes.json();
  if (!publishRes.ok || !publishData.id) {
    return {
      ok: false,
      error: `Gagal publish IG: ${publishData?.error?.message || `HTTP ${publishRes.status}`}`,
    };
  }

  return { ok: true, mediaId: publishData.id, slideCount: mediaItems.length };
}

export async function notifyTelegramGroup(text, replyMarkup) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN || process.env.VITE_TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID || process.env.VITE_TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) return null;

  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    });
    return await res.json();
  } catch {
    return null;
  }
}

export async function executePublishScheduledPost(id, triggeredBy = 'cron') {
  const safeId = String(id || '').trim();
  if (!safeId || safeId.includes('/')) {
    return { ok: false, error: 'ID jadwal tidak valid.' };
  }

  // Atomic Firestore transaction claim prevents concurrent double-publish or publishing REJECTED items
  const ref = doc(db, COLLECTION_NAME, safeId);
  let claim;
  try {
    claim = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return { state: 'missing' };
      const data = { id: snap.id, ...snap.data() };
      if (data.status === 'POSTED' || data.igMediaId) {
        return { state: 'posted', post: data };
      }
      if (data.status === 'PUBLISHING') {
        return { state: 'publishing', post: data };
      }
      if (data.status === 'REJECTED') {
        return { state: 'rejected', post: data };
      }
      tx.update(ref, { status: 'PUBLISHING', errorMessage: '' });
      return { state: 'claimed', post: data };
    });
  } catch (txErr) {
    return { ok: false, error: `Gagal mengunci jadwal: ${txErr?.message || 'transaction error'}` };
  }

  if (claim.state === 'missing') return { ok: false, error: 'Jadwal tidak ditemukan.' };
  if (claim.state === 'posted') {
    return { ok: true, alreadyPosted: true, mediaId: claim.post.igMediaId };
  }
  if (claim.state === 'publishing') {
    return { ok: false, error: 'Jadwal ini sedang diproses oleh eksekusi lain.' };
  }
  if (claim.state === 'rejected') {
    return { ok: false, error: 'Jadwal berstatus REJECTED tidak dapat dipublish.' };
  }

  const post = claim.post;

  const result = await publishCustomPostToInstagram(post);
  if (result.ok) {
    const postedAt = new Date().toISOString();
    await updateScheduledPost(id, {
      status: 'POSTED',
      igMediaId: result.mediaId,
      postedAt,
      errorMessage: '',
    });

    const mediaSummary = summarizeMediaItems(post.mediaItems);
    await notifyTelegramGroup(
      `🚀 <b>POSTINGAN CUSTOM TAYANG DI IG!</b>\n` +
      `━━━━━━━━━━━━━━━━━━━\n` +
      `📌 <b>ID:</b> <code>${escapeHtml(post.id)}</code>\n` +
      `🖼️ <b>Media:</b> ${escapeHtml(mediaSummary)}\n` +
      `🕒 <b>Tayang:</b> ${escapeHtml(formatWibDateTime(postedAt))}\n` +
      `🤖 <b>Pemicu:</b> ${escapeHtml(triggeredBy)}\n` +
      `🆔 <b>IG Media ID:</b> <code>${escapeHtml(result.mediaId)}</code>`
    );
    return { ok: true, mediaId: result.mediaId, postedAt };
  }

  await updateScheduledPost(id, {
    status: 'FAILED',
    errorMessage: result.error || 'Gagal publish ke Instagram.',
  });

  await notifyTelegramGroup(
    `⚠️ <b>JADWAL POSTING IG GAGAL</b>\n` +
    `📌 <b>ID:</b> <code>${escapeHtml(post.id)}</code>\n` +
    `❗ <b>Alasan:</b> ${escapeHtml(result.error || 'Unknown error')}`,
    {
      inline_keyboard: [[
        { text: '🔄 Coba Post Lagi', callback_data: `sched_post:${post.id}` },
        { text: '🗑️ Hapus', callback_data: `sched_del:${post.id}` },
      ]],
    }
  );
  return { ok: false, error: result.error };
}

export function summarizeMediaItems(mediaItems) {
  const items = Array.isArray(mediaItems) ? mediaItems : [];
  const photos = items.filter((m) => String(m.mediaType || 'IMAGE').toUpperCase() !== 'VIDEO').length;
  const videos = items.filter((m) => String(m.mediaType || 'IMAGE').toUpperCase() === 'VIDEO').length;
  if (items.length === 1 && videos === 1) return '1 Video (Reels)';
  if (items.length === 1 && photos === 1) return '1 Foto';
  const parts = [];
  if (photos > 0) parts.push(`${photos} Foto`);
  if (videos > 0) parts.push(`${videos} Video`);
  return `Carousel (${parts.join(' + ')})`;
}
