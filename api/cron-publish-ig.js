import {
  listScheduledPosts,
  executePublishScheduledPost,
} from './_lib/ig-scheduler.js';
import {
  applySecurityHeaders,
  checkDistributedRateLimit,
  timingSafeEqualStr,
} from './_lib/security.js';

export default async function handler(req, res) {
  if (!applySecurityHeaders(req, res, 'GET,POST,OPTIONS')) return;
  if (req.method === 'OPTIONS') return res.status(200).end();

  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  // Mandatory fail-closed CRON_SECRET guard (header-only, constant-time comparison)
  const expectedSecret = (process.env.CRON_SECRET || '').trim();
  if (!expectedSecret) {
    return res.status(503).json({ ok: false, error: 'CRON_SECRET belum dikonfigurasi.' });
  }
  const provided = String(
    req.headers['x-cron-secret'] ||
    (req.headers.authorization || '').replace(/^Bearer\s+/i, '') ||
    ''
  ).trim();
  if (!provided || !timingSafeEqualStr(provided, expectedSecret)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized cron call' });
  }

  // Distributed rate limit: max 10 cron runs per 5 minutes globally
  const rl = await checkDistributedRateLimit(req, {
    bucket: 'cron_publish_ig',
    limit: 10,
    windowMs: 5 * 60 * 1000,
    keyOverride: 'global',
  });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Terlalu sering memicu cron.' });
  }

  try {
    const now = Date.now();
    const allPosts = await listScheduledPosts();
    const duePosts = allPosts.filter((p) => {
      if (p.status !== 'SCHEDULED') return false;
      const schedMs = new Date(p.scheduledAt || 0).getTime();
      return Number.isFinite(schedMs) && schedMs <= now;
    });

    if (duePosts.length === 0) {
      return res.status(200).json({
        ok: true,
        checked: allPosts.length,
        publishedCount: 0,
        message: 'Tidak ada jadwal jatuh tempo.',
      });
    }

    const results = [];
    // Process up to 3 due posts per invocation to stay safely within serverless timeout
    for (const post of duePosts.slice(0, 3)) {
      const r = await executePublishScheduledPost(post.id, 'Auto-Schedule Cron');
      results.push({ id: post.id, ok: Boolean(r.ok) });
    }

    return res.status(200).json({
      ok: true,
      checked: allPosts.length,
      dueCount: duePosts.length,
      publishedCount: results.filter((r) => r.ok).length,
      results,
    });
  } catch (err) {
    console.error('[cron-publish-ig error]', err);
    return res.status(500).json({ ok: false, error: 'Cron execution failed' });
  }
}
