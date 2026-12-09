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

const CLIP_DURATION = 45;

interface DetectedSection {
  label: string;
  seconds: number;
}

function normalizeLyricLine(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeLine(text: string): string[] {
  return normalizeLyricLine(text)
    .split(' ')
    .filter((w) => w.length >= 2);
}

function diceSimilarity(aTok: string[], bTok: string[], aStr: string, bStr: string): number {
  if (!aStr || !bStr) return 0;
  if (aStr === bStr && aStr.length >= 8) return 1;
  if (aTok.length < 2 || bTok.length < 2) return 0;
  const setB = new Set(bTok);
  let inter = 0;
  for (const w of aTok) {
    if (setB.has(w)) inter++;
  }
  return (2 * inter) / (aTok.length + bTok.length);
}

/**
 * Text Self-Similarity Matrix (SSM) + Frequency-Trim + Back-Step Chorus Detector.
 * Isolates real repeated Chorus/Reff blocks from Pre-Chorus, handles slight lyric variations
 * via Dice token similarity, and avoids misleading fake "Reff" labels when no chorus repeats.
 */
function detectSongSections(
  lines: SyncedLyricLine[],
  songTitle: string,
  durationSec: number,
  maxStart: number
): { sections: DetectedSection[]; hasRealChorus: boolean; defaultStartSec: number } {
  const clamp = (sec: number) => Math.max(0, Math.min(maxStart, Math.floor(sec)));
  const n = lines.length;

  if (n >= 6) {
    const strs = lines.map((l) => normalizeLyricLine(l.text));
    const toks = lines.map((l) => tokenizeLine(l.text));
    const titleToks = tokenizeLine(songTitle).filter((w) => w.length >= 3);

    // 1. Self-similarity matrix with fuzzy token matching (>= 0.72 Dice)
    const S: Uint8Array[] = Array.from({ length: n }, () => new Uint8Array(n));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (diceSimilarity(toks[i], toks[j], strs[i], strs[j]) >= 0.72) {
          S[i][j] = 1;
          S[j][i] = 1;
        }
      }
    }

    // 2. Distinct occurrence frequency per line (separated by >= 20s)
    const lineFreq = new Array<number>(n).fill(1);
    for (let i = 0; i < n; i++) {
      const times = [lines[i].timeSec];
      for (let j = 0; j < n; j++) {
        if (i !== j && S[i][j] && times.every((t) => Math.abs(t - lines[j].timeSec) >= 20)) {
          times.push(lines[j].timeSec);
        }
      }
      lineFreq[i] = times.length;
    }

    // 3. Score candidate repeating chorus families (isolating Chorus from Pre-Chorus)
    const families: Array<{ startIdx: number; occIndices: number[]; score: number }> = [];
    const usedStart = new Set<number>();

    for (let i = 0; i < n - 1; i++) {
      if (lineFreq[i] < 2 || usedStart.has(i)) continue;

      let hasPartner = false;
      for (let d = 1; d <= 2 && i + d < n; d++) {
        if (lineFreq[i + d] >= 2 && lines[i + d].timeSec - lines[i].timeSec <= 14) {
          hasPartner = true;
          break;
        }
      }
      if (!hasPartner) continue;

      const occIndices = [i];
      for (let j = i + 1; j < n; j++) {
        if (!S[i][j]) continue;
        if (occIndices.some((prev) => Math.abs(lines[j].timeSec - lines[prev].timeSec) < 20)) continue;

        let neighborMatch = false;
        for (let a = 1; a <= 3 && i + a < n; a++) {
          for (let b = 1; b <= 3 && j + b < n; b++) {
            if (S[i + a][j + b]) {
              neighborMatch = true;
              break;
            }
          }
          if (neighborMatch) break;
        }
        if (neighborMatch) occIndices.push(j);
      }

      if (occIndices.length < 2) continue;

      let blockLen = 1;
      let maxFreqInBlock = lineFreq[i];
      for (let k = 1; k < 8 && i + k < n; k++) {
        if (lines[i + k].timeSec - lines[i + k - 1].timeSec > 10) break;
        if (occIndices.some((o) => o > i && i + k >= o)) break;
        if (lineFreq[i + k] >= 2) {
          blockLen = k + 1;
          if (lineFreq[i + k] > maxFreqInBlock) maxFreqInBlock = lineFreq[i + k];
        }
      }

      const blockText = strs.slice(i, i + Math.min(blockLen, 6)).join(' ');
      const titleHits = titleToks.filter((w) => blockText.includes(w)).length;
      const titleRatio = titleToks.length > 0 ? titleHits / titleToks.length : 0;

      // Leading lines with lower frequency than later lines in the same block are typically Pre-Chorus
      const isLikelyPreChorus = lineFreq[i] < maxFreqInBlock;
      const earlyPenalty = lines[i].timeSec < 18 ? 30 : 0;
      let uniqueLines = 1;
      for (let k = 1; k < Math.min(blockLen, 6); k++) {
        if (!S[i][i + k]) uniqueLines++;
      }

      const score =
        occIndices.length * 55 +
        Math.min(blockLen, 6) * 8 +
        uniqueLines * 10 +
        titleRatio * 45 -
        (isLikelyPreChorus ? 40 : 0) -
        earlyPenalty;

      families.push({ startIdx: i, occIndices, score });
      for (const o of occIndices) usedStart.add(o);
    }

    families.sort((a, b) => b.score - a.score);
    const winner = families[0];

    if (winner) {
      // 4. Back-step up to 2 lines if occurrences share the exact preceding chorus-head line
      let heads = [...winner.occIndices];
      for (let step = 0; step < 2; step++) {
        const prevs = heads.map((idx) =>
          idx > 0 && lines[idx].timeSec - lines[idx - 1].timeSec <= 11 ? idx - 1 : -1
        );
        const valid = prevs.filter((p) => p >= 0);
        if (valid.length < 2) break;
        let matchCount = 1;
        for (let k = 1; k < valid.length; k++) {
          if (S[valid[0]][valid[k]]) matchCount++;
        }
        const needed = heads.length >= 3 ? Math.max(3, heads.length - 1) : heads.length;
        if (matchCount >= needed) {
          heads = heads.map((idx, k) =>
            prevs[k] >= 0 && (prevs[k] === valid[0] || S[valid[0]][prevs[k]]) ? prevs[k] : idx
          );
        } else {
          break;
        }
      }

      const reffSecs = heads
        .map((idx) => clamp(lines[idx].timeSec))
        .sort((a, b) => a - b)
        .filter((sec, idx, arr) => idx === 0 || sec - arr[idx - 1] >= 18);

      const firstSec = clamp(lines[0].timeSec);
      const sections: DetectedSection[] = [];
      if (reffSecs[0] - firstSec >= 10) {
        sections.push({ label: 'Awal', seconds: firstSec });
      }
      reffSecs.slice(0, 3).forEach((sec, idx) => {
        sections.push({ label: `Reff ${idx + 1}`, seconds: sec });
      });

      return {
        sections,
        hasRealChorus: true,
        defaultStartSec: reffSecs[0],
      };
    }

    // Lyrics exist but no repeated chorus
    const firstSec = clamp(lines[0].timeSec);
    const midLine = lines[Math.floor(n * 0.45)];
    const lateLine = lines[Math.floor(n * 0.78)];
    return {
      sections: [
        { label: 'Awal', seconds: firstSec },
        { label: 'Tengah', seconds: clamp(midLine?.timeSec ?? durationSec * 0.45) },
        { label: 'Akhir', seconds: clamp(lateLine?.timeSec ?? durationSec * 0.78) },
      ],
      hasRealChorus: false,
      defaultStartSec: clamp(midLine?.timeSec ?? firstSec),
    };
  }

  return {
    sections: [
      { label: 'Awal', seconds: clamp(0) },
      { label: 'Tengah', seconds: clamp(durationSec * 0.4) },
      { label: 'Akhir', seconds: clamp(durationSec * 0.72) },
    ],
    hasRealChorus: false,
    defaultStartSec: clamp(durationSec * 0.3),
  };
}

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

  const { sections: presets } = useMemo(
    () => detectSongSections(lyrics, track.title, durationSec, maxStart),
    [lyrics, track.title, durationSec, maxStart]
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
          // Snap default to the real detected Reff 1 (from SSM chorus detection)
          const nextMax = Math.max(0, nextDur - CLIP_DURATION);
          const detected = detectSongSections(res.lines, track.title, nextDur, nextMax);
          const snapped = detected.defaultStartSec;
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
                ? 'Putar 45 detik sesuai timestamp terpilih'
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

      {/* IG-Music-Style 45s Clip Scrubber */}
      <div className="p-2.5 rounded-xl bg-white border border-[#2D160E]/12 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[11px] font-bold text-[#2D160E]">
              Potongan IG Music (45 detik)
            </span>
            {hasExactAudio && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9.5px] font-semibold">
                Audio Sinkron
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => handleSelectStart(clampedStart - 1)}
              className="px-1.5 py-0.5 rounded bg-[#FAF7F2] border border-[#2D160E]/15 text-[10px] font-mono font-bold text-[#6B5347] hover:text-[#800020]"
              aria-label="Mundur 1 detik"
              title="Mundur 1 detik"
            >
              -1d
            </button>
            <span className="px-2 py-0.5 rounded-full bg-[#800020]/10 text-[#800020] text-[11px] font-mono font-bold tabular-nums">
              {musicService.formatSecondsToTime(clampedStart)} - {musicService.formatSecondsToTime(clipEnd)}
            </span>
            <button
              type="button"
              onClick={() => handleSelectStart(clampedStart + 1)}
              className="px-1.5 py-0.5 rounded bg-[#FAF7F2] border border-[#2D160E]/15 text-[10px] font-mono font-bold text-[#6B5347] hover:text-[#800020]"
              aria-label="Maju 1 detik"
              title="Maju 1 detik"
            >
              +1d
            </button>
          </div>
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

        {/* Accurate 1-tap section jumps (detected from real repeated lyrics) */}
        <div className="flex flex-wrap items-center gap-1.5">
          {presets.map((p) => {
            const active = Math.abs(clampedStart - p.seconds) <= 2;
            return (
              <button
                key={`${p.label}-${p.seconds}`}
                type="button"
                onClick={() => handleSelectStart(p.seconds)}
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold transition-colors inline-flex items-center gap-1 ${
                  active
                    ? 'bg-[#800020] text-white'
                    : 'bg-[#FAF7F2] text-[#6B5347] border border-[#2D160E]/12 hover:border-[#800020]/40'
                }`}
              >
                <span>{p.label}</span>
                <span className={`text-[9.5px] font-mono ${active ? 'text-white/85' : 'text-[#9C887D]'}`}>
                  {musicService.formatSecondsToTime(p.seconds)}
                </span>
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
