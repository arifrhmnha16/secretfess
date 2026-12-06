import { verifyTokenAsync } from './admin-auth.js';
import { applySecurityHeaders, isSafeExternalUrl } from './_lib/security.js';
import {
  listScheduledPosts,
  getScheduledPost,
  saveScheduledPost,
  updateScheduledPost,
  removeScheduledPost,
  generateScheduledId,
  executePublishScheduledPost,
  notifyTelegramGroup,
  summarizeMediaItems,
  formatWibDateTime,
  escapeHtml,
} from './_lib/ig-scheduler.js';

function getBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

export default async function handler(req, res) {
  if (!applySecurityHeaders(req, res, 'GET,POST,PATCH,DELETE,OPTIONS')) return;

  if (req.method === 'OPTIONS') return res.status(200).end();

  const verified = await verifyTokenAsync(getBearerToken(req), req);
  if (!verified) {
    return res.status(401).json({ ok: false, error: 'Sesi admin tidak valid. Silakan login ulang.' });
  }

  try {
    if (req.method === 'GET') {
      const posts = await listScheduledPosts();
      return res.status(200).json({ ok: true, posts });
    }

    if (req.method === 'POST') {
      const { caption = '', mediaItems = [], scheduledAt, postNow = false } = req.body || {};

      if (!Array.isArray(mediaItems) || mediaItems.length === 0) {
        return res.status(400).json({ ok: false, error: 'Upload minimal 1 foto atau video.' });
      }
      if (mediaItems.length > 10) {
        return res.status(400).json({ ok: false, error: 'Maksimal 10 slide per postingan Instagram.' });
      }

      // Strict SSRF protection: only allow HTTPS Cloudinary URLs
      const normalizedMedia = mediaItems
        .filter((m) => m && isSafeExternalUrl(m.url, ['res.cloudinary.com']))
        .map((m) => ({
          url: m.url,
          mediaType: String(m.mediaType || 'IMAGE').toUpperCase() === 'VIDEO' ? 'VIDEO' : 'IMAGE',
          ...(m.thumbUrl && isSafeExternalUrl(m.thumbUrl, ['res.cloudinary.com'])
            ? { thumbUrl: m.thumbUrl }
            : {}),
        }));

      if (normalizedMedia.length === 0) {
        return res.status(400).json({ ok: false, error: 'URL media tidak valid.' });
      }

      const nowIso = new Date().toISOString();
      const targetIso = postNow ? nowIso : (scheduledAt ? new Date(scheduledAt).toISOString() : nowIso);
      const id = generateScheduledId();

      const newPost = {
        id,
        caption: String(caption || '').slice(0, 2200),
        mediaItems: normalizedMedia,
        scheduledAt: targetIso,
        status: 'SCHEDULED',
        createdBy: verified.role || 'admin',
        createdAt: nowIso,
      };

      await saveScheduledPost(newPost);

      if (postNow) {
        const pub = await executePublishScheduledPost(id, 'Admin Dashboard (Langsung)');
        const updated = await getScheduledPost(id);
        return res.status(pub.ok ? 200 : 500).json({
          ok: pub.ok,
          post: updated,
          mediaId: pub.mediaId,
          error: pub.error,
        });
      }

      // Notify Telegram group with 1-click manage buttons
      const summary = summarizeMediaItems(normalizedMedia);
      const previewCaption = newPost.caption.length > 140
        ? newPost.caption.slice(0, 140) + '...'
        : (newPost.caption || '(Tanpa caption)');

      await notifyTelegramGroup(
        `📅 <b>JADWAL POSTING IG BARU</b>\n` +
        `━━━━━━━━━━━━━━━━━━━\n` +
        `📌 <b>ID:</b> <code>${escapeHtml(id)}</code>\n` +
        `🖼️ <b>Media:</b> ${escapeHtml(summary)}\n` +
        `🕒 <b>Jadwal:</b> ${escapeHtml(formatWibDateTime(targetIso))}\n\n` +
        `💬 <b>Caption:</b>\n${escapeHtml(previewCaption)}`,
        {
          inline_keyboard: [[
            { text: '🚀 Post Sekarang', callback_data: `sched_post:${id}` },
            { text: '🗑️ Hapus Jadwal', callback_data: `sched_del:${id}` },
          ]],
        }
      );

      return res.status(200).json({ ok: true, post: newPost });
    }

    if (req.method === 'PATCH') {
      const { id, action, scheduledAt, caption } = req.body || {};
      if (!id) return res.status(400).json({ ok: false, error: 'ID jadwal wajib diisi.' });

      if (action === 'publish_now') {
        const pub = await executePublishScheduledPost(id, 'Admin Dashboard');
        const updated = await getScheduledPost(id);
        return res.status(pub.ok ? 200 : 500).json({
          ok: pub.ok,
          post: updated,
          mediaId: pub.mediaId,
          error: pub.error,
        });
      }

      const updates = {};
      if (scheduledAt) {
        updates.scheduledAt = new Date(scheduledAt).toISOString();
        updates.status = 'SCHEDULED';
        updates.errorMessage = '';
      }
      if (typeof caption === 'string') {
        updates.caption = caption.slice(0, 2200);
      }

      await updateScheduledPost(id, updates);
      const updated = await getScheduledPost(id);
      return res.status(200).json({ ok: true, post: updated });
    }

    if (req.method === 'DELETE') {
      const id = req.query.id || req.body?.id;
      if (!id) return res.status(400).json({ ok: false, error: 'ID jadwal wajib diisi.' });
      await removeScheduledPost(String(id));
      return res.status(200).json({ ok: true, deletedId: String(id) });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    console.error('[scheduled-posts API error]', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Internal server error' });
  }
}
