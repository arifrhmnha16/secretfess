import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { 
  Send, 
  Music, 
  Mail,
  CheckCircle, 
  AlertCircle, 
  Copy, 
  Check, 
  Clock, 
  ArrowRight,
  ShieldAlert,
  BookOpen,
  X,
  Lock,
  Ban,
  ShieldCheck,
  Search,
  Play,
  Pause,
  Sliders,
  RotateCcw,
  Loader2,
  ExternalLink
} from 'lucide-react';
import type { 
  CardTheme, 
  SongData, 
  SubmissionType
} from '../../types';
import { submissionService, type LiveSessionStatus } from '../../services/firebase';
import { telegramService } from '../../services/telegram';
import { musicService, type MusicTrackResult } from '../../services/music';
import { cloudinaryService } from '../../services/cloudinary';
import { InstagramIcon } from '../common/Doodles';
import { toPng } from 'html-to-image';
import { LiveCardPreview } from '../common/LiveCardPreview';
import { splitMessageIntoSlides } from '../../utils/slides';

interface SubmitPageProps {
  initialType?: SubmissionType;
  onNavigateStatus: (code?: string) => void;
  sessionStatus?: LiveSessionStatus | null;
  onSessionUpdated?: () => void;
}

const RATE_LIMIT_KEY = 'himasefess_last_submit_time';
const RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes

export const SubmitPage: React.FC<SubmitPageProps> = ({ 
  initialType = 'menfess', 
  onNavigateStatus,
  sessionStatus: propSessionStatus,
  onSessionUpdated
}) => {
  const [submissionType, setSubmissionType] = useState<SubmissionType>(initialType);
  const [recipient, setRecipient] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [senderAlias, setSenderAlias] = useState('');
  const [message, setMessage] = useState('');
  const theme: CardTheme = 'maroon_cream';

  // Official Music Catalog Search States (iTunes / Apple Music — matches IG Music catalog)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MusicTrackResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);

  const [selectedTrack, setSelectedTrack] = useState<MusicTrackResult | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioDuration, setAudioDuration] = useState<number>(30);
  const [currentPlayTime, setCurrentPlayTime] = useState<number>(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [startTime, setStartTime] = useState<number>(45); // full-song timestamp in seconds for IG Story
  const [duration, setDuration] = useState<10 | 15 | 30>(15); // default 15s
  const [syncedLyrics, setSyncedLyrics] = useState<Array<{ time: number; text: string }>>([]);
  const [plainLyrics, setPlainLyrics] = useState<string | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lyricsContainerRef = useRef<HTMLDivElement | null>(null);
  const exportCardRef = useRef<HTMLDivElement>(null);

  const [sessionStatus, setSessionStatus] = useState<LiveSessionStatus | null>(null);
  const liveSession = propSessionStatus || sessionStatus;
  const isSongfessOpen = liveSession ? (liveSession.isOpen && liveSession.quotaRemaining > 0) : true;
  const isMenfessOpen = liveSession ? (liveSession.isMenfessOpen !== false) : true;

  // Rules acceptance & modal state
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);

  // UI States
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [manualSongMode, setManualSongMode] = useState(false);
  const [manualSongTitle, setManualSongTitle] = useState('');
  const [manualSongArtist, setManualSongArtist] = useState('');
  const [manualSongRange, setManualSongRange] = useState('01:00 – 01:15');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successModalData, setSuccessModalData] = useState<{
    code: string;
    telegramDispatched: boolean;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Rate Limiting
  const [cooldownRemaining, setCooldownRemaining] = useState<number>(0);

  // Check rate limit & session status on mount
  useEffect(() => {
    submissionService.getSessionStatus().then(setSessionStatus).catch(() => {});

    const lastSubmit = localStorage.getItem(RATE_LIMIT_KEY);
    if (lastSubmit) {
      const elapsed = Date.now() - Number(lastSubmit);
      if (elapsed < RATE_LIMIT_COOLDOWN_MS) {
        setCooldownRemaining(Math.ceil((RATE_LIMIT_COOLDOWN_MS - elapsed) / 60000));
      }
    }
  }, []);

  // Reset official audio player & fetch synced lyrics whenever user picks or changes song
  useEffect(() => {
    setIsPlayingAudio(false);
    setCurrentPlayTime(0);
    setAudioDuration(30);
    setAudioError(null);
    setSyncedLyrics([]);
    setPlainLyrics(null);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }

    if (!selectedTrack) {
      setLoadingLyrics(false);
      return;
    }

    let cancelled = false;
    setLoadingLyrics(true);
    const params = new URLSearchParams({
      title: selectedTrack.title,
      artist: selectedTrack.artist,
      duration: String(selectedTrack.durationSec || 0),
    });

    fetch(`/api/lyrics?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.synced) && data.synced.length > 0) {
          setSyncedLyrics(data.synced);
        }
        if (typeof data.plain === 'string' && data.plain.trim()) {
          setPlainLyrics(data.plain.trim());
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingLyrics(false);
      });

    return () => {
      cancelled = true;
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, [selectedTrack]);

  // Smoothly scroll synced lyrics container to the active lyric block when startTime changes
  useEffect(() => {
    const container = lyricsContainerRef.current;
    if (!container || syncedLyrics.length === 0) return;
    const activeEl = container.querySelector('[data-lyric-active="true"]') as HTMLElement | null;
    if (activeEl) {
      const targetTop = Math.max(0, activeEl.offsetTop - container.clientHeight / 3);
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
  }, [startTime, syncedLyrics]);

  // Live auto-search debounce (450ms) when typing song query
  useEffect(() => {
    if (submissionType !== 'songfess' || manualSongMode || selectedTrack) return;
    const q = searchQuery.trim();
    if (q.length < 2) return;

    const timer = setTimeout(() => {
      handleSearchMusic();
    }, 450);
    return () => clearTimeout(timer);
  }, [searchQuery, submissionType, manualSongMode, selectedTrack]);

  const effectiveTrackDuration = Math.max(30, selectedTrack?.durationSec || 210);

  // iOS Safari & Android Chrome safe play/pause (synchronous inside click gesture)
  const handleTogglePlayAudio = () => {
    const audio = audioRef.current;
    if (!audio || !selectedTrack?.previewUrl) return;
    setAudioError(null);

    if (isPlayingAudio) {
      audio.pause();
      setIsPlayingAudio(false);
      return;
    }

    const playPromise = audio.play();
    if (playPromise !== undefined) {
      playPromise
        .then(() => setIsPlayingAudio(true))
        .catch(() => {
          setIsPlayingAudio(false);
          setAudioError('Audio diblokir browser — tap Play sekali lagi atau cek volume HP.');
        });
    } else {
      setIsPlayingAudio(true);
    }
  };

  const handleSeekAudio = (seconds: number) => {
    const audio = audioRef.current;
    const clamped = Math.max(0, Math.min(audioDuration, seconds));
    setCurrentPlayTime(clamped);
    if (audio) {
      try {
        audio.currentTime = clamped;
      } catch {}
    }
  };

  const handleStartTimeChange = (newStart: number) => {
    const maxStart = Math.max(0, effectiveTrackDuration - duration);
    setStartTime(Math.max(0, Math.min(maxStart, newStart)));
  };

  const nudgeStartTime = (deltaSeconds: number) => {
    handleStartTimeChange(startTime + deltaSeconds);
  };

  const handleDurationChange = (d: 10 | 15 | 30) => {
    setDuration(d);
    if (startTime + d > effectiveTrackDuration) {
      setStartTime(Math.max(0, effectiveTrackDuration - d));
    }
  };

  const handleSearchMusic = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!searchQuery.trim()) return;

    setIsSearching(true);
    setSearchNotice(null);
    try {
      const results = await musicService.searchTracks(searchQuery);
      setSearchResults(results);
      setHasSearched(true);
    } catch {
      setSearchNotice('Gagal mencari katalog musik. Coba lagi atau pakai mode Tulis Manual.');
    } finally {
      setIsSearching(false);
    }
  };

  const validate = (): string | null => {
    if (!rulesAccepted) {
      return 'Kamu wajib membaca dan menyetujui peraturan HIMASEFESS terlebih dahulu.';
    }
    if (!recipient.trim()) {
      return 'Harap isi nama atau inisial penerima (Untuk Siapa).';
    }
    if (!isAnonymous && !senderAlias.trim()) {
      return 'Harap isi nama pengirim atau centang "Kirim sebagai Anonim".';
    }
    if (submissionType === 'menfess') {
      if (!isMenfessOpen) {
        return 'Pengiriman Menfess lagi ditutup sementara. Pantau Instagram @se.cretfess ya!';
      }
      if (!message.trim() || message.trim().length < 5) {
        return 'Pesan terlalu pendek. Tulis minimal 5 karakter.';
      }
      if (message.length > 1800) {
        return 'Pesan melebihi batas 1800 karakter.';
      }
    }
    if (submissionType === 'songfess') {
      if (!isSongfessOpen) {
        return 'Sesi Songfess sedang ditutup oleh pengurus HIMASE. Silakan pantau Instagram @se.cretfess untuk jadwal pembukaan sesi.';
      }
      if (manualSongMode) {
        if (!manualSongTitle.trim() || !manualSongArtist.trim()) {
          return 'Isi judul lagu dan nama penyanyinya dulu ya.';
        }
      } else if (!selectedTrack) {
        return 'Silakan cari dan pilih lagu dulu (atau pakai mode Tulis Manual).';
      }
    }
    return null;
  };

  const handleCloseSuccessModal = () => {
    setSuccessModalData(null);
    setMessage('');
    setSelectedTrack(null);
    setSearchResults([]);
    setSearchQuery('');
    setManualSongTitle('');
    setManualSongArtist('');
    setManualSongRange('01:00 – 01:15');
    setRecipient('');
    setSenderAlias('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting) return;
    setErrorMessage(null);

    const error = validate();
    if (error) {
      setErrorMessage(error);
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      const trackingCode = submissionService.generateTrackingCode();
      
      const songData: SongData | undefined = submissionType === 'songfess'
        ? manualSongMode
          ? {
              title: manualSongTitle.trim(),
              artist: manualSongArtist.trim(),
              duration: 15,
              formattedTimeRange: manualSongRange.trim() || '01:00 – 01:15'
            }
          : selectedTrack
            ? {
                title: selectedTrack.title,
                artist: selectedTrack.artist,
                albumArtUrl: selectedTrack.artworkUrl,
                thumbnailUrl: selectedTrack.artworkUrl,
                startTime,
                endTime: startTime + duration,
                duration,
                formattedTimeRange: `${musicService.formatSecondsToTime(startTime)} – ${musicService.formatSecondsToTime(startTime + duration)}`
              }
            : undefined
        : undefined;

      const finalMessage = submissionType === 'songfess' && songData
        ? `Mempersembahkan lagu "${songData.title}" (${songData.artist}) [${songData.formattedTimeRange || '15s'}]`
        : message.trim();

      // Auto-render HD Card(s) directly to Cloudinary (supports multi-slide Carousel for long Menfess)
      let cardImageUrl: string | undefined = undefined;
      let cardImageUrls: string[] | undefined = undefined;
      try {
        const tempSubmission = {
          id: 'temp',
          trackingCode,
          type: submissionType,
          recipient: recipient.trim(),
          senderAlias: isAnonymous ? 'Anonim' : (senderAlias.trim() || 'Anonim'),
          isAnonymous,
          category: 'general' as const,
          message: finalMessage,
          theme,
          songData,
          status: 'PENDING' as const,
          createdAt: new Date().toISOString()
        };

        const slideTexts = submissionType === 'menfess' ? splitMessageIntoSlides(finalMessage) : [finalMessage];

        if (submissionType === 'menfess' && slideTexts.length > 1) {
          // Multi-slide Menfess Carousel: render all 3:4 slides & upload in parallel
          const slideDataUrls = await cloudinaryService.exportMenfessSlides(tempSubmission);
          const uploaded = await Promise.all(
            slideDataUrls.map((dataUrl, idx) =>
              cloudinaryService.uploadCardImage(dataUrl, trackingCode, idx === 0 ? '' : `_s${idx + 1}`)
            )
          );
          const validUrls = uploaded.filter((u): u is string => Boolean(u));
          if (validUrls.length > 0) {
            cardImageUrl = validUrls[0];
            cardImageUrls = validUrls;
          }
        } else {
          let canvasDataUrl: string | null = null;
          const targetElement = (exportCardRef.current?.querySelector('.rounded-2xl, .rounded-3xl') || exportCardRef.current?.firstElementChild || exportCardRef.current) as HTMLElement | null;

          if (targetElement) {
            try {
              canvasDataUrl = await toPng(targetElement, {
                pixelRatio: 3,
                quality: 1,
                cacheBust: true,
                style: {
                  transform: 'none'
                }
              });
            } catch (e) {
              console.warn('toPng DOM capture warning:', e);
            }
          }

          if (!canvasDataUrl) {
            canvasDataUrl = await cloudinaryService.exportStoryCanvas(tempSubmission);
          }

          if (canvasDataUrl) {
            const uploadedUrl = await cloudinaryService.uploadCardImage(canvasDataUrl, trackingCode);
            if (uploadedUrl) {
              cardImageUrl = uploadedUrl;
            }
          }
        }
      } catch (renderErr) {
        console.warn('Auto-render to Cloudinary failed:', renderErr);
      }

      const created = await submissionService.createSubmission({
        trackingCode,
        type: submissionType,
        recipient: recipient.trim(),
        senderAlias: isAnonymous ? 'Anonim' : (senderAlias.trim() || 'Anonim'),
        isAnonymous,
        category: 'general',
        message: finalMessage,
        theme,
        songData,
        cardImageUrl,
        ...(cardImageUrls ? { cardImageUrls } : {})
      });

      // If songfess was submitted, immediately refresh session quota count
      if (submissionType === 'songfess') {
        submissionService.getSessionStatus().then(setSessionStatus).catch(() => {});
        onSessionUpdated?.();
      }

      let telegramDispatched = false;
      try {
        const telegramResult = await telegramService.notifyTelegramGroup(created);
        telegramDispatched = Boolean(telegramResult?.success);
      } catch (err) {
        console.warn('Telegram notification failed:', err);
      }

      localStorage.setItem(RATE_LIMIT_KEY, Date.now().toString());
      setCooldownRemaining(10);

      try {
        confetti({
          particleCount: 70,
          spread: 60,
          origin: { y: 0.6 }
        });
      } catch {
        // Confetti optional
      }

      setSuccessModalData({
        code: trackingCode,
        telegramDispatched
      });
    } catch (err) {
      console.error('Submission failed:', err);
      setErrorMessage('Terjadi kendala saat mengirim pesan. Silakan coba kembali.');
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleCopyCode = () => {
    if (successModalData?.code) {
      navigator.clipboard.writeText(successModalData.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  return (
    <div className="editorial-container py-10 md:py-16">
      
      <div className="max-w-2xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="text-center space-y-3">
          <div className="pill-badge pill-maroon text-xs">
            Formulir Pengiriman
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#2D160E] tracking-tight">
            Ungkapkan{' '}
            <span className="highlight-maroon-box">
              Perasaanmu
            </span>
          </h1>
          <p className="text-xs sm:text-sm text-[#6B5347] font-medium leading-relaxed">
            Pesanmu bakal dicek admin dulu sebelum naik ke Feed / Story Instagram <strong>@se.cretfess</strong>.
          </p>

          {/* Type Selector (Menfess vs Songfess) */}
          <div className="pt-2 flex items-center justify-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => setSubmissionType('menfess')}
              className={`btn btn-capsule text-xs sm:text-sm py-2 px-5 transition-all flex items-center gap-2 ${
                submissionType === 'menfess'
                  ? 'btn-primary'
                  : 'btn-white'
              }`}
            >
              <Mail size={14} />
              <span>Menfess Anonim</span>
              {isMenfessOpen ? (
                <span className="text-[10px] bg-emerald-100 text-emerald-900 border border-emerald-300 px-2 py-0.5 rounded-full font-bold">
                  Buka
                </span>
              ) : (
                <span className="text-[10px] bg-rose-100 text-rose-900 border border-rose-300 px-2 py-0.5 rounded-full font-bold">
                  Tutup
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSubmissionType('songfess')}
              className={`btn btn-capsule text-xs sm:text-sm py-2 px-5 transition-all flex items-center gap-2 ${
                submissionType === 'songfess'
                  ? 'btn-maroon'
                  : 'btn-white'
              }`}
            >
              <Music size={14} />
              <span>Songfess (Lagu)</span>
              {isSongfessOpen ? (
                <span className="text-[10px] bg-emerald-100 text-emerald-900 border border-emerald-300 px-2 py-0.5 rounded-full font-bold">
                  Buka
                </span>
              ) : (
                <span className="text-[10px] bg-rose-100 text-rose-900 border border-rose-300 px-2 py-0.5 rounded-full font-bold">
                  Tutup
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Live Session Quota Status Pill */}
        {liveSession && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-[#2D160E] shadow-[2.5px_2.5px_0_#2D160E] text-xs">
            <div className="flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${isSongfessOpen ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
              <span className="font-black text-[#2D160E]">
                {isSongfessOpen ? 'Sesi Songfess Dibuka' : 'Sesi Songfess Ditutup'}
              </span>
              <span className="text-[#6B5347] font-semibold">({liveSession.operatingHours})</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[11px] font-bold text-[#6B5347]">
                Tersisa {liveSession.quotaRemaining} slot
              </span>
              <span className="font-mono font-bold bg-[#FAF8F5] border border-[#2D160E] px-2 py-0.5 rounded-md text-[#2D160E]">
                Kuota: {liveSession.quotaUsed} / {liveSession.quotaTotal}
              </span>
            </div>
          </div>
        )}


        {/* Rate Limiting Notice */}
        {cooldownRemaining > 0 && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-2.5 text-xs text-amber-900 font-semibold">
            <Clock size={16} className="shrink-0 text-amber-700 mt-0.5" />
            <div>
              <p className="font-bold">Mode Rate Limiting Aktif (1 kiriman per 10 menit)</p>
              <p>Tersisa ~{cooldownRemaining} menit lagi. (Dalam mode dev, kamu tetap dapat menguji kirim).</p>
            </div>
          </div>
        )}

        {errorMessage && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 flex items-center gap-2 text-xs text-rose-800 font-bold">
            <AlertCircle size={15} className="shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* ========================================================
            MAIN SUBMISSION FORM (Clean & Focused, No Live Preview)
        ======================================================== */}
        <div className="editorial-card p-6 sm:p-8 bg-white">
          <form onSubmit={handleSubmit} className="space-y-4">
            
            {/* Target Recipient */}
            <div>
              <label className="input-label flex items-center justify-between">
                <span>Untuk Siapa? (Target) <span className="text-[#800020]">*</span></span>
                <span className="text-[11px] font-normal text-[#6B5347]">Contoh: @clarissa atau Kak Lab SE</span>
              </label>
              <input
                type="text"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder="Tulis nama, inisial, atau akun target..."
                className="editorial-input"
                maxLength={60}
                required
              />
            </div>

            {/* Sender Identity */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-[#FAF8F5] border border-[#2D160E] space-y-3">
              <div>
                <label className="input-label flex items-center justify-between">
                  <span>Nama Pengirim / Alias {!isAnonymous && <span className="text-[#800020]">*</span>}</span>
                  <span className="text-[11px] font-normal text-[#6B5347]">
                    {isAnonymous ? 'Mode Anonim Aktif' : 'Contoh: Ahmad, Teman Sebangku, dll.'}
                  </span>
                </label>
                <input
                  type="text"
                  value={isAnonymous ? 'Anonim' : senderAlias}
                  onChange={(e) => {
                    if (!isAnonymous) setSenderAlias(e.target.value);
                  }}
                  disabled={isAnonymous}
                  placeholder="Ketik nama atau panggilanmu..."
                  className={`editorial-input text-xs sm:text-sm transition-all ${
                    isAnonymous ? 'bg-[#F0ECE4] text-[#8C7A70] italic cursor-not-allowed border-dashed' : 'bg-white'
                  }`}
                  maxLength={50}
                  required={!isAnonymous}
                />
              </div>

              <div className="pt-1 border-t border-[#2D160E]/15">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isAnonymous}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setIsAnonymous(checked);
                      if (checked) {
                        setSenderAlias('');
                      }
                    }}
                    className="w-4 h-4 accent-[#800020] rounded cursor-pointer"
                  />
                  <span className="text-xs sm:text-sm font-bold text-[#2D160E]">
                    Kirim sebagai Anonim (Sembunyikan nama asli / alias)
                  </span>
                  <span className="pill-badge pill-white text-[10px] py-0.5 px-2 text-[#2D160E]">
                    Identitas Rahasia
                  </span>
                </label>
              </div>
            </div>

            {/* Songfess Dedicated YouTube Search & Trim Section */}
            {submissionType === 'songfess' && (
              !isSongfessOpen ? (
                /* Closed Notification Card */
                <div className="p-6 rounded-2xl bg-rose-50/80 border-2 border-rose-300 shadow-[3px_3px_0_#2D160E] space-y-4 text-center">
                  <div className="w-14 h-14 rounded-full bg-rose-100 border border-rose-300 flex items-center justify-center mx-auto text-rose-600 shadow-[2px_2px_0_#2D160E]">
                    <Music size={26} />
                  </div>

                  <div className="space-y-1.5">
                    <span className="pill-badge text-[10px] !bg-rose-200 !text-rose-950 border-rose-300 font-bold">
                      Sesi Ditutup Sementara
                    </span>
                    <h3 className="text-lg sm:text-xl font-black text-[#2D160E]">
                      Sesi Songfess Sedang Ditutup
                    </h3>
                    <p className="text-xs sm:text-sm text-[#6B5347] max-w-md mx-auto leading-relaxed font-medium">
                      Saat ini pengurus HIMASE sedang menutup sesi Songfess. Pantau terus Instagram <strong>@se.cretfess</strong> untuk mengetahui kapan sesi Songfess dibuka kembali!
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                    <a
                      href="https://www.instagram.com/se.cretfess/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-maroon text-xs font-bold py-2.5 px-4 flex items-center justify-center gap-1.5 shadow-[2px_2px_0_#2D160E]"
                    >
                      <InstagramIcon size={14} />
                      <span>Pantau Instagram @se.cretfess</span>
                      <ExternalLink size={12} />
                    </a>

                    <button
                      type="button"
                      onClick={() => setSubmissionType('menfess')}
                      className="btn btn-white text-xs font-bold py-2.5 px-4 flex items-center justify-center gap-1.5 shadow-[2px_2px_0_#2D160E]"
                    >
                      <Mail size={14} />
                      <span>Kirim Menfess Saja (Buka 24 Jam)</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-4 sm:p-5 rounded-2xl bg-[#FAF8FC] border border-[#2D160E] shadow-[2.5px_2.5px_0_#2D160E] space-y-4">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setManualSongMode(false)}
                        className={`px-3 py-1 rounded-full text-[11px] font-bold border border-[#2D160E] transition-colors ${
                          !manualSongMode ? 'bg-[#800020] text-white' : 'bg-white text-[#2D160E]'
                        }`}
                      >
                        Cari Lagu Resmi
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setManualSongMode(true);
                          setSelectedTrack(null);
                        }}
                        className={`px-3 py-1 rounded-full text-[11px] font-bold border border-[#2D160E] transition-colors ${
                          manualSongMode ? 'bg-[#800020] text-white' : 'bg-white text-[#2D160E]'
                        }`}
                      >
                        Tulis Manual
                      </button>
                    </div>
                  {selectedTrack && !manualSongMode && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTrack(null);
                      }}
                      className="text-[11px] font-bold text-[#800020] hover:underline flex items-center gap-1"
                    >
                      <RotateCcw size={11} />
                      <span>Ganti Lagu</span>
                    </button>
                  )}
                </div>

                {/* 0. Manual Song Input Mode */}
                {manualSongMode ? (
                  <div className="space-y-3">
                    <div>
                      <label className="input-label text-xs">
                        Judul Lagu <span className="text-[#800020]">*</span>
                      </label>
                      <input
                        type="text"
                        value={manualSongTitle}
                        onChange={(e) => setManualSongTitle(e.target.value)}
                        placeholder="Contoh: Untungnya, Hidup Harus Tetap Berjalan"
                        className="editorial-input text-xs sm:text-sm"
                        maxLength={80}
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="input-label text-xs">
                          Penyanyi / Band <span className="text-[#800020]">*</span>
                        </label>
                        <input
                          type="text"
                          value={manualSongArtist}
                          onChange={(e) => setManualSongArtist(e.target.value)}
                          placeholder="Contoh: Bernadya"
                          className="editorial-input text-xs sm:text-sm"
                          maxLength={60}
                        />
                      </div>
                      <div>
                        <label className="input-label text-xs">
                          Bagian / Menit Favorit
                        </label>
                        <input
                          type="text"
                          value={manualSongRange}
                          onChange={(e) => setManualSongRange(e.target.value)}
                          placeholder="Contoh: 01:15 – 01:30 atau Reff 1"
                          className="editorial-input text-xs sm:text-sm"
                          maxLength={35}
                        />
                      </div>
                    </div>
                  </div>
                ) : !selectedTrack ? (
                  /* 1. Official Music Catalog Search Bar */
                  <div className="space-y-3">
                    <label className="input-label text-xs">
                      Cari Judul Lagu atau Artis (Katalog Resmi IG Music) <span className="text-[#800020]">*</span>
                    </label>
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSearchMusic();
                            }
                          }}
                          placeholder="Ketik judul lagu / artis (contoh: Bernadya, Hindia, NIKI)..."
                          className="editorial-input text-xs sm:text-sm pl-9"
                        />
                        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9A8077]" />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSearchMusic()}
                        disabled={isSearching || !searchQuery.trim()}
                        className="btn btn-primary text-xs font-bold px-4 shrink-0 flex items-center gap-1.5"
                      >
                        {isSearching ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Search size={13} />
                        )}
                        <span>Cari</span>
                      </button>
                    </div>

                    {searchNotice && (
                      <p className="text-[11px] text-[#6B5347] font-semibold bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                        {searchNotice}
                      </p>
                    )}

                    {hasSearched && !isSearching && searchResults.length === 0 && !searchNotice && (
                      <p className="text-xs text-[#6B5347] font-semibold bg-[#FAF8F5] p-3 rounded-xl border border-[#2D160E] text-center">
                        Lagu "{searchQuery}" nggak ketemu. Coba kata kunci lain atau klik <strong>Tulis Manual</strong> di atas.
                      </p>
                    )}

                    {searchResults.length > 0 && (
                      <div className="space-y-2 pt-1 max-h-72 overflow-y-auto pr-1">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B5347]">
                          Pilih Lagu:
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {searchResults.map((track) => (
                            <div
                              key={track.id}
                              onClick={() => {
                                setSelectedTrack(track);
                                const reff1 = musicService.getRecommendedTimestamps(track.durationSec, 15)[1]?.seconds ?? 45;
                                setStartTime(reff1);
                                setDuration(15);
                              }}
                              className="p-2.5 rounded-xl border border-[#2D160E] bg-white hover:bg-[#800020]/10 cursor-pointer transition-all flex items-center gap-2.5 group shadow-[1.5px_1.5px_0_#2D160E]"
                            >
                              <img
                                src={track.artworkUrl}
                                alt={track.title}
                                className="w-12 h-12 rounded-lg object-cover border border-[#2D160E]/30 shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <h5 className="text-xs font-black text-[#2D160E] truncate group-hover:text-[#800020]">
                                  {track.title}
                                </h5>
                                <p className="text-[11px] font-semibold text-[#6B5347] truncate">
                                  {track.artist}
                                </p>
                                <span className="inline-block mt-0.5 text-[10px] font-bold text-[#800020]">
                                  Pilih &rarr;
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  /* 2. Official Music Preview + Timestamp Picker + Synced Lyrics */
                  <div className="space-y-4">
                    {/* Card 1: Official Audio Preview Player */}
                    <div className="p-4 rounded-2xl bg-white border border-[#2D160E] shadow-[2px_2px_0_#2D160E] space-y-3">
                      <div className="flex items-center gap-3">
                        <img
                          src={selectedTrack.artworkUrl}
                          alt={selectedTrack.title}
                          className="w-14 h-14 rounded-xl object-cover border border-[#2D160E]/30 shrink-0 shadow-sm"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#800020] flex items-center gap-1">
                            <Music size={10} />
                            Preview Lagu Resmi
                          </span>
                          <h4 className="text-sm font-black text-[#2D160E] truncate">
                            {selectedTrack.title}
                          </h4>
                          <p className="text-xs font-semibold text-[#6B5347] truncate">
                            {selectedTrack.artist}
                          </p>
                        </div>

                        {selectedTrack.previewUrl && (
                          <button
                            type="button"
                            onClick={handleTogglePlayAudio}
                            aria-label={isPlayingAudio ? 'Jeda preview' : 'Putar preview'}
                            className={`w-12 h-12 rounded-full border-2 border-[#2D160E] flex items-center justify-center shrink-0 shadow-[2px_2px_0_#2D160E] transition-all active:translate-y-0.5 ${
                              isPlayingAudio
                                ? 'bg-amber-200 text-[#2D160E]'
                                : 'bg-[#800020] text-white hover:bg-[#66001A]'
                            }`}
                          >
                            {isPlayingAudio ? <Pause size={20} /> : <Play size={20} className="ml-0.5" />}
                          </button>
                        )}
                      </div>

                      {selectedTrack.previewUrl && (
                        <>
                          <audio
                            ref={audioRef}
                            src={selectedTrack.previewUrl}
                            preload="metadata"
                            playsInline
                            onLoadedMetadata={(e) => {
                              const dur = Math.floor(e.currentTarget.duration || 30);
                              if (dur > 0) setAudioDuration(dur);
                            }}
                            onTimeUpdate={(e) => setCurrentPlayTime(Math.floor(e.currentTarget.currentTime))}
                            onEnded={() => {
                              setIsPlayingAudio(false);
                              setCurrentPlayTime(0);
                            }}
                            className="sr-only"
                          />

                          <div className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#2D160E]/15 space-y-1.5">
                            <input
                              type="range"
                              min={0}
                              max={audioDuration}
                              step={1}
                              value={Math.min(currentPlayTime, audioDuration)}
                              onChange={(e) => handleSeekAudio(Number(e.target.value))}
                              className="w-full accent-[#800020] cursor-pointer"
                            />
                            <div className="flex items-center justify-between text-[10px] font-mono font-bold text-[#6B5347]">
                              <span className="text-[#800020]">{musicService.formatSecondsToTime(currentPlayTime)}</span>
                              <span className="font-sans font-semibold text-[#9A8077]">
                                {isPlayingAudio ? 'Memutar preview resmi 30s...' : 'Tap ▶ untuk dengar preview lagu'}
                              </span>
                              <span>{musicService.formatSecondsToTime(audioDuration)}</span>
                            </div>
                          </div>
                        </>
                      )}

                      {audioError && (
                        <p className="text-[11px] font-semibold text-rose-600">{audioError}</p>
                      )}
                    </div>

                    {/* Card 2: Timestamp Picker + Interactive Synced Lyrics */}
                    <div className="p-4 rounded-2xl bg-white border border-[#2D160E] shadow-[2px_2px_0_#2D160E] space-y-3.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <Sliders size={14} className="text-[#800020] shrink-0" />
                          <span className="text-xs font-black text-[#2D160E]">
                            Pilih Detik Bagian Lagu
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          <span className="text-[10px] font-bold text-[#6B5347] mr-1">Durasi:</span>
                          {([10, 15, 30] as const).map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => handleDurationChange(d)}
                              className={`px-2.5 py-0.5 text-xs font-bold rounded-full border border-[#2D160E] transition-all ${
                                duration === d
                                  ? 'bg-[#800020] shadow-[1.5px_1.5px_0_#2D160E] text-white'
                                  : 'bg-[#FAF8F5] text-[#6B5347] hover:bg-white'
                              }`}
                            >
                              {d}s
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Big Time Readout + Mobile-Friendly -5s / -1s / +1s / +5s Steppers */}
                      <div className="flex items-center justify-between gap-1.5 p-2.5 rounded-xl bg-[#FAF8F5] border border-[#2D160E]/20">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => nudgeStartTime(-5)}
                            className="px-2 py-1.5 rounded-lg bg-white border border-[#2D160E]/30 text-[11px] font-black text-[#2D160E] hover:border-[#800020] hover:text-[#800020] active:scale-95 transition-all"
                          >
                            -5s
                          </button>
                          <button
                            type="button"
                            onClick={() => nudgeStartTime(-1)}
                            className="px-2 py-1.5 rounded-lg bg-white border border-[#2D160E]/30 text-[11px] font-black text-[#2D160E] hover:border-[#800020] hover:text-[#800020] active:scale-95 transition-all"
                          >
                            -1s
                          </button>
                        </div>

                        <div className="text-center px-1">
                          <div className="text-sm sm:text-base font-mono font-black text-[#800020] tracking-wide">
                            {musicService.formatSecondsToTime(startTime)} – {musicService.formatSecondsToTime(startTime + duration)}
                          </div>
                          <div className="text-[10px] font-semibold text-[#6B5347]">
                            Potongan {duration} detik
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => nudgeStartTime(1)}
                            className="px-2 py-1.5 rounded-lg bg-white border border-[#2D160E]/30 text-[11px] font-black text-[#2D160E] hover:border-[#800020] hover:text-[#800020] active:scale-95 transition-all"
                          >
                            +1s
                          </button>
                          <button
                            type="button"
                            onClick={() => nudgeStartTime(5)}
                            className="px-2 py-1.5 rounded-lg bg-white border border-[#2D160E]/30 text-[11px] font-black text-[#2D160E] hover:border-[#800020] hover:text-[#800020] active:scale-95 transition-all"
                          >
                            +5s
                          </button>
                        </div>
                      </div>

                      {/* IG-Style Visual Segment Window + Smooth Range Slider */}
                      <div className="space-y-1.5">
                        <div className="relative h-3 w-full rounded-full bg-[#EFEAE4] border border-[#2D160E]/20 overflow-hidden">
                          <div
                            className="absolute top-0 bottom-0 rounded-full bg-[#800020] transition-all duration-100"
                            style={{
                              left: `${Math.min(100, (startTime / effectiveTrackDuration) * 100)}%`,
                              width: `${Math.max(4, Math.min(100, (duration / effectiveTrackDuration) * 100))}%`,
                            }}
                          />
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(10, effectiveTrackDuration - duration)}
                          step={1}
                          value={startTime}
                          onChange={(e) => handleStartTimeChange(Number(e.target.value))}
                          className="w-full accent-[#800020] cursor-pointer"
                        />
                        <div className="flex items-center justify-between text-[10px] font-mono font-bold text-[#9A8077]">
                          <span>00:00</span>
                          <span className="font-sans font-semibold text-[#6B5347]">
                            {syncedLyrics.length > 0 ? 'Geser bar atau tap langsung baris lirik di bawah' : 'Geser bar atau tap -/+ buat ngepasin'}
                          </span>
                          <span>{musicService.formatSecondsToTime(effectiveTrackDuration)}</span>
                        </div>
                      </div>

                      {/* Synced Lyrics Viewer (IG Music Style) — Shown automatically when available */}
                      {loadingLyrics ? (
                        <div className="rounded-xl bg-[#FAF8F5] border border-[#2D160E]/15 py-4 flex items-center justify-center gap-2 text-xs font-semibold text-[#6B5347]">
                          <Loader2 size={13} className="animate-spin text-[#800020]" />
                          <span>Memuat lirik lagu...</span>
                        </div>
                      ) : syncedLyrics.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-[#6B5347]">
                              Lirik & Detik ({musicService.formatSecondsToTime(startTime)} – {musicService.formatSecondsToTime(startTime + duration)}):
                            </span>
                            <span className="text-[10px] font-bold text-emerald-700">
                              Tap lirik buat lompat detik
                            </span>
                          </div>
                          <div
                            ref={lyricsContainerRef}
                            className="relative max-h-52 overflow-y-auto rounded-xl bg-[#FAF8F5] border border-[#2D160E]/20 p-2 space-y-1.5 scroll-smooth"
                          >
                            {syncedLyrics.map((line, idx) => {
                              const nextTime = syncedLyrics[idx + 1]?.time ?? effectiveTrackDuration;
                              const isInRange =
                                (line.time >= startTime && line.time < startTime + duration) ||
                                (line.time < startTime && nextTime > startTime);
                              return (
                                <button
                                  key={`${line.time}-${idx}`}
                                  type="button"
                                  data-lyric-active={isInRange ? 'true' : undefined}
                                  onClick={() => handleStartTimeChange(line.time)}
                                  className={`w-full text-left px-2.5 py-2 rounded-lg transition-all flex items-start gap-2.5 ${
                                    isInRange
                                      ? 'bg-[#800020]/10 border border-[#800020]/40 text-[#2D160E] font-bold shadow-xs'
                                      : 'text-[#6B5347] hover:bg-white hover:text-[#2D160E] font-medium'
                                  }`}
                                >
                                  <span
                                    className={`text-[11px] font-mono shrink-0 px-2 py-0.5 rounded-md border ${
                                      isInRange
                                        ? 'bg-[#800020] text-white border-[#2D160E] font-black'
                                        : 'bg-white text-[#2D160E] border-[#2D160E]/20 font-bold'
                                    }`}
                                  >
                                    {musicService.formatSecondsToTime(line.time)}
                                  </span>
                                  <span className="text-xs leading-relaxed pt-0.5 flex-1">
                                    {line.text}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : plainLyrics ? (
                        <div className="space-y-1.5">
                          <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6B5347]">
                            Lirik Lagu:
                          </span>
                          <div className="max-h-40 overflow-y-auto rounded-xl bg-[#FAF8F5] border border-[#2D160E]/20 p-3 text-xs text-[#2D160E] whitespace-pre-line leading-relaxed font-medium">
                            {plainLyrics}
                          </div>
                        </div>
                      ) : null}

                      {/* Quick Timestamp Shortcuts */}
                      <div className="pt-2 border-t border-[#2D160E]/10 space-y-1.5">
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6B5347]">
                          Rekomendasi Bagian Paling Enak (1-Tap):
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {musicService
                            .getRecommendedTimestamps(effectiveTrackDuration, duration)
                            .map((rec) => {
                              const isSelected = Math.abs(startTime - rec.seconds) <= 2;
                              return (
                                <button
                                  key={rec.label}
                                  type="button"
                                  onClick={() => handleStartTimeChange(rec.seconds)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all flex items-center gap-1 ${
                                    isSelected
                                      ? 'bg-[#800020] text-white border-[#2D160E] shadow-[1.5px_1.5px_0_#2D160E]'
                                      : rec.recommended
                                        ? 'bg-[#FEEAA1]/70 text-[#2D160E] border-[#2D160E] hover:bg-[#FEEAA1]'
                                        : 'bg-[#FAF8F5] text-[#2D160E] border-[#2D160E]/30 hover:border-[#2D160E]'
                                  }`}
                                >
                                  <span>{rec.label}</span>
                                  <span className="font-mono opacity-80">
                                    ({musicService.formatSecondsToTime(rec.seconds)})
                                  </span>
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )
          )}

          {/* Message Textarea (Hanya untuk Menfess) */}
          {submissionType === 'menfess' && !isMenfessOpen && (
            <div className="p-6 rounded-2xl bg-rose-50/80 border-2 border-rose-300 shadow-[3px_3px_0_#2D160E] text-center space-y-3">
              <h3 className="text-base sm:text-lg font-black text-rose-950">
                Pengiriman Menfess Lagi Ditutup
              </h3>
              <p className="text-xs sm:text-sm text-rose-800 max-w-md mx-auto leading-relaxed font-medium">
                Menfess sementara ditutup (belum launching atau sedang maintenance). Pantau terus Instagram <strong>@se.cretfess</strong> buat info jam bukanya!
              </p>
              <a
                href="https://www.instagram.com/se.cretfess/"
                target="_blank"
                rel="noreferrer"
                className="btn btn-maroon btn-sm inline-flex items-center gap-1.5 text-xs font-bold"
              >
                <span>Pantau Instagram @se.cretfess</span>
              </a>
            </div>
          )}

          {submissionType === 'menfess' && isMenfessOpen && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="input-label mb-0">
                  Isi Pesan <span className="text-[#800020]">*</span>
                </label>
                <span className={`text-[11px] font-mono font-bold ${
                  message.length > 1650 ? 'text-[#800020]' : 'text-[#6B5347]'
                }`}>
                  {message.length} / 1800
                  {splitMessageIntoSlides(message).length > 1 && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-[#800020]/10 text-[#800020]">
                      {splitMessageIntoSlides(message).length} Slide IG
                    </span>
                  )}
                </span>
              </div>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Tuliskan isi hatimu atau ceritamu dengan sopan dan penuh kehangatan... (Pesan panjang otomatis dibagi jadi beberapa slide Carousel IG)"
                className="editorial-textarea"
                maxLength={1800}
                required
              />
            </div>
          )}

          {/* ========================================================
              RULES DISCLAIMER & MANDATORY ACCEPTANCE BOX (Before Submit)
          ======================================================== */}
          <div className="editorial-card p-5 bg-[#FAF8F5] border border-[#2D160E] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldAlert size={18} className="text-[#800020] shrink-0" />
                <h3 className="text-sm font-black text-[#2D160E]">
                  Wajib Baca Peraturan Komunitas
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setShowRulesModal(true)}
                className="btn btn-white btn-sm flex items-center gap-1.5 self-start sm:self-auto text-xs font-bold"
              >
                <BookOpen size={13} />
                <span>Buka Ketentuan & Rules</span>
              </button>
            </div>

            <p className="text-xs text-[#6B5347] leading-relaxed font-medium">
              Untuk menjaga kenyamanan bersama, dilarang keras mengirimkan ujaran kebencian, SARA, bullying, 
              dan penyebaran data pribadi (doxxing). Kiriman yang melanggar akan langsung ditolak pengurus.
            </p>

            {/* Mandatory Checkbox */}
            <div className="pt-2 border-t border-[#2D160E]/15">
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rulesAccepted}
                  onChange={(e) => setRulesAccepted(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-[#800020] rounded cursor-pointer shrink-0"
                />
                <span className="text-xs font-bold text-[#2D160E] leading-normal">
                  Saya telah membaca, memahami, dan berjanji mematuhi seluruh peraturan HIMASEFESS.
                  {!rulesAccepted && <span className="text-[#800020] ml-1">(Wajib dicentang)</span>}
                </span>
              </label>
            </div>
          </div>

          {/* Submit Action Button */}
          <div className="pt-3">
            <button
              type="submit"
              disabled={
                isSubmitting ||
                !rulesAccepted ||
                (submissionType === 'songfess' && !isSongfessOpen) ||
                (submissionType === 'menfess' && !isMenfessOpen)
              }
              className={`w-full btn text-sm sm:text-base py-3 flex items-center justify-center gap-2 transition-all ${
                rulesAccepted &&
                (submissionType !== 'songfess' || isSongfessOpen) &&
                (submissionType !== 'menfess' || isMenfessOpen)
                  ? 'btn-primary'
                  : 'bg-gray-200 text-gray-400 border-gray-300 cursor-not-allowed shadow-none'
              }`}
            >
              {isSubmitting ? (
                <span>Lagi ngirim pesanmu...</span>
              ) : (submissionType === 'songfess' && !isSongfessOpen) ? (
                <span>Sesi Songfess Lagi Tutup (Pantau IG @se.cretfess)</span>
              ) : (submissionType === 'menfess' && !isMenfessOpen) ? (
                <span>Menfess Lagi Tutup (Pantau IG @se.cretfess)</span>
              ) : (
                <>
                  <Send size={16} />
                  <span>Kirim Sekarang</span>
                </>
              )}
            </button>

            {!rulesAccepted && (
              <p className="text-[11px] text-[#800020] font-bold text-center mt-2">
                * Centang kotak persetujuan rules di atas untuk mengaktifkan tombol kirim.
              </p>
            )}

            {rulesAccepted && submissionType === 'songfess' && !isSongfessOpen && (
              <p className="text-[11px] text-rose-600 font-bold text-center mt-2">
                * Sesi Songfess sedang ditutup oleh pengurus. Silakan pilih tab Menfess (Buka 24 Jam) atau pantau Instagram @se.cretfess.
              </p>
            )}
          </div>

          </form>
        </div>

      </div>

      {/* ========================================================
          RULES MODAL POPUP
      ======================================================== */}
      {showRulesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="editorial-card p-6 sm:p-8 bg-white max-w-lg w-full max-h-[90vh] overflow-y-auto space-y-4 shadow-[6px_6px_0_#2D160E] relative">
            
            <div className="flex items-center justify-between pb-3 border-b border-[#2D160E]/15">
              <div className="flex items-center gap-2">
                <ShieldCheck size={20} className="text-[#800020]" />
                <h3 className="text-base sm:text-lg font-black text-[#2D160E]">
                  Ketentuan & Peraturan HIMASEFESS
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowRulesModal(false)}
                className="p-1 rounded-lg border border-[#2D160E] bg-[#FAF8F5] text-[#2D160E] hover:bg-[#800020] hover:text-white transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-xs text-[#2D160E]">
              
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 space-y-1">
                <p className="font-black text-rose-800 flex items-center gap-1.5">
                  <Ban size={14} />
                  1. Larangan SARA & Ujaran Kebencian
                </p>
                <p className="text-[#6B5347] leading-relaxed">
                  Dilarang mendiskriminasi suku, agama, ras, dan antargolongan, maupun melontarkan penghinaan kebencian.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-1">
                <p className="font-black text-amber-800 flex items-center gap-1.5">
                  <AlertCircle size={14} />
                  2. Anti-Bullying & Body Shaming
                </p>
                <p className="text-[#6B5347] leading-relaxed">
                  Dilarang mencela fisik, menyebarkan rumor jahat tanpa bukti, atau memojokkan rekan kampus.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-purple-50 border border-purple-200 space-y-1">
                <p className="font-black text-purple-800 flex items-center gap-1.5">
                  <Lock size={14} />
                  3. Perlindungan Privasi & Anti-Doxxing
                </p>
                <p className="text-[#6B5347] leading-relaxed">
                  Dilarang membagikan no. telepon/WhatsApp, alamat rumah/kost, plat nomor kendaraan, atau data privat.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 space-y-1">
                <p className="font-black text-emerald-800 flex items-center gap-1.5">
                  <Clock size={14} />
                  4. Rate Limiting (Anti-Spam)
                </p>
                <p className="text-[#6B5347] leading-relaxed">
                  Dibatasi 1 kiriman setiap 10 menit per perangkat demi membagi kuota secara adil.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-[#800020]/5 border border-[#800020]/25 space-y-1">
                <p className="font-black text-[#800020] flex items-center gap-1.5">
                  <Music size={14} />
                  5. Ketentuan Songfess
                </p>
                <p className="text-[#6B5347] leading-relaxed">
                  Gunakan judul lagu dan artis yang jelas. Lirik tidak boleh bermuatan pornografi atau kekerasan eksplisit.
                </p>
              </div>

            </div>

            <div className="pt-3 border-t border-[#2D160E]/15 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRulesAccepted(true);
                  setShowRulesModal(false);
                }}
                className="btn btn-primary text-xs py-2 px-5"
              >
                Saya Paham & Setuju
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================
          SUCCESS MODAL WITH TRACKING CODE
      ======================================================== */}
      {successModalData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="editorial-card p-6 sm:p-8 bg-white max-w-md w-full space-y-4 shadow-[6px_6px_0_#2D160E] relative">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-full bg-[#800020] border border-[#2D160E] flex items-center justify-center mx-auto text-white shadow-[2px_2px_0_#2D160E]">
                <CheckCircle size={26} />
              </div>

              <h3 className="text-xl font-black text-[#2D160E]">
                Pesan Berhasil Terkirim!
              </h3>
              <p className="text-xs text-[#6B5347] leading-relaxed">
                Pesanmu udah masuk antrean dan langsung diteruskan ke admin @se.cretfess!
              </p>
            </div>

            {/* Tracking Code Box */}
            <div className="p-3.5 rounded-xl bg-[#FAF8F5] border border-[#2D160E] space-y-1.5 text-center">
              <p className="text-[11px] font-bold text-[#6B5347] uppercase tracking-wider">
                Kode Tiket Pelacakanmu:
              </p>
              <div className="flex items-center justify-center gap-2">
                <span className="text-xl font-black font-mono text-[#2D160E] tracking-wider">
                  #{successModalData.code}
                </span>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="p-1.5 rounded-lg bg-white border border-[#2D160E] text-[#2D160E] hover:bg-[#800020] hover:text-white transition-colors"
                  title="Salin Kode"
                >
                  {copiedCode ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                </button>
              </div>
              <p className="text-[10px] text-[#6B5347]">
                Simpan kode ini untuk melacak status persetujuan atau publikasi pesanmu.
              </p>
            </div>

            {/* Action buttons */}
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const code = successModalData.code;
                  handleCloseSuccessModal();
                  onNavigateStatus(code);
                }}
                className="w-full btn btn-primary text-xs sm:text-sm py-2.5 flex items-center justify-center gap-1.5"
              >
                <span>Lacak Status Tiket Sekarang</span>
                <ArrowRight size={14} />
              </button>

              <button
                type="button"
                onClick={handleCloseSuccessModal}
                className="w-full btn btn-white text-xs py-2"
              >
                Tutup & Tulis Pesan Lain
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Offscreen LiveCardPreview for pixel-perfect identical export with Admin Panel */}
      <div 
        aria-hidden="true" 
        style={{ 
          position: 'fixed', 
          left: -99999, 
          top: 0, 
          width: 360, 
          pointerEvents: 'none', 
          opacity: 0,
          zIndex: -1 
        }}
      >
        <div ref={exportCardRef}>
          <LiveCardPreview
            type={submissionType}
            recipient={recipient.trim()}
            senderAlias={isAnonymous ? 'Anonim' : (senderAlias.trim() || 'Anonim')}
            isAnonymous={isAnonymous}
            category="general"
            message={submissionType === 'songfess' && selectedTrack
              ? `Mempersembahkan lagu "${selectedTrack.title}" (${selectedTrack.artist}) [${musicService.formatSecondsToTime(startTime)} – ${musicService.formatSecondsToTime(startTime + duration)}]`
              : message.trim()}
            theme={theme}
            songData={submissionType === 'songfess'
              ? manualSongMode
                ? {
                    title: manualSongTitle.trim() || 'Judul Lagu Pilihan',
                    artist: manualSongArtist.trim() || 'Artis',
                    duration: 15,
                    formattedTimeRange: manualSongRange.trim() || '01:00 – 01:15'
                  }
                : selectedTrack
                  ? {
                      title: selectedTrack.title,
                      artist: selectedTrack.artist,
                      albumArtUrl: selectedTrack.artworkUrl,
                      thumbnailUrl: selectedTrack.artworkUrl,
                      startTime,
                      endTime: startTime + duration,
                      duration,
                      formattedTimeRange: `${musicService.formatSecondsToTime(startTime)} – ${musicService.formatSecondsToTime(startTime + duration)}`
                    }
                  : undefined
              : undefined}
            trackingCode="SF-CARD"
            showThemePicker={false}
          />
        </div>
      </div>

    </div>
  );
};
