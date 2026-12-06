import { applySecurityHeaders, checkDistributedRateLimit } from './_lib/security.js';

export default async function handler(req, res) {
  if (!applySecurityHeaders(req, res, 'GET,OPTIONS')) return;

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Distributed per-IP rate limit: max 30 music searches per minute
  const rl = await checkDistributedRateLimit(req, { bucket: 'search_music', limit: 30, windowMs: 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ error: 'Terlalu banyak pencarian. Tunggu sebentar ya.' });
  }

  const q = String(req.query?.q || '').trim().slice(0, 100);
  if (!q) {
    return res.status(200).json({ results: [] });
  }

  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&country=ID&limit=10`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const upstream = await fetch(url, {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SeCretfess/1.0'
      }
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: `Upstream iTunes error (${upstream.status})` });
    }

    const data = await upstream.json();
    const raw = Array.isArray(data?.results) ? data.results : [];

    const results = raw
      .filter((r) => Boolean(r.trackId && r.trackName && r.artistName))
      .map((r) => ({
        id: String(r.trackId),
        title: String(r.trackName),
        artist: String(r.artistName),
        album: String(r.collectionName || ''),
        artworkUrl: String(r.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
        previewUrl: r.previewUrl || undefined,
        durationSec: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : 210
      }));

    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return res.status(200).json({ results });
  } catch (err) {
    console.error('[api/search-music] error:', err);
    return res.status(500).json({ error: 'Gagal memuat katalog musik.' });
  }
}
