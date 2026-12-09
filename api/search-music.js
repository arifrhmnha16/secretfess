import { applySecurityHeaders, checkDistributedRateLimit } from './_lib/security.js';

function cleanTrackTitle(raw) {
  return String(raw || '')
    .replace(/\s*\((?:feat\.?|ft\.?|with|from|remaster|radio edit|explicit|single version)[^)]*\)/gi, '')
    .replace(/\s*\[(?:feat\.?|ft\.?|remaster)[^\]]*\]/gi, '')
    .trim();
}

function normWords(raw) {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

function titleMatchesStrict(expectedTitle, candidateTitle) {
  const expAll = normWords(expectedTitle);
  const expSig = expAll.filter((w) => w.length >= 2);
  const exp = expSig.length > 0 ? expSig : expAll;
  if (exp.length === 0) return false;
  const candSet = new Set(normWords(candidateTitle));
  let hits = 0;
  for (const w of exp) {
    if (candSet.has(w)) hits++;
  }
  const ratio = hits / exp.length;
  // Short titles (1-2 words like "Dan", "Sial", "Satu Bulan") must match 100%; longer titles >= 75%
  return exp.length <= 2 ? hits === exp.length : ratio >= 0.75;
}

function artistMatchesStrict(expectedArtist, candidateHaystack) {
  // Split collaborations ("Lady Gaga & Bruno Mars", "Feby Putri, Fiersa Besari") -> take primary artist first
  const primary = String(expectedArtist || '').split(/\s*(?:&|,|feat\.?|ft\.?|x)\s*/i)[0] || expectedArtist;
  const expAll = normWords(primary);
  const expSig = expAll.filter((w) => w.length >= 2);
  const exp = expSig.length > 0 ? expSig : expAll;
  if (exp.length === 0) return true;
  const haySet = new Set(normWords(candidateHaystack));
  let hits = 0;
  for (const w of exp) {
    if (haySet.has(w)) hits++;
  }
  return exp.length === 1 ? hits === 1 : hits >= Math.ceil(exp.length * 0.6);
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
        const candidates = searchRes.data.filter(
          (item) =>
            Boolean(item?.syncedLyrics) &&
            titleMatchesStrict(cleanedTitle || title, item?.trackName || '') &&
            artistMatchesStrict(artist, item?.artistName || '')
        );
        if (candidates.length > 0) {
          if (duration > 10) {
            candidates.sort(
              (a, b) =>
                Math.abs((Number(a.duration) || duration) - duration) -
                Math.abs((Number(b.duration) || duration) - duration)
            );
            const bestDiff = Math.abs((Number(candidates[0].duration) || duration) - duration);
            if (bestDiff <= 6) {
              matched = candidates[0];
            }
          } else {
            matched = candidates[0];
          }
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

const YT_VIDEO_CACHE = new Map();
const YT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function parseIso8601DurationSec(iso) {
  const m = String(iso || '').match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return 0;
  return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
}

async function handleYouTubeAudioLookup(req, res) {
  const title = String(req.query?.title || '').trim().slice(0, 120);
  const artist = String(req.query?.artist || '').trim().slice(0, 100);
  const targetDuration = Number(req.query?.duration) || 0;

  if (!title || !artist) {
    return res.status(200).json({ ok: true, found: false, videoId: null });
  }

  const ytKey = (process.env.YOUTUBE_API_KEY || process.env.VITE_YOUTUBE_API_KEY || '').trim();
  if (!ytKey) {
    return res.status(200).json({ ok: true, found: false, videoId: null, reason: 'no_api_key' });
  }

  const cleanedTitle = cleanTrackTitle(title) || title;
  const cacheKey = `${artist.toLowerCase()}::${cleanedTitle.toLowerCase()}::${Math.round(targetDuration)}`;
  const cached = YT_VIDEO_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json(cached.payload);
  }

  try {
    const primaryArtist = String(artist).split(/\s*(?:&|,|feat\.?|ft\.?|x)\s*/i)[0]?.trim() || artist;
    // Clean "Artist - Title" query (no English "audio" suffix, which hides "- Topic" & Indonesian tracks)
    const query = `${primaryArtist} - ${cleanedTitle}`;
    const searchUrl =
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=8` +
      `&q=${encodeURIComponent(query)}&key=${encodeURIComponent(ytKey)}`;

    const ytHeaders = {
      Accept: 'application/json',
      Referer: 'https://secretfess.my.id/',
      'User-Agent': 'SeCretfess/1.0',
    };

    const sCtrl = new AbortController();
    const sTimer = setTimeout(() => sCtrl.abort(), 5500);
    const sRes = await fetch(searchUrl, { signal: sCtrl.signal, redirect: 'error', headers: ytHeaders });
    clearTimeout(sTimer);

    if (!sRes.ok) {
      return res.status(200).json({ ok: true, found: false, videoId: null, reason: `yt_search_${sRes.status}` });
    }
    const sData = await sRes.json();
    const ids = (Array.isArray(sData?.items) ? sData.items : [])
      .map((i) => i?.id?.videoId)
      .filter((id) => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id));

    if (ids.length === 0) {
      return res.status(200).json({ ok: true, found: false, videoId: null });
    }

    const vUrl =
      `https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet,status&id=${encodeURIComponent(ids.join(','))}` +
      `&key=${encodeURIComponent(ytKey)}`;
    const vCtrl = new AbortController();
    const vTimer = setTimeout(() => vCtrl.abort(), 5500);
    const vRes = await fetch(vUrl, { signal: vCtrl.signal, redirect: 'error', headers: ytHeaders });
    clearTimeout(vTimer);

    if (!vRes.ok) {
      return res.status(200).json({ ok: true, found: false, videoId: null, reason: `yt_videos_${vRes.status}` });
    }
    const vData = await vRes.json();
    const items = (Array.isArray(vData?.items) ? vData.items : []).filter(
      (v) => v?.status?.embeddable !== false
    );

    if (items.length === 0) {
      return res.status(200).json({ ok: true, found: false, videoId: null });
    }

    const lowerQuery = `${artist} ${cleanedTitle}`.toLowerCase();
    const scored = [];
    for (const v of items) {
      const dur = parseIso8601DurationSec(v?.contentDetails?.duration);
      const diff = targetDuration > 10 && dur > 0 ? Math.abs(dur - targetDuration) : 15;
      const vTitle = String(v?.snippet?.title || '');
      const ch = String(v?.snippet?.channelTitle || '');
      const desc = String(v?.snippet?.description || '');
      const isAutoGen = desc.includes('Auto-generated by YouTube');
      const combined = `${vTitle} ${ch}`.toLowerCase();

      // HARD FILTER 1: Must strictly match requested song title (never play a different track!)
      if (!titleMatchesStrict(cleanedTitle, vTitle)) continue;

      // HARD FILTER 2: Must strictly match primary artist (in title, channel, or YouTube Topic description)
      if (!artistMatchesStrict(artist, `${vTitle} ${ch} ${desc.slice(0, 300)}`)) continue;

      // HARD FILTER 3: Reject mismatched durations (>5s drift from studio master)
      if (targetDuration > 10 && diff > 5) continue;

      // HARD FILTER 4: Reject altered/non-original versions unless requested
      let isAltered = false;
      for (const bad of ['sped up', 'slowed', 'karaoke', 'instrumental', 'cover', 'remix', 'live', '1 hour', '8d audio', 'tutorial', 'chord', 'acoustic']) {
        if (combined.includes(bad) && !lowerQuery.includes(bad)) {
          isAltered = true;
          break;
        }
      }
      if (isAltered) continue;

      let score = 0;
      if (diff <= 1) score += 70;
      else if (diff <= 3) score += 55;
      else score += 30;

      if (isAutoGen) score += 50;
      if (ch.toLowerCase().endsWith('- topic')) score += 35;
      if (/official\s*(audio|lyric)/i.test(vTitle)) score += 25;
      if (/official\s*(music\s*)?video|mv\b/i.test(vTitle) && diff > 2) score -= 25;

      scored.push({ videoId: v.id, durationSec: dur, durationDiffSec: diff, title: vTitle, channelTitle: ch, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const best = scored[0] || null;

    const payload = {
      ok: true,
      found: Boolean(best?.videoId),
      videoId: best?.videoId || null,
      durationSec: best?.durationSec || targetDuration || 210,
      durationDiffSec: best?.durationDiffSec ?? null,
      channelTitle: best?.channelTitle || '',
    };

    if (YT_VIDEO_CACHE.size > 300) {
      const oldestKey = YT_VIDEO_CACHE.keys().next().value;
      if (oldestKey) YT_VIDEO_CACHE.delete(oldestKey);
    }
    YT_VIDEO_CACHE.set(cacheKey, { payload, expiresAt: Date.now() + YT_CACHE_TTL_MS });

    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json(payload);
  } catch (err) {
    console.error('[api/search-music youtube] error:', err);
    return res.status(200).json({ ok: true, found: false, videoId: null });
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

  if (req.query?.mode === 'youtube') {
    return handleYouTubeAudioLookup(req, res);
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
