export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const q = String(req.query?.q || '').trim();
  if (!q) {
    return res.status(200).json({ results: [] });
  }

  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&country=ID&limit=10`;
    const upstream = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SeCretfess/1.0'
      }
    });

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

    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    return res.status(200).json({ results });
  } catch (err) {
    console.error('[api/search-music] error:', err);
    return res.status(500).json({ error: 'Gagal memuat katalog musik.' });
  }
}
