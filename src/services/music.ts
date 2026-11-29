export interface MusicTrackResult {
  id: string;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  previewUrl?: string;
  durationSec: number;
}

interface ITunesRawTrack {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackTimeMillis?: number;
}

export const musicService = {
  async searchTracks(query: string): Promise<MusicTrackResult[]> {
    const q = query.trim();
    if (!q) return [];

    // 1. Prioritas: same-origin Vercel proxy /api/search-music (100% bebas CORS di iPhone Safari, Android, & IG Browser)
    try {
      const proxyRes = await fetch(`/api/search-music?q=${encodeURIComponent(q)}`);
      if (proxyRes.ok) {
        const proxyData = await proxyRes.json();
        if (Array.isArray(proxyData?.results)) {
          return proxyData.results;
        }
      }
    } catch {
      // Fallback ke direct iTunes hanya saat jalan di local Vite tanpa Vercel API
    }

    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&country=ID&limit=10`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Music search failed (${res.status})`);
    }
    const data = await res.json();
    const results: ITunesRawTrack[] = Array.isArray(data?.results) ? data.results : [];

    return results
      .filter((r) => Boolean(r.trackId && r.trackName && r.artistName))
      .map((r) => ({
        id: String(r.trackId),
        title: String(r.trackName),
        artist: String(r.artistName),
        album: String(r.collectionName || ''),
        artworkUrl: (r.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
        previewUrl: r.previewUrl || undefined,
        durationSec: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : 210
      }));
  },

  formatSecondsToTime(seconds: number): string {
    const safe = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  },

  /**
   * Generates smart 1-tap timestamp recommendations based on song duration
   * (Intro, Reff 1 [most popular on IG Story], Reff 2, Bridge).
   */
  getRecommendedTimestamps(durationSec: number, snippetDuration = 15) {
    const total = Math.max(60, durationSec || 210);
    const maxStart = Math.max(0, total - snippetDuration);
    const clamp = (sec: number) => Math.max(0, Math.min(maxStart, Math.round(sec)));

    return [
      { label: 'Intro', seconds: clamp(5), recommended: false },
      { label: '⭐ Reff 1', seconds: clamp(total * 0.28), recommended: true },
      { label: 'Reff 2', seconds: clamp(total * 0.58), recommended: false },
      { label: 'Bridge', seconds: clamp(total * 0.76), recommended: false }
    ];
  }
};
