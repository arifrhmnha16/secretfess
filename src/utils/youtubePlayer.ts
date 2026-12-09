/**
 * Lightweight singleton YouTube IFrame Audio Player for exact-second 15s Songfess playback.
 * Plays official studio audio starting at the exact chosen second (matching IG Music timeline).
 */

interface YTPlayerInstance {
  loadVideoById: (opts: { videoId: string; startSeconds?: number; endSeconds?: number }) => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  unMute: () => void;
  setVolume: (vol: number) => void;
}

interface YTNamespace {
  Player: new (
    el: HTMLElement | string,
    config: {
      height?: string | number;
      width?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (ev: { target: YTPlayerInstance }) => void;
        onStateChange?: (ev: { data: number }) => void;
        onError?: (ev: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export interface PlayClipOptions {
  videoId: string;
  startSec: number;
  durationSec?: number;
  onProgress?: (progressPct: number, currentSec: number) => void;
  onEnded?: () => void;
  onError?: () => void;
}

let apiLoadPromise: Promise<YTNamespace> | null = null;
let playerPromise: Promise<YTPlayerInstance> | null = null;
let playerInstance: YTPlayerInstance | null = null;
let pollTimer: number | null = null;
let activeCallbacks: {
  startSec: number;
  endSec: number;
  durationSec: number;
  onProgress?: (pct: number, currentSec: number) => void;
  onEnded?: () => void;
  onError?: () => void;
} | null = null;

function clearPoll() {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

function loadYouTubeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiLoadPromise) return apiLoadPromise;

  apiLoadPromise = new Promise<YTNamespace>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      apiLoadPromise = null;
      reject(new Error('YouTube IFrame API timeout'));
    }, 8000);

    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (typeof prevReady === 'function') prevReady();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        apiLoadPromise = null;
        reject(new Error('YT.Player missing'));
      }
    };

    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        window.clearTimeout(timeout);
        apiLoadPromise = null;
        reject(new Error('Failed loading YouTube IFrame API'));
      };
      document.head.appendChild(tag);
    }
  });

  return apiLoadPromise;
}

function ensurePlayer(): Promise<YTPlayerInstance> {
  if (playerInstance) return Promise.resolve(playerInstance);
  if (playerPromise) return playerPromise;

  playerPromise = loadYouTubeApi().then(
    (YT) =>
      new Promise<YTPlayerInstance>((resolve, reject) => {
        let host = document.getElementById('sf-yt-audio-host');
        if (!host) {
          host = document.createElement('div');
          host.id = 'sf-yt-audio-host';
          host.setAttribute('aria-hidden', 'true');
          host.style.position = 'fixed';
          host.style.left = '-9999px';
          host.style.top = '-9999px';
          host.style.width = '1px';
          host.style.height = '1px';
          host.style.opacity = '0';
          host.style.pointerEvents = 'none';
          document.body.appendChild(host);
        }

        const inner = document.createElement('div');
        host.innerHTML = '';
        host.appendChild(inner);

        const readyTimeout = window.setTimeout(() => {
          playerPromise = null;
          reject(new Error('YT player ready timeout'));
        }, 8000);

        new YT.Player(inner, {
          height: '1',
          width: '1',
          playerVars: {
            autoplay: 0,
            controls: 0,
            disablekb: 1,
            fs: 0,
            modestbranding: 1,
            playsinline: 1,
            rel: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: (ev) => {
              window.clearTimeout(readyTimeout);
              playerInstance = ev.target;
              resolve(ev.target);
            },
            onStateChange: (ev) => {
              if (!activeCallbacks) return;
              if (ev.data === YT.PlayerState.ENDED) {
                const cb = activeCallbacks.onEnded;
                clearPoll();
                activeCallbacks = null;
                cb?.();
              }
            },
            onError: () => {
              if (!activeCallbacks) return;
              const cb = activeCallbacks.onError;
              clearPoll();
              activeCallbacks = null;
              cb?.();
            },
          },
        });
      })
  );

  return playerPromise;
}

export async function playYouTubeClip(opts: PlayClipOptions): Promise<boolean> {
  const durationSec = Math.max(5, Math.min(60, opts.durationSec ?? 45));
  const startSec = Math.max(0, Math.floor(opts.startSec));
  const endSec = startSec + durationSec;

  try {
    const player = await ensurePlayer();
    clearPoll();

    activeCallbacks = {
      startSec,
      endSec,
      durationSec,
      onProgress: opts.onProgress,
      onEnded: opts.onEnded,
      onError: opts.onError,
    };

    player.unMute();
    player.setVolume(100);
    player.loadVideoById({
      videoId: opts.videoId,
      startSeconds: startSec,
      endSeconds: endSec,
    });

    pollTimer = window.setInterval(() => {
      if (!playerInstance || !activeCallbacks) {
        clearPoll();
        return;
      }
      const cur = Number(playerInstance.getCurrentTime?.() || 0);
      if (cur >= activeCallbacks.startSec - 0.5) {
        const elapsed = Math.max(0, cur - activeCallbacks.startSec);
        const pct = Math.min(100, (elapsed / activeCallbacks.durationSec) * 100);
        activeCallbacks.onProgress?.(pct, cur);
        if (cur >= activeCallbacks.endSec - 0.15) {
          const onEnded = activeCallbacks.onEnded;
          playerInstance.pauseVideo();
          clearPoll();
          activeCallbacks = null;
          onEnded?.();
        }
      }
    }, 150);

    return true;
  } catch {
    clearPoll();
    activeCallbacks = null;
    return false;
  }
}

export function seekYouTubeClip(newStartSec: number, durationSec = 45): boolean {
  if (!playerInstance || !activeCallbacks) return false;
  const safeStart = Math.max(0, Math.floor(newStartSec));
  const safeDur = Math.max(5, Math.min(60, durationSec));
  activeCallbacks.startSec = safeStart;
  activeCallbacks.durationSec = safeDur;
  activeCallbacks.endSec = safeStart + safeDur;
  try {
    playerInstance.seekTo(safeStart, true);
    playerInstance.playVideo();
    activeCallbacks.onProgress?.(0, safeStart);
    return true;
  } catch {
    return false;
  }
}

export function stopYouTubeClip(): void {
  clearPoll();
  activeCallbacks = null;
  if (playerInstance) {
    try {
      playerInstance.pauseVideo();
    } catch {
      // Ignore if iframe already detached
    }
  }
}
