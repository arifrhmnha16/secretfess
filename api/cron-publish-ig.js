import {
  listScheduledPosts,
  executePublishScheduledPost,
} from './_lib/ig-scheduler.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  // Optional secret guard if CRON_SECRET is configured in Vercel Env
  const expectedSecret = process.env.CRON_SECRET || '';
  if (expectedSecret) {
    const provided =
      req.headers['x-cron-secret'] ||
      (req.headers.authorization || '').replace(/^Bearer\s+/i, '') ||
      req.query.secret ||
      '';
    if (String(provided) !== expectedSecret) {
      return res.status(401).json({ ok: false, error: 'Unauthorized cron call' });
    }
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
      results.push({ id: post.id, ...r });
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
    return res.status(500).json({ ok: false, error: err?.message || 'Cron execution failed' });
  }
}
