// Vercel Serverless Function — Synced Lyrics Proxy (LRCLIB)
// Returns timestamped LRC lines + plain lyrics without mobile CORS issues.

const CACHE = new Map();
const CACHE_TTL_MS = 15 * 60 * 1000;

function parseLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const lines = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)/;

  for (const rawLine of lrcText.split(/\r?\n/)) {
    const match = rawLine.match(regex);
    if (!match) continue;
    const mins = parseInt(match[1], 10);
    const secs = parseInt(match[2], 10);
    const text = (match[4] || '').trim();
    if (!text) continue;
    lines.push({
      time: mins * 60 + secs,
      text,
    });
  }
  return lines;
}

function cleanTrackTitle(title) {
  return String(title || '')
    .replace(/\s*\((?:feat\.?|ft\.?|with|remix|live|acoustic|remastered|version|official|audio)[^)]*\)/gi, '')
    .replace(/\s*\[(?:feat\.?|ft\.?|remix|live|official)[^\]]*\]/gi, '')
    .trim();
}

async function fetchJsonWithTimeout(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Secretfess/1.0 (https://secretfess.my.id)',
        'Accept': 'application/json',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const title = String(req.query.title || '').trim();
  const artist = String(req.query.artist || '').trim();
  const durationSec = Number(req.query.duration || 0);

  if (!title) {
    return res.status(400).json({ synced: [], plain: null });
  }

  const cacheKey = `${title.toLowerCase()}|${artist.toLowerCase()}`;
  const cached = CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=86400');
    return res.status(200).json(cached.data);
  }

  const cleanedTitle = cleanTrackTitle(title);
  let best = null;

  // 1. Try exact match via /api/get
  if (artist) {
    const getParams = new URLSearchParams({
      track_name: cleanedTitle || title,
      artist_name: artist,
    });
    if (durationSec > 20) getParams.set('duration', String(Math.round(durationSec)));
    const exact = await fetchJsonWithTimeout(`https://lrclib.net/api/get?${getParams.toString()}`);
    if (exact && (exact.syncedLyrics || exact.plainLyrics)) {
      best = exact;
    }
  }

  // 2. Fallback to /api/search and pick best synced match closest to duration
  if (!best) {
    const searchQuery = `${cleanedTitle || title} ${artist}`.trim();
    const list = await fetchJsonWithTimeout(
      `https://lrclib.net/api/search?q=${encodeURIComponent(searchQuery)}`
    );
    if (Array.isArray(list) && list.length > 0) {
      const scored = list
        .filter((item) => item && !item.instrumental && (item.syncedLyrics || item.plainLyrics))
        .sort((a, b) => {
          const aSynced = a.syncedLyrics ? 1 : 0;
          const bSynced = b.syncedLyrics ? 1 : 0;
          if (aSynced !== bSynced) return bSynced - aSynced;
          if (durationSec > 20) {
            const aDiff = Math.abs((Number(a.duration) || durationSec) - durationSec);
            const bDiff = Math.abs((Number(b.duration) || durationSec) - durationSec);
            return aDiff - bDiff;
          }
          return 0;
        });
      best = scored[0] || null;
    }
  }

  const payload = best
    ? {
        synced: parseLrc(best.syncedLyrics),
        plain: best.plainLyrics ? String(best.plainLyrics).trim() : null,
      }
    : { synced: [], plain: null };

  CACHE.set(cacheKey, { ts: Date.now(), data: payload });
  if (CACHE.size > 300) {
    const firstKey = CACHE.keys().next().value;
    if (firstKey) CACHE.delete(firstKey);
  }

  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=86400');
  return res.status(200).json(payload);
}
