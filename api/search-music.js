import { applySecurityHeaders, checkDistributedRateLimit } from './_lib/security.js';

function cleanTrackTitle(raw) {
  return String(raw || '')
    .replace(/\s*\((?:feat\.?|ft\.?|with|from|remaster|radio edit|explicit|single version)[^)]*\)/gi, '')
    .replace(/\s*\[(?:feat\.?|ft\.?|remaster)[^\]]*\]/gi, '')
    .trim();
}

function formatTimeLabel(sec) {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function parseSyncedLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const lines = [];
  const lineRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for (const rawLine of lrcText.split(/\r?\n/)) {
    const matches = [...rawLine.matchAll(lineRe)];
    if (matches.length === 0) continue;
    const text = rawLine.replace(lineRe, '').trim();
    if (!text) continue;
    for (const m of matches) {
      const mins = Number(m[1]);
      const secs = Number(m[2]);
      const frac = m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0;
      const timeSec = Math.round((mins * 60 + secs + frac) * 10) / 10;
      lines.push({
        timeSec,
        timeLabel: formatTimeLabel(timeSec),
        text,
      });
    }
  }
  lines.sort((a, b) => a.timeSec - b.timeSec);
  return lines.slice(0, 260);
}

async function fetchJsonWithTimeout(url, timeoutMs = 5500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SeCretfess/1.0 (https://secretfess.my.id)',
      },
    });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function handleLyricsLookup(req, res) {
  const title = String(req.query?.title || '').trim().slice(0, 120);
  const artist = String(req.query?.artist || '').trim().slice(0, 100);
  const duration = Number(req.query?.duration) || 0;

  if (!title || !artist) {
    return res.status(200).json({ ok: true, found: false, lines: [] });
  }

  try {
    let matched = null;
    const cleanedTitle = cleanTrackTitle(title);

    // 1. Exact LRCLIB lookup (track_name + artist_name + duration)
    const exactParams = new URLSearchParams({
      track_name: cleanedTitle || title,
      artist_name: artist,
    });
    if (duration > 10 && duration < 1800) {
      exactParams.set('duration', String(Math.round(duration)));
    }

    const exactRes = await fetchJsonWithTimeout(`https://lrclib.net/api/get?${exactParams.toString()}`);
    if (exactRes.ok && exactRes.data?.syncedLyrics) {
      matched = exactRes.data;
    }

    // 2. Fallback search if exact duration/title didn't match
    if (!matched) {
      const searchParams = new URLSearchParams({
        track_name: cleanedTitle || title,
        artist_name: artist,
      });
      const searchRes = await fetchJsonWithTimeout(`https://lrclib.net/api/search?${searchParams.toString()}`);
      if (searchRes.ok && Array.isArray(searchRes.data)) {
        const candidates = searchRes.data.filter((item) => Boolean(item?.syncedLyrics));
        if (candidates.length > 0) {
          if (duration > 10) {
            candidates.sort(
              (a, b) =>
                Math.abs((Number(a.duration) || duration) - duration) -
                Math.abs((Number(b.duration) || duration) - duration)
            );
          }
          matched = candidates[0];
        }
      }
    }

    const lines = matched?.syncedLyrics ? parseSyncedLrc(matched.syncedLyrics) : [];
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json({
      ok: true,
      found: lines.length > 0,
      durationSec: matched?.duration ? Math.round(Number(matched.duration)) : duration || 210,
      lines,
    });
  } catch (err) {
    console.error('[api/search-music lyrics] error:', err);
    return res.status(200).json({ ok: true, found: false, lines: [] });
  }
}

export default async function handler(req, res) {
  if (!applySecurityHeaders(req, res, 'GET,OPTIONS')) return;

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Distributed per-IP rate limit: max 30 music/lyrics requests per minute
  const rl = await checkDistributedRateLimit(req, { bucket: 'search_music', limit: 30, windowMs: 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ error: 'Terlalu banyak pencarian. Tunggu sebentar ya.' });
  }

  if (req.query?.mode === 'lyrics') {
    return handleLyricsLookup(req, res);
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
