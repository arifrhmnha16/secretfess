import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Music, Play, Pause, Loader2, AlignLeft } from 'lucide-react';
import {
  musicService,
  type MusicTrackResult,
  type SyncedLyricLine,
} from '../../services/music';

interface SongClipPickerProps {
  track: MusicTrackResult;
  clipStartSec: number;
  isPlaying: boolean;
  isLoadingAudio: boolean;
  audioProgress: number;
  livePlaybackSec: number | null;
  hasExactAudio: boolean;
  onTogglePlay: () => void;
  onResolveYouTubeId: (videoId: string | null) => void;
  onChangeClip: (startSec: number, formattedRange: string, lyricSnippet: string) => void;
}

const CLIP_DURATION = 15;

export const SongClipPicker: React.FC<SongClipPickerProps> = ({
  track,
  clipStartSec,
  isPlaying,
  isLoadingAudio,
  audioProgress,
  livePlaybackSec,
  hasExactAudio,
  onTogglePlay,
  onResolveYouTubeId,
  onChangeClip,
}) => {
  const [lyrics, setLyrics] = useState<SyncedLyricLine[]>([]);
  const [loadingLyrics, setLoadingLyrics] = useState(true);
  const [durationSec, setDurationSec] = useState<number>(Math.max(30, track.durationSec || 210));
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const onChangeClipRef = useRef(onChangeClip);
  const onResolveYouTubeIdRef = useRef(onResolveYouTubeId);

  useEffect(() => {
    onChangeClipRef.current = onChangeClip;
  }, [onChangeClip]);

  useEffect(() => {
    onResolveYouTubeIdRef.current = onResolveYouTubeId;
  }, [onResolveYouTubeId]);

  const maxStart = Math.max(0, durationSec - CLIP_DURATION);
  const clampedStart = Math.max(0, Math.min(maxStart, Math.floor(clipStartSec)));
  const clipEnd = Math.min(durationSec, clampedStart + CLIP_DURATION);

  const presets = useMemo(
    () => [
      { label: 'Intro', seconds: Math.min(maxStart, 5) },
      { label: 'Reff 1', seconds: Math.min(maxStart, Math.round(durationSec * 0.28)) },
      { label: 'Reff 2', seconds: Math.min(maxStart, Math.round(durationSec * 0.56)) },
      { label: 'Bridge', seconds: Math.min(maxStart, Math.round(durationSec * 0.74)) },
    ],
    [durationSec, maxStart]
  );

  const computeSnippet = (lines: SyncedLyricLine[], startSec: number): string => {
    const windowLines = lines.filter(
      (l) => l.timeSec >= startSec - 0.5 && l.timeSec <= startSec + CLIP_DURATION
    );
    if (windowLines.length === 0) return '';
    return windowLines
      .slice(0, 2)
      .map((l) => l.text)
      .join(' / ')
      .slice(0, 140);
  };

  // Load synced lyrics from LRCLIB on mount (component is keyed by track.id)
  useEffect(() => {
    let cancelled = false;
    const baseDur = Math.max(30, track.durationSec || 210);
    const defaultStart = Math.max(0, Math.min(baseDur - CLIP_DURATION, Math.round(baseDur * 0.28)));

    const initialRange = `${musicService.formatSecondsToTime(defaultStart)} - ${musicService.formatSecondsToTime(
      Math.min(baseDur, defaultStart + CLIP_DURATION)
    )}`;
    onChangeClipRef.current(defaultStart, initialRange, '');
    onResolveYouTubeIdRef.current(null);

    musicService
      .resolveYouTubeAudio(track.title, track.artist, baseDur)
      .then((ytRes) => {
        if (!cancelled) {
          onResolveYouTubeIdRef.current(ytRes.found ? ytRes.videoId : null);
        }
      })
      .catch(() => {
        if (!cancelled) onResolveYouTubeIdRef.current(null);
      });

    musicService
      .getSyncedLyrics(track.title, track.artist, baseDur)
      .then((res) => {
        if (cancelled) return;
        const nextDur = Math.max(30, res.durationSec || baseDur);
        setDurationSec(nextDur);
        setLyrics(res.lines);

        if (res.lines.length > 0) {
          // Snap default to first lyric near 28% (usually Reff 1)
          const targetSec = Math.round(nextDur * 0.28);
          const nearest = res.lines.reduce((best, cur) =>
            Math.abs(cur.timeSec - targetSec) < Math.abs(best.timeSec - targetSec) ? cur : best
          );
          const nextMax = Math.max(0, nextDur - CLIP_DURATION);
          const snapped = Math.max(0, Math.min(nextMax, Math.floor(nearest.timeSec)));
          const range = `${musicService.formatSecondsToTime(snapped)} - ${musicService.formatSecondsToTime(
            Math.min(nextDur, snapped + CLIP_DURATION)
          )}`;
          const snippet = computeSnippet(res.lines, snapped);
          onChangeClipRef.current(snapped, range, snippet);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingLyrics(false);
      });

    return () => {
      cancelled = true;
    };
  }, [track.id, track.title, track.artist, track.durationSec]);

  const handleSelectStart = (nextSec: number) => {
    const safeStart = Math.max(0, Math.min(maxStart, Math.floor(nextSec)));
    const safeEnd = Math.min(durationSec, safeStart + CLIP_DURATION);
    const formatted = `${musicService.formatSecondsToTime(safeStart)} - ${musicService.formatSecondsToTime(safeEnd)}`;
    const snippet = computeSnippet(lyrics, safeStart);
    onChangeClip(safeStart, formatted, snippet);
  };

  const activeIndices = useMemo(() => {
    const set = new Set<number>();
    lyrics.forEach((line, idx) => {
      if (line.timeSec >= clampedStart - 0.5 && line.timeSec <= clipEnd) {
        set.add(idx);
      }
    });
    return set;
  }, [lyrics, clampedStart, clipEnd]);

  const firstActiveIdx = useMemo(() => {
    for (let i = 0; i < lyrics.length; i++) {
      if (activeIndices.has(i)) return i;
    }
    return -1;
  }, [lyrics, activeIndices]);

  useEffect(() => {
    if (activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [firstActiveIdx]);

  const highlightLeftPct = durationSec > 0 ? (clampedStart / durationSec) * 100 : 0;
  const highlightWidthPct = durationSec > 0 ? (Math.min(CLIP_DURATION, durationSec - clampedStart) / durationSec) * 100 : 10;

  return (
    <div className="space-y-2.5">
      {/* Track Header + Preview Play Button */}
      <div className="relative overflow-hidden flex items-center gap-2.5 p-2.5 rounded-xl bg-white border border-[#2D160E]/15">
        <div className="relative w-10 h-10 rounded-lg overflow-hidden shrink-0 bg-[#800020] text-white flex items-center justify-center">
          {track.artworkUrl ? (
            <img src={track.artworkUrl} alt={track.title} className="w-full h-full object-cover" />
          ) : (
            <Music size={16} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-[#2D160E] truncate">{track.title}</p>
          <p className="text-[11px] text-[#6B5347] truncate">
            {track.artist} · {musicService.formatSecondsToTime(durationSec)}
          </p>
        </div>

        {(hasExactAudio || track.previewUrl) && (
          <button
            type="button"
            disabled={isLoadingAudio}
            onClick={onTogglePlay}
            className="w-8 h-8 rounded-full bg-[#800020] hover:bg-[#6A001A] disabled:opacity-50 text-white flex items-center justify-center shrink-0 transition-colors"
            aria-label={isPlaying ? 'Jeda lagu' : 'Putar sesuai detik terpilih'}
            title={
              hasExactAudio
                ? 'Putar 15 detik sesuai timestamp terpilih'
                : 'Putar preview 30 detik iTunes'
            }
          >
            {isLoadingAudio ? (
              <Loader2 size={13} className="animate-spin" />
            ) : isPlaying ? (
              <Pause size={13} />
            ) : (
              <Play size={13} className="ml-0.5" />
            )}
          </button>
        )}

        {isPlaying && (
          <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#800020]/15">
            <div
              className="h-full bg-[#800020] transition-all duration-150"
              style={{ width: `${Math.min(100, Math.max(0, audioProgress))}%` }}
            />
          </div>
        )}
      </div>

      {/* IG-Music-Style 15s Clip Scrubber */}
      <div className="p-2.5 rounded-xl bg-white border border-[#2D160E]/12 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[11px] font-bold text-[#2D160E]">
              Potongan IG Music (15 detik)
            </span>
            {hasExactAudio && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9.5px] font-semibold">
                Audio Sinkron
              </span>
            )}
          </div>
          <span className="px-2 py-0.5 rounded-full bg-[#800020]/10 text-[#800020] text-[11px] font-mono font-bold tabular-nums">
            {musicService.formatSecondsToTime(clampedStart)} - {musicService.formatSecondsToTime(clipEnd)}
          </span>
        </div>

        {/* Visual timeline highlight bar + range input */}
        <div className="space-y-1">
          <div className="relative h-2 rounded-full bg-[#F1E8DF] overflow-hidden">
            <div
              className="absolute top-0 bottom-0 rounded-full bg-[#800020]"
              style={{
                left: `${highlightLeftPct}%`,
                width: `${Math.max(4, highlightWidthPct)}%`,
              }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={maxStart}
            step={1}
            value={clampedStart}
            onChange={(e) => handleSelectStart(Number(e.target.value))}
            aria-label="Geser detik awal potongan IG Music"
            className="w-full accent-[#800020] cursor-pointer h-4"
          />
          <div className="flex items-center justify-between text-[10px] font-mono text-[#7C6558]">
            <span>00:00</span>
            <span>{musicService.formatSecondsToTime(durationSec)}</span>
          </div>
        </div>

        {/* 1-tap quick section jumps */}
        <div className="flex flex-wrap items-center gap-1.5">
          {presets.map((p) => {
            const active = Math.abs(clampedStart - p.seconds) <= 2;
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => handleSelectStart(p.seconds)}
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold transition-colors ${
                  active
                    ? 'bg-[#800020] text-white'
                    : 'bg-[#FAF7F2] text-[#6B5347] border border-[#2D160E]/12 hover:border-[#800020]/40'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Synced Lyrics Picker (LRCLIB - click any lyric line to snap IG Music timestamp) */}
      <div className="rounded-xl bg-white border border-[#2D160E]/12 overflow-hidden">
        <div className="px-2.5 py-1.5 border-b border-[#2D160E]/10 bg-[#FAF7F2] flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#2D160E]">
            <AlignLeft size={12} className="text-[#800020]" />
            <span>Pilih dari Lirik (Tap baris lirik)</span>
          </span>
          {loadingLyrics && <Loader2 size={12} className="animate-spin text-[#800020]" />}
        </div>

        {loadingLyrics ? (
          <div className="px-3 py-4 text-center text-[11px] text-[#6B5347]">
            Memuat lirik sinkron...
          </div>
        ) : lyrics.length > 0 ? (
          <div
            data-lenis-prevent
            className="max-h-36 overflow-y-auto divide-y divide-[#2D160E]/6 p-1"
          >
            {lyrics.map((line, idx) => {
              const isSelected = activeIndices.has(idx);
              const nextLineSec = lyrics[idx + 1]?.timeSec ?? line.timeSec + 6;
              const isCurrentlySinging =
                isPlaying &&
                livePlaybackSec !== null &&
                livePlaybackSec >= line.timeSec - 0.3 &&
                livePlaybackSec < nextLineSec;
              return (
                <button
                  key={`${line.timeSec}-${idx}`}
                  ref={idx === firstActiveIdx ? activeLineRef : null}
                  type="button"
                  onClick={() => handleSelectStart(line.timeSec)}
                  className={`w-full px-2 py-1.5 rounded-lg text-left flex items-start gap-2 transition-colors ${
                    isCurrentlySinging
                      ? 'bg-[#800020] text-white'
                      : isSelected
                        ? 'bg-[#800020]/10 text-[#800020]'
                        : 'text-[#5A4439] hover:bg-[#FAF7F2]'
                  }`}
                >
                  <span
                    className={`text-[10px] font-mono shrink-0 mt-0.5 tabular-nums ${
                      isCurrentlySinging
                        ? 'font-bold text-white/90'
                        : isSelected
                          ? 'font-bold text-[#800020]'
                          : 'text-[#9C887D]'
                    }`}
                  >
                    {line.timeLabel}
                  </span>
                  <span className={`text-[11.5px] leading-snug ${isSelected || isCurrentlySinging ? 'font-bold' : 'font-normal'}`}>
                    {line.text}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="px-3 py-2.5 text-[11px] text-[#6B5347] leading-relaxed">
            Lirik sinkron belum tersedia untuk lagu ini. Geser pengatur detik di atas sesuai bagian lagu (durasi cocok dengan IG Music).
          </p>
        )}
      </div>
    </div>
  );
};
