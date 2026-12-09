import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import {
  Home,
  Music,
  Search,
  BookOpen,
  ExternalLink,
  Copy,
  Check,
  X,
  Clock,
  Heart,
  Share2,
  UserPlus,
  Loader2,
  RotateCcw,
  AlertCircle,
  Ban,
  Lock,
  CheckCircle,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  PenLine,
  BadgeCheck,
  Play,
  Pause
} from 'lucide-react';
import type { CardTheme, SongData, Submission, SubmissionType } from '../../types';
import { submissionService, type LiveSessionStatus } from '../../services/firebase';
import { telegramService } from '../../services/telegram';
import { musicService, type MusicTrackResult } from '../../services/music';
import { cloudinaryService } from '../../services/cloudinary';
import { splitMessageIntoSlides } from '../../utils/slides';
import { getSafeInstagramUrl } from '../../utils/url';
import { saveTicketToHistory } from '../../utils/ticketHistory';
import { StatusTrackerPage } from './StatusTrackerPage';
import { HowItWorksPage } from './HowItWorksPage';
import { InstagramIcon } from '../common/Doodles';
import { SongClipPicker } from '../common/SongClipPicker';
import { playYouTubeClip, seekYouTubeClip, stopYouTubeClip } from '../../utils/youtubePlayer';

interface PublicFeedPageProps {
  sessionStatus: LiveSessionStatus | null;
  onSessionUpdated: () => void;
  initialTrackingCode?: string;
}

type NavTabId = 'home' | 'songfess' | 'compose' | 'track' | 'rules';

const RATE_LIMIT_KEY = 'himasefess_last_submit_time';
const RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000;
const LIKED_STORAGE_KEY = 'secretfess_liked_posts_v1';

function formatRelativeTime(isoDate: string): string {
  const ts = new Date(isoDate || 0).getTime();
  if (!Number.isFinite(ts) || ts <= 0) return 'baru saja';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}j`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay}h`;
  return new Date(ts).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
}

function cleanDisplayMessage(raw: string): string {
  return String(raw || '')
    .replace(/\n*Pilih aksi moderasi melalui tombol di bawah:?\s*$/i, '')
    .trim();
}

export const PublicFeedPage: React.FC<PublicFeedPageProps> = ({
  sessionStatus: propSessionStatus,
  onSessionUpdated,
  initialTrackingCode = ''
}) => {
  const [activeNav, setActiveNav] = useState<NavTabId>(initialTrackingCode ? 'track' : 'home');
  const [selectedTrackCode, setSelectedTrackCode] = useState(initialTrackingCode);
  const [activeFilter, setActiveFilter] = useState<'all' | 'menfess' | 'songfess'>('all');

  // Public Feed State (Strictly POSTED submissions only)
  const [posts, setPosts] = useState<Submission[]>([]);
  const [feedLoading, setFeedLoading] = useState(true);
  const [visibleCount, setVisibleCount] = useState(12);
  const [searchQueryBar, setSearchQueryBar] = useState('');
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(LIKED_STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Live Session
  const [localSession, setLocalSession] = useState<LiveSessionStatus | null>(null);
  const liveSession = propSessionStatus || localSession;
  const isSongfessOpen = liveSession ? (liveSession.isOpen && liveSession.quotaRemaining > 0) : true;
  const isMenfessOpen = liveSession ? (liveSession.isMenfessOpen !== false) : true;
  const allowPublicMenfessToFrom = liveSession ? (liveSession.showMenfessToFrom !== false) : true;

  // Inline Composer States
  const [composerType, setComposerType] = useState<SubmissionType>('menfess');
  const [message, setMessage] = useState('');
  const [includeMenfessToFrom, setIncludeMenfessToFrom] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [senderAlias, setSenderAlias] = useState('');
  const theme: CardTheme = 'maroon_cream';

  // Songfess Search & Optional Short Note (Opsi 2)
  const [songSearch, setSongSearch] = useState('');
  const [songResults, setSongResults] = useState<MusicTrackResult[]>([]);
  const [isSearchingSong, setIsSearchingSong] = useState(false);
  const [hasSearchedSong, setHasSearchedSong] = useState(false);
  const [songSearchNotice, setSongSearchNotice] = useState<string | null>(null);
  const [selectedTrack, setSelectedTrack] = useState<MusicTrackResult | null>(null);
  const [selectedYouTubeId, setSelectedYouTubeId] = useState<string | null>(null);
  const [songTimeInput, setSongTimeInput] = useState('');
  const [songClipStartSec, setSongClipStartSec] = useState<number>(60);
  const [songLyricSnippet, setSongLyricSnippet] = useState('');
  const [songNote, setSongNote] = useState('');
  const [manualSongMode, setManualSongMode] = useState(false);
  const [manualSongTitle, setManualSongTitle] = useState('');
  const [manualSongArtist, setManualSongArtist] = useState('');
  const [manualSongRange, setManualSongRange] = useState('01:00 - 01:15');

  // Shared Audio Player (YouTube Exact-Second 15s Clip + iTunes Preview Fallback)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeEngineRef = useRef<'yt' | 'html' | null>(null);
  const [playingAudioKey, setPlayingAudioKey] = useState<string | null>(null);
  const [loadingAudioKey, setLoadingAudioKey] = useState<string | null>(null);
  const [audioProgress, setAudioProgress] = useState<number>(0);
  const [livePlaybackSec, setLivePlaybackSec] = useState<number | null>(null);
  const [resolvedPreviews, setResolvedPreviews] = useState<Record<string, string>>({});
  const [resolvedYouTubeIds, setResolvedYouTubeIds] = useState<Record<string, string>>({});

  // Rules & Submit Guard
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [cooldownRemaining, setCooldownRemaining] = useState<number>(0);
  const [successModalData, setSuccessModalData] = useState<{
    code: string;
    telegramDispatched: boolean;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const stopAudioPlayback = () => {
    stopYouTubeClip();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    activeEngineRef.current = null;
    setPlayingAudioKey(null);
    setAudioProgress(0);
    setLivePlaybackSec(null);
  };

  useEffect(() => {
    return () => {
      stopYouTubeClip();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const playHtmlAudioFallback = async (
    key: string,
    directPreviewUrl?: string,
    fallbackQuery?: string
  ) => {
    let url = directPreviewUrl || resolvedPreviews[key] || '';
    if (!url && fallbackQuery) {
      setLoadingAudioKey(key);
      try {
        const matches = await musicService.searchTracks(fallbackQuery);
        const found = matches.find((t) => Boolean(t.previewUrl));
        if (found?.previewUrl) {
          url = found.previewUrl;
          setResolvedPreviews((prev) => ({ ...prev, [key]: url }));
        }
      } catch {
        // Ignore lookup error
      } finally {
        setLoadingAudioKey(null);
      }
    }

    if (!url) {
      showToast('Preview audio belum tersedia untuk lagu ini.');
      return;
    }

    try {
      const audio = new Audio(url);
      audio.crossOrigin = 'anonymous';
      audioRef.current = audio;
      activeEngineRef.current = 'html';
      setPlayingAudioKey(key);
      setAudioProgress(0);
      setLivePlaybackSec(null);

      audio.addEventListener('timeupdate', () => {
        if (audio.duration && Number.isFinite(audio.duration)) {
          setAudioProgress((audio.currentTime / audio.duration) * 100);
        }
      });
      audio.addEventListener('ended', () => {
        if (audioRef.current === audio) {
          activeEngineRef.current = null;
          setPlayingAudioKey(null);
          setAudioProgress(0);
        }
      });
      audio.addEventListener('error', () => {
        if (audioRef.current === audio) {
          activeEngineRef.current = null;
          setPlayingAudioKey(null);
          setAudioProgress(0);
          showToast('Gagal memutar preview audio.');
        }
      });

      await audio.play();
    } catch {
      stopAudioPlayback();
      showToast('Browser memblokir pemutaran audio. Coba ketuk lagi.');
    }
  };

  const handleToggleAudio = async (opts: {
    key: string;
    title?: string;
    artist?: string;
    startSec?: number;
    durationSec?: number;
    youtubeVideoId?: string | null;
    skipYouTubeLookup?: boolean;
    previewUrl?: string;
  }) => {
    const {
      key,
      title,
      artist,
      startSec = 45,
      durationSec = 15,
      previewUrl,
      skipYouTubeLookup = false,
    } = opts;
    if (playingAudioKey === key) {
      stopAudioPlayback();
      return;
    }

    stopAudioPlayback();

    let videoId = opts.youtubeVideoId || resolvedYouTubeIds[key] || '';
    if (!videoId && !skipYouTubeLookup && title && artist) {
      setLoadingAudioKey(key);
      try {
        const res = await musicService.resolveYouTubeAudio(title, artist);
        if (res.found && res.videoId) {
          videoId = res.videoId;
          setResolvedYouTubeIds((prev) => ({ ...prev, [key]: videoId }));
        }
      } catch {
        // Fallback below
      } finally {
        setLoadingAudioKey(null);
      }
    }

    if (videoId) {
      setLoadingAudioKey(key);
      const started = await playYouTubeClip({
        videoId,
        startSec,
        durationSec,
        onProgress: (pct, curSec) => {
          setAudioProgress(pct);
          setLivePlaybackSec(curSec);
        },
        onEnded: () => {
          activeEngineRef.current = null;
          setPlayingAudioKey(null);
          setAudioProgress(0);
          setLivePlaybackSec(null);
        },
        onError: () => {
          activeEngineRef.current = null;
          setPlayingAudioKey(null);
          setAudioProgress(0);
          setLivePlaybackSec(null);
          // Automatic fallback to iTunes 30s preview if embed is blocked by label
          void playHtmlAudioFallback(key, previewUrl, `${title || ''} ${artist || ''}`.trim());
        },
      });
      setLoadingAudioKey(null);
      if (started) {
        activeEngineRef.current = 'yt';
        setPlayingAudioKey(key);
        setAudioProgress(0);
        setLivePlaybackSec(startSec);
        return;
      }
    }

    // Fallback: iTunes 30s preview
    await playHtmlAudioFallback(key, previewUrl, `${title || ''} ${artist || ''}`.trim());
  };

  const loadFeed = async () => {
    setFeedLoading(true);
    try {
      const data = await submissionService.getPostedSubmissions(50);
      setPosts(data);
    } catch {
      // ignore
    } finally {
      setFeedLoading(false);
    }
  };

  useEffect(() => {
    loadFeed();
    submissionService.getSessionStatus().then(setLocalSession).catch(() => {});

    const lastSubmit = localStorage.getItem(RATE_LIMIT_KEY);
    if (lastSubmit) {
      const elapsed = Date.now() - Number(lastSubmit);
      if (elapsed < RATE_LIMIT_COOLDOWN_MS) {
        setCooldownRemaining(Math.ceil((RATE_LIMIT_COOLDOWN_MS - elapsed) / 60000));
      }
    }
  }, []);

  // Debounced iTunes catalog search for Songfess
  useEffect(() => {
    if (composerType !== 'songfess' || manualSongMode || selectedTrack) return;
    const q = songSearch.trim();
    if (q.length < 2) return;
    const timer = setTimeout(async () => {
      setIsSearchingSong(true);
      setSongSearchNotice(null);
      try {
        const res = await musicService.searchTracks(q);
        setSongResults(res);
        setHasSearchedSong(true);
      } catch {
        setSongSearchNotice('Gagal memuat katalog lagu. Coba lagi atau pakai Tulis Manual.');
      } finally {
        setIsSearchingSong(false);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [songSearch, composerType, manualSongMode, selectedTrack]);

  const useMenfessToFrom = composerType === 'menfess' && allowPublicMenfessToFrom && includeMenfessToFrom;

  const navigateTab = (tab: NavTabId) => {
    setActiveNav(tab);
    setErrorMessage(null);
    if (tab === 'home') {
      setActiveFilter('all');
      setComposerType('menfess');
    } else if (tab === 'songfess') {
      setActiveFilter('songfess');
      setComposerType('songfess');
    } else if (tab === 'compose') {
      setTimeout(() => {
        document.getElementById('sf-inline-composer')?.focus({ preventScroll: true });
      }, 150);
    }
    const lenisInstance = (window as unknown as { __lenis?: { scrollTo: (target: number, opts?: { duration?: number }) => void } }).__lenis;
    if (lenisInstance) {
      lenisInstance.scrollTo(0, { duration: 0.55 });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const validate = (): string | null => {
    if (cooldownRemaining > 0) {
      return `Tunggu ~${cooldownRemaining} menit lagi sebelum mengirim pesan berikutnya.`;
    }
    if (!rulesAccepted) {
      return 'Centang persetujuan aturan terlebih dahulu.';
    }
    if (composerType === 'menfess') {
      if (!isMenfessOpen) {
        return 'Pengiriman Menfess lagi ditutup sementara.';
      }
      if (!message.trim() || message.trim().length < 5) {
        return 'Tulis minimal 5 karakter.';
      }
      if (message.length > 1800) {
        return 'Pesan melebihi batas 1800 karakter.';
      }
      if (useMenfessToFrom && !recipient.trim()) {
        return 'Isi kolom "Untuk" atau tutup opsi Untuk & Dari.';
      }
    } else {
      if (!isSongfessOpen) {
        return 'Sesi Songfess sedang ditutup.';
      }
      if (!recipient.trim()) {
        return 'Isi penerima lagu dulu.';
      }
      if (manualSongMode) {
        if (!manualSongTitle.trim() || !manualSongArtist.trim()) {
          return 'Isi judul lagu dan penyanyinya dulu.';
        }
      } else if (!selectedTrack) {
        return 'Pilih lagu dari pencarian atau pakai Tulis Manual.';
      }
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting) return;
    setErrorMessage(null);

    const err = validate();
    if (err) {
      setErrorMessage(err);
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      const trackingCode = submissionService.generateTrackingCode();
      const trimmedSongNote = songNote.trim().slice(0, 120);

      const songData: SongData | undefined =
        composerType === 'songfess'
          ? manualSongMode
            ? {
                title: manualSongTitle.trim(),
                artist: manualSongArtist.trim(),
                duration: 15,
                formattedTimeRange: manualSongRange.trim() || 'Bebas (Bagian Reff)',
                ...(trimmedSongNote ? { note: trimmedSongNote } : {})
              }
            : selectedTrack
              ? {
                  title: selectedTrack.title,
                  artist: selectedTrack.artist,
                  albumArtUrl: selectedTrack.artworkUrl,
                  thumbnailUrl: selectedTrack.artworkUrl,
                  ...(selectedTrack.previewUrl ? { previewUrl: selectedTrack.previewUrl } : {}),
                  ...(selectedYouTubeId ? { youtubeVideoId: selectedYouTubeId } : {}),
                  startTime: songClipStartSec,
                  endTime: songClipStartSec + 15,
                  duration: 15,
                  formattedTimeRange: songTimeInput.trim() || 'Bebas (Bagian Reff)',
                  ...(songLyricSnippet.trim() ? { favoriteLyric: songLyricSnippet.trim() } : {}),
                  ...(trimmedSongNote ? { note: trimmedSongNote } : {})
                }
              : undefined
          : undefined;

      const finalMessage =
        composerType === 'songfess' && songData
          ? trimmedSongNote ||
            `Mempersembahkan lagu "${songData.title}" (${songData.artist}) [${songData.formattedTimeRange || '15s'}]`
          : message.trim();

      const isUsingToFrom = composerType === 'songfess' || useMenfessToFrom;
      const effectiveRecipient = isUsingToFrom ? recipient.trim() : '-';
      const effectiveAnonymous = !isUsingToFrom || !senderAlias.trim();
      const effectiveSender = effectiveAnonymous ? 'Anonim' : senderAlias.trim();
      const hideToFrom = !isUsingToFrom;

      let cardImageUrl: string | undefined;
      let cardImageUrls: string[] | undefined;
      try {
        const tempSubmission: Submission = {
          id: 'temp',
          trackingCode,
          type: composerType,
          recipient: effectiveRecipient,
          senderAlias: effectiveSender,
          isAnonymous: effectiveAnonymous,
          hideToFrom,
          category: 'general',
          message: finalMessage,
          theme,
          songData,
          status: 'PENDING',
          createdAt: new Date().toISOString()
        };

        const slideTexts =
          composerType === 'menfess' ? splitMessageIntoSlides(finalMessage) : [finalMessage];

        if (composerType === 'menfess' && slideTexts.length > 1) {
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
          const canvasDataUrl = await cloudinaryService.exportStoryCanvas(tempSubmission);
          if (canvasDataUrl) {
            const uploadedUrl = await cloudinaryService.uploadCardImage(canvasDataUrl, trackingCode);
            if (uploadedUrl) cardImageUrl = uploadedUrl;
          }
        }
      } catch (renderErr) {
        console.warn('Auto-render to Cloudinary failed:', renderErr);
      }

      const created = await submissionService.createSubmission({
        trackingCode,
        type: composerType,
        recipient: effectiveRecipient,
        senderAlias: effectiveSender,
        isAnonymous: effectiveAnonymous,
        hideToFrom,
        category: 'general',
        message: finalMessage,
        theme,
        songData,
        cardImageUrl,
        ...(cardImageUrls ? { cardImageUrls } : {})
      });

      if (composerType === 'songfess') {
        submissionService.getSessionStatus().then(setLocalSession).catch(() => {});
        onSessionUpdated();
      }

      let telegramDispatched = false;
      try {
        const tgRes = await telegramService.notifyTelegramGroup(created);
        telegramDispatched = Boolean(tgRes?.success);
      } catch {
        // non-fatal
      }

      localStorage.setItem(RATE_LIMIT_KEY, Date.now().toString());
      setCooldownRemaining(10);

      // Simpan kode tiket secara lokal di perangkat (otomatis terhapus setelah 7 hari)
      const ticketPreview =
        composerType === 'songfess' && songData?.title
          ? `${songData.title}${songData.artist ? ` — ${songData.artist}` : ''}`
          : finalMessage;
      saveTicketToHistory({
        code: trackingCode,
        type: composerType,
        preview: ticketPreview
      });

      try {
        confetti({ particleCount: 65, spread: 60, origin: { y: 0.6 } });
      } catch {
        // optional
      }

      setSuccessModalData({ code: trackingCode, telegramDispatched });
    } catch {
      setErrorMessage('Terjadi kendala saat mengirim pesan. Silakan coba lagi.');
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleCloseSuccessModal = () => {
    stopAudioPlayback();
    setSuccessModalData(null);
    setMessage('');
    setRecipient('');
    setSenderAlias('');
    setIncludeMenfessToFrom(false);
    setSelectedTrack(null);
    setSelectedYouTubeId(null);
    setSongLyricSnippet('');
    setSongSearch('');
    setSongResults([]);
    setSongTimeInput('');
    setSongNote('');
    setManualSongTitle('');
    setManualSongArtist('');
    setManualSongRange('01:00 – 01:15');
  };

  const handleToggleLike = (id: string) => {
    setLikedIds((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(LIKED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleQuickSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQueryBar.trim().toUpperCase().replace(/^#/, '');
    if (/^SF-\d{4}-[A-Z0-9]{4,10}$/i.test(q)) {
      setSelectedTrackCode(q);
      setActiveNav('track');
      const lenisInstance = (window as unknown as { __lenis?: { scrollTo: (target: number, opts?: { duration?: number }) => void } }).__lenis;
    if (lenisInstance) {
      lenisInstance.scrollTo(0, { duration: 0.55 });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    }
  };

  const filteredPosts = posts.filter((p) => {
    const matchType = activeFilter === 'all' || p.type === activeFilter;
    const q = searchQueryBar.trim().toLowerCase();
    const matchSearch =
      !q ||
      p.trackingCode.toLowerCase().includes(q) ||
      p.message.toLowerCase().includes(q) ||
      (p.recipient || '').toLowerCase().includes(q) ||
      (p.songData?.title || '').toLowerCase().includes(q) ||
      (p.songData?.artist || '').toLowerCase().includes(q);
    return matchType && matchSearch;
  });

  const visiblePosts = filteredPosts.slice(0, visibleCount);
  const slideCountPreview = composerType === 'menfess' ? splitMessageIntoSlides(message).length : 1;

  // Mobile Bottom Bar: Fixed Center Beranda + 2 Left / 2 Right Side Tabs
  const mobileLeftTabs: Array<{ id: NavTabId; label: string; icon: React.ReactNode }> = [
    { id: 'songfess', label: 'Songfess', icon: <Music size={19} strokeWidth={2.1} /> },
    { id: 'compose', label: 'Kirim', icon: <PenLine size={19} strokeWidth={2.1} /> }
  ];
  const mobileRightTabs: Array<{ id: NavTabId; label: string; icon: React.ReactNode }> = [
    { id: 'track', label: 'Lacak', icon: <Search size={19} strokeWidth={2.1} /> },
    { id: 'rules', label: 'Aturan', icon: <BookOpen size={19} strokeWidth={2.1} /> }
  ];

  const isFeedOrCompose = activeNav === 'home' || activeNav === 'songfess' || activeNav === 'compose';

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#2D160E] selection:bg-[#800020] selection:text-white">
      {toast && (
        <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#2D160E] text-[#FAF7F2] text-xs font-semibold shadow-lg">
          {toast}
        </div>
      )}

      {/* 3-Column Light X Layout in Se.Cretfess Signature Warm Cream + Maroon Palette */}
      <div className="max-w-[1220px] mx-auto flex justify-center">
        {/* LEFT SIDEBAR (Desktop — pinned fixed to viewport while center feed scrolls) */}
        <aside className="hidden md:flex flex-col justify-between self-start w-[240px] lg:w-[260px] shrink-0 sticky top-0 h-dvh px-4 py-5 border-r border-[#2D160E]/10">
          <div className="space-y-6">
            <button
              type="button"
              onClick={() => navigateTab('home')}
              className="px-3 text-left block"
            >
              <img
                src="/logo/logo-full-dark.png"
                alt="Se.Cretfess"
                className="h-7 w-auto object-contain"
              />
            </button>

            <nav className="space-y-1">
              {[
                { id: 'home' as NavTabId, icon: <Home size={21} />, label: 'Beranda' },
                {
                  id: 'songfess' as NavTabId,
                  icon: <Music size={21} />,
                  label: 'Songfess',
                  dotOpen: isSongfessOpen
                },
                { id: 'track' as NavTabId, icon: <Search size={21} />, label: 'Lacak Tiket' },
                { id: 'rules' as NavTabId, icon: <BookOpen size={21} />, label: 'Aturan' }
              ].map((item) => {
                const isActive = activeNav === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTab(item.id)}
                    className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[15px] transition-colors ${
                      isActive
                        ? 'font-bold text-[#800020] bg-[#800020]/10'
                        : 'font-medium text-[#6B5347] hover:bg-[#2D160E]/5 hover:text-[#2D160E]'
                    }`}
                  >
                    <span className="flex items-center gap-3.5">
                      <span className={isActive ? 'text-[#800020]' : ''}>{item.icon}</span>
                      <span>{item.label}</span>
                    </span>
                    {item.dotOpen !== undefined && (
                      <span
                        className={`w-2 h-2 rounded-full ${
                          item.dotOpen ? 'bg-emerald-500' : 'bg-[#C4B5AC]'
                        }`}
                        title={item.dotOpen ? 'Songfess Buka' : 'Songfess Tutup'}
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={() => navigateTab('compose')}
              className="w-full py-3 rounded-full bg-[#800020] hover:bg-[#6A001A] text-white font-bold text-sm shadow-xs transition-colors"
            >
              Tulis Pesan
            </button>
          </div>

          <div className="px-3 py-3 text-[11px] text-[#6B5347] leading-relaxed border-t border-[#2D160E]/10">
            <p className="font-bold text-[#2D160E]">Se.Cretfess · HIMASE</p>
            <p className="mt-0.5">100% anonim tanpa login. Semua kiriman dicek pengurus sebelum tayang.</p>
          </div>
        </aside>

        {/* CENTER COLUMN */}
        <main className="w-full max-w-[600px] min-h-screen bg-white md:border-r border-[#2D160E]/10 pb-32 md:pb-12">
          {/* Mobile Clean Top Header */}
          <header className="md:hidden sticky top-0 z-20 bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#2D160E]/10 px-4 h-12 flex items-center justify-between">
            <button type="button" onClick={() => navigateTab('home')}>
              <img
                src="/logo/logo-full-dark.png"
                alt="Se.Cretfess"
                className="h-[22px] w-auto object-contain"
              />
            </button>
            <a
              href="https://instagram.com/se.cretfess"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6B5347] hover:text-[#800020] transition-colors"
            >
              <InstagramIcon size={14} className="text-[#800020] shrink-0" />
              <span>@se.cretfess</span>
            </a>
          </header>

          {activeNav === 'track' ? (
            <div>
              <div className="sticky top-12 md:top-0 z-20 h-[52px] bg-white/95 backdrop-blur-md border-b border-[#2D160E]/10 px-4 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigateTab('home')}
                  aria-label="Kembali ke Beranda"
                  className="w-8 h-8 -ml-1.5 rounded-full flex items-center justify-center text-[#2D160E] hover:bg-[#FAF7F2] transition-colors"
                >
                  <ArrowLeft size={17} />
                </button>
                <div className="min-w-0">
                  <h1 className="text-[15px] font-bold text-[#2D160E] leading-tight">
                    Lacak Tiket
                  </h1>
                  <p className="text-[11px] text-[#6B5347] truncate leading-tight">
                    Pantau status Menfess &amp; Songfess
                  </p>
                </div>
              </div>
              <StatusTrackerPage initialTrackingCode={selectedTrackCode} />
            </div>
          ) : activeNav === 'rules' ? (
            <div>
              <div className="sticky top-12 md:top-0 z-20 h-[52px] bg-white/95 backdrop-blur-md border-b border-[#2D160E]/10 px-4 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigateTab('home')}
                  aria-label="Kembali ke Beranda"
                  className="w-8 h-8 -ml-1.5 rounded-full flex items-center justify-center text-[#2D160E] hover:bg-[#FAF7F2] transition-colors"
                >
                  <ArrowLeft size={17} />
                </button>
                <div className="min-w-0">
                  <h1 className="text-[15px] font-bold text-[#2D160E] leading-tight">
                    Panduan &amp; Aturan
                  </h1>
                  <p className="text-[11px] text-[#6B5347] truncate leading-tight">
                    Cara kirim anonim ke @se.cretfess
                  </p>
                </div>
              </div>
              <HowItWorksPage onNavigateSubmit={() => navigateTab('compose')} />
            </div>
          ) : (
            <>
              {/* Sticky Feed Tabs / Compose Header — uniform h-[52px] across all tabs */}
              {activeNav === 'compose' ? (
                <div className="sticky top-12 md:top-0 z-20 h-[52px] bg-white/95 backdrop-blur-md border-b border-[#2D160E]/10 px-4 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => navigateTab('home')}
                    aria-label="Kembali ke Beranda"
                    className="w-8 h-8 -ml-1.5 rounded-full flex items-center justify-center text-[#2D160E] hover:bg-[#FAF7F2] transition-colors"
                  >
                    <ArrowLeft size={17} />
                  </button>
                  <div className="min-w-0">
                    <h1 className="text-[15px] font-bold text-[#2D160E] leading-tight">
                      Tulis Pesan
                    </h1>
                    <p className="text-[11px] text-[#6B5347] truncate leading-tight">
                      Kirim Menfess atau Songfess secara anonim
                    </p>
                  </div>
                </div>
              ) : (
                <div className="sticky top-12 md:top-0 z-20 h-[52px] bg-white/95 backdrop-blur-md border-b border-[#2D160E]/10 grid grid-cols-3 text-center">
                  {[
                    { id: 'all' as const, label: 'Terbaru' },
                    { id: 'menfess' as const, label: 'Menfess' },
                    { id: 'songfess' as const, label: 'Songfess' }
                  ].map((tab) => {
                    const active = activeFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setActiveFilter(tab.id);
                          if (tab.id === 'songfess') setActiveNav('songfess');
                          else setActiveNav('home');
                        }}
                        className={`relative h-full flex items-center justify-center text-[13px] transition-colors hover:bg-[#FAF7F2] ${
                          active ? 'font-bold text-[#2D160E]' : 'font-medium text-[#6B5347]'
                        }`}
                      >
                        <span>{tab.label}</span>
                        {active && (
                          <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-12 h-[2.5px] rounded-full bg-[#800020]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* CLEAN X-STYLE COMPOSER WITH OFFICIAL AVATAR */}
              {isFeedOrCompose && (
                <form
                  onSubmit={handleSubmit}
                  className="px-3.5 sm:px-4 py-4 border-b border-[#2D160E]/10 flex gap-2.5 sm:gap-3"
                >
                  <img
                    src="/logo/avatar-secretfess.png"
                    alt="Se.Cretfess"
                    className="w-8 h-8 sm:w-9 sm:h-9 rounded-full object-cover shrink-0 mt-0.5 border border-[#2D160E]/15"
                  />

                  <div className="flex-1 min-w-0 space-y-3">
                    {/* Clean Segmented Type Selector */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex items-center p-0.5 rounded-full bg-[#F5EFE6] text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setComposerType('menfess');
                            setErrorMessage(null);
                          }}
                          className={`px-3 py-1 rounded-full font-semibold transition-all ${
                            composerType === 'menfess'
                              ? 'bg-[#800020] text-white shadow-xs'
                              : 'text-[#6B5347] hover:text-[#2D160E]'
                          }`}
                        >
                          Menfess
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setComposerType('songfess');
                            setErrorMessage(null);
                          }}
                          className={`px-3 py-1 rounded-full font-semibold transition-all inline-flex items-center gap-1.5 ${
                            composerType === 'songfess'
                              ? 'bg-[#800020] text-white shadow-xs'
                              : 'text-[#6B5347] hover:text-[#2D160E]'
                          }`}
                        >
                          <span>Songfess</span>
                          <span className="text-[10px] font-mono opacity-80">
                            {liveSession ? `${liveSession.quotaUsed}/${liveSession.quotaTotal}` : ''}
                          </span>
                        </button>
                      </div>

                      {composerType === 'menfess' && slideCountPreview > 1 && (
                        <span className="text-[11px] font-mono font-semibold text-[#800020]">
                          {slideCountPreview} slide
                        </span>
                      )}
                    </div>

                    {cooldownRemaining > 0 && (
                      <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                        <Clock size={13} className="shrink-0" />
                        <span>Tunggu ~{cooldownRemaining} menit lagi untuk kirim pesan baru.</span>
                      </div>
                    )}

                    {errorMessage && (
                      <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
                        <AlertCircle size={13} className="shrink-0" />
                        <span>{errorMessage}</span>
                      </div>
                    )}

                    {/* MENFESS INPUT */}
                    {composerType === 'menfess' ? (
                      !isMenfessOpen ? (
                        <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#2D160E]/12 text-xs text-[#6B5347]">
                          <p className="font-semibold text-[#2D160E]">Menfess sementara ditutup</p>
                          <p className="mt-0.5">Pantau Instagram @se.cretfess untuk jadwal buka kembali.</p>
                        </div>
                      ) : (
                        <>
                          <textarea
                            id="sf-inline-composer"
                            value={message}
                            onChange={(e) => setMessage(e.target.value)}
                            rows={activeNav === 'compose' ? 5 : 2}
                            maxLength={1800}
                            placeholder="Tulis ceritamu secara anonim..."
                            className="w-full bg-transparent resize-none outline-none text-[15px] leading-relaxed text-[#2D160E] placeholder:text-[#9C887D]"
                          />

                          {allowPublicMenfessToFrom && includeMenfessToFrom && (
                            <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#2D160E]/12 space-y-2">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="font-semibold text-[#800020]">Untuk &amp; Dari</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIncludeMenfessToFrom(false);
                                    setRecipient('');
                                    setSenderAlias('');
                                  }}
                                  className="inline-flex items-center gap-0.5 text-[#6B5347] hover:text-[#2D160E]"
                                >
                                  <X size={12} />
                                  <span>Tutup</span>
                                </button>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={recipient}
                                  onChange={(e) => setRecipient(e.target.value)}
                                  placeholder="Untuk siapa *"
                                  maxLength={60}
                                  className="px-3 py-1.5 rounded-lg border border-[#2D160E]/15 bg-white text-xs outline-none focus:border-[#800020]"
                                />
                                <input
                                  type="text"
                                  value={senderAlias}
                                  onChange={(e) => setSenderAlias(e.target.value)}
                                  placeholder="Dari (kosong = Anonim)"
                                  maxLength={50}
                                  className="px-3 py-1.5 rounded-lg border border-[#2D160E]/15 bg-white text-xs outline-none focus:border-[#800020]"
                                />
                              </div>
                            </div>
                          )}
                        </>
                      )
                    ) : !isSongfessOpen ? (
                      <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#2D160E]/12 text-xs text-[#6B5347]">
                        <p className="font-semibold text-[#2D160E]">Sesi Songfess sedang ditutup</p>
                        <p className="mt-0.5">
                          Pantau @se.cretfess untuk sesi berikutnya, atau kirim Menfess yang buka 24 jam.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            id="sf-inline-composer"
                            type="text"
                            value={recipient}
                            onChange={(e) => setRecipient(e.target.value)}
                            placeholder="Untuk siapa *"
                            maxLength={60}
                            className="px-3 py-2 rounded-xl border border-[#2D160E]/15 bg-[#FAF7F2] text-xs outline-none focus:border-[#800020] focus:bg-white"
                          />
                          <input
                            type="text"
                            value={senderAlias}
                            onChange={(e) => setSenderAlias(e.target.value)}
                            placeholder="Dari (kosong = Anonim)"
                            maxLength={50}
                            className="px-3 py-2 rounded-xl border border-[#2D160E]/15 bg-[#FAF7F2] text-xs outline-none focus:border-[#800020] focus:bg-white"
                          />
                        </div>

                        <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#2D160E]/12 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setManualSongMode(false)}
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                                  !manualSongMode
                                    ? 'bg-[#800020] text-white'
                                    : 'bg-white text-[#6B5347] border border-[#2D160E]/15'
                                }`}
                              >
                                Cari Lagu
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (playingAudioKey === 'composer') stopAudioPlayback();
                                  setManualSongMode(true);
                                  setSelectedTrack(null);
                                  setSelectedYouTubeId(null);
                                  setSongLyricSnippet('');
                                }}
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                                  manualSongMode
                                    ? 'bg-[#800020] text-white'
                                    : 'bg-white text-[#6B5347] border border-[#2D160E]/15'
                                }`}
                              >
                                Tulis Manual
                              </button>
                            </div>

                            {selectedTrack && !manualSongMode && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (playingAudioKey === 'composer') stopAudioPlayback();
                                  setSelectedTrack(null);
                                  setSelectedYouTubeId(null);
                                  setSongLyricSnippet('');
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#800020] hover:underline"
                              >
                                <RotateCcw size={11} />
                                <span>Ganti</span>
                              </button>
                            )}
                          </div>

                          {manualSongMode ? (
                            <div className="space-y-2">
                              <input
                                type="text"
                                value={manualSongTitle}
                                onChange={(e) => setManualSongTitle(e.target.value)}
                                placeholder="Judul lagu *"
                                maxLength={80}
                                className="w-full px-3 py-1.5 rounded-lg border border-[#2D160E]/15 bg-white text-xs outline-none"
                              />
                              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={manualSongArtist}
                                  onChange={(e) => setManualSongArtist(e.target.value)}
                                  placeholder="Penyanyi *"
                                  maxLength={60}
                                  className="px-3 py-1.5 rounded-lg border border-[#2D160E]/15 bg-white text-xs outline-none"
                                />
                                <input
                                  type="text"
                                  value={manualSongRange}
                                  onChange={(e) => setManualSongRange(e.target.value)}
                                  placeholder="01:00 – 01:15"
                                  maxLength={40}
                                  className="px-3 py-1.5 rounded-lg border border-[#2D160E]/15 bg-white text-xs font-mono outline-none"
                                />
                              </div>
                            </div>
                          ) : selectedTrack ? (
                            <SongClipPicker
                              key={selectedTrack.id}
                              track={selectedTrack}
                              clipStartSec={songClipStartSec}
                              isPlaying={playingAudioKey === 'composer'}
                              isLoadingAudio={loadingAudioKey === 'composer'}
                              audioProgress={playingAudioKey === 'composer' ? audioProgress : 0}
                              livePlaybackSec={playingAudioKey === 'composer' ? livePlaybackSec : null}
                              hasExactAudio={Boolean(selectedYouTubeId)}
                              onResolveYouTubeId={setSelectedYouTubeId}
                              onTogglePlay={() =>
                                handleToggleAudio({
                                  key: 'composer',
                                  title: selectedTrack.title,
                                  artist: selectedTrack.artist,
                                  startSec: songClipStartSec,
                                  durationSec: 15,
                                  youtubeVideoId: selectedYouTubeId,
                                  skipYouTubeLookup: true,
                                  previewUrl: selectedTrack.previewUrl,
                                })
                              }
                              onChangeClip={(startSec, formattedRange, lyricSnippet) => {
                                setSongClipStartSec(startSec);
                                setSongTimeInput(formattedRange);
                                setSongLyricSnippet(lyricSnippet);
                                if (playingAudioKey === 'composer' && activeEngineRef.current === 'yt') {
                                  seekYouTubeClip(startSec, 15);
                                  setLivePlaybackSec(startSec);
                                }
                              }}
                            />
                          ) : (
                            <div className="space-y-2">
                              <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-[#2D160E]/15">
                                {isSearchingSong ? (
                                  <Loader2 size={14} className="animate-spin text-[#800020]" />
                                ) : (
                                  <Search size={14} className="text-[#6B5347]" />
                                )}
                                <input
                                  type="text"
                                  value={songSearch}
                                  onChange={(e) => setSongSearch(e.target.value)}
                                  placeholder="Cari judul lagu atau penyanyi..."
                                  className="w-full bg-transparent text-xs outline-none"
                                />
                              </div>

                              {songSearchNotice && (
                                <p className="text-[11px] text-rose-600">{songSearchNotice}</p>
                              )}

                              {songResults.length > 0 && (
                                <div
                                  data-lenis-prevent
                                  className="max-h-40 overflow-y-auto divide-y divide-[#2D160E]/10 rounded-lg bg-white border border-[#2D160E]/15"
                                >
                                  {songResults.slice(0, 6).map((tr) => (
                                    <button
                                      key={tr.id}
                                      type="button"
                                      onClick={() => {
                                        setSelectedTrack(tr);
                                        setSongResults([]);
                                      }}
                                      className="w-full px-2.5 py-2 flex items-center gap-2.5 text-left hover:bg-[#FAF7F2]"
                                    >
                                      {tr.artworkUrl ? (
                                        <img
                                          src={tr.artworkUrl}
                                          alt={tr.title}
                                          className="w-8 h-8 rounded object-cover shrink-0"
                                        />
                                      ) : (
                                        <div className="w-8 h-8 rounded bg-[#FAF7F2] text-[#800020] flex items-center justify-center shrink-0">
                                          <Music size={13} />
                                        </div>
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <p className="text-xs font-semibold truncate">{tr.title}</p>
                                        <p className="text-[11px] text-[#6B5347] truncate">{tr.artist}</p>
                                      </div>
                                    </button>
                                  ))}
                                </div>
                              )}

                              {hasSearchedSong && !isSearchingSong && songResults.length === 0 && (
                                <p className="text-[11px] text-[#6B5347]">
                                  Tidak ditemukan? Pakai <strong>Tulis Manual</strong>.
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="relative">
                          <input
                            type="text"
                            value={songNote}
                            onChange={(e) => setSongNote(e.target.value.slice(0, 120))}
                            maxLength={120}
                            placeholder="Catatan singkat di kartu Story (opsional)..."
                            className="w-full px-3 py-2 pr-12 rounded-xl border border-[#2D160E]/15 bg-white text-xs outline-none focus:border-[#800020]"
                          />
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono text-[#6B5347]">
                            {songNote.length}/120
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Balanced Responsive Bottom Action Bar (zero overflow even on 280px) */}
                    <div className="pt-2.5 border-t border-[#2D160E]/10 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
                      {/* Row 1 on mobile (Untuk/Dari + char count), inline left on desktop */}
                      {(
                        (composerType === 'menfess' && allowPublicMenfessToFrom && isMenfessOpen) ||
                        (composerType === 'menfess' && message.length > 0)
                      ) && (
                        <div className="flex items-center justify-between gap-2 sm:contents">
                          {composerType === 'menfess' && allowPublicMenfessToFrom && isMenfessOpen ? (
                            <button
                              type="button"
                              onClick={() => setIncludeMenfessToFrom((v) => !v)}
                              className={`inline-flex items-center gap-1 text-xs font-medium transition-colors shrink-0 sm:order-1 ${
                                includeMenfessToFrom
                                  ? 'text-[#800020] font-semibold'
                                  : 'text-[#6B5347] hover:text-[#800020]'
                              }`}
                            >
                              <UserPlus size={14} className="shrink-0" />
                              <span>Untuk/Dari</span>
                            </button>
                          ) : (
                            <span className="sm:hidden" />
                          )}

                          {composerType === 'menfess' && message.length > 0 && (
                            <span className="text-[11px] font-mono text-[#6B5347] tabular-nums shrink-0 sm:hidden">
                              {message.length}/1800
                            </span>
                          )}
                        </div>
                      )}

                      {/* Row 2 on mobile (Setuju Aturan left + Kirim right), balanced left/right */}
                      <div className="flex flex-wrap items-center justify-between gap-2 sm:contents">
                        <div className="inline-flex items-center gap-1.5 text-xs text-[#6B5347] min-w-0 sm:order-2 sm:mr-auto">
                          <input
                            id="sf-composer-rules-accept"
                            type="checkbox"
                            checked={rulesAccepted}
                            onChange={(e) => setRulesAccepted(e.target.checked)}
                            className="w-3.5 h-3.5 accent-[#800020] rounded cursor-pointer shrink-0"
                          />
                          <span className="leading-snug min-w-0">
                            <label
                              htmlFor="sf-composer-rules-accept"
                              className="cursor-pointer select-none"
                            >
                              Setuju{' '}
                            </label>
                            <button
                              type="button"
                              onClick={() => setShowRulesModal(true)}
                              className="font-semibold text-[#800020] underline underline-offset-2"
                            >
                              Aturan
                            </button>
                          </span>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0 sm:order-3">
                          {composerType === 'menfess' && message.length > 0 && (
                            <span className="hidden sm:inline text-[11px] font-mono text-[#6B5347] tabular-nums">
                              {message.length}/1800
                            </span>
                          )}
                          <button
                            type="submit"
                            disabled={
                              isSubmitting ||
                              cooldownRemaining > 0 ||
                              !rulesAccepted ||
                              (composerType === 'menfess' && (!isMenfessOpen || !message.trim())) ||
                              (composerType === 'songfess' && !isSongfessOpen)
                            }
                            className="px-4 py-1.5 rounded-full bg-[#800020] hover:bg-[#6A001A] disabled:bg-[#E7DFD6] disabled:text-[#A08E84] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
                          >
                            {isSubmitting && <Loader2 size={12} className="animate-spin" />}
                            <span>{isSubmitting ? 'Mengirim' : 'Kirim'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </form>
              )}

              {/* TIMELINE FEED (Live POSTED submissions) */}
              {activeNav !== 'compose' && (
                feedLoading ? (
                  <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-[#6B5347]">
                    <Loader2 size={18} className="animate-spin text-[#800020]" />
                    <span>Memuat kiriman...</span>
                  </div>
                ) : visiblePosts.length === 0 ? (
                  <div className="py-16 px-6 text-center space-y-1.5">
                    <p className="text-sm font-bold text-[#2D160E]">Belum ada kiriman tayang</p>
                    <p className="text-xs text-[#6B5347]">
                      Tulis pesan pertamamu di kotak atas — setelah dicek admin akan muncul di sini.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#2D160E]/10">
                    {visiblePosts.map((post) => {
                      const isNoToFrom =
                        post.type === 'menfess' &&
                        (Boolean(post.hideToFrom) || !post.recipient?.trim() || post.recipient.trim() === '-');
                      const displayName =
                        !isNoToFrom &&
                        !post.isAnonymous &&
                        post.senderAlias?.trim() &&
                        post.senderAlias.trim().toLowerCase() !== 'anonim'
                          ? post.senderAlias.trim()
                          : 'Se.Cretfess';
                      const liked = Boolean(likedIds[post.id]);
                      const cleanedBody = cleanDisplayMessage(post.message);
                      const songNoteDisplay =
                        post.type === 'songfess'
                          ? post.songData?.note?.trim() ||
                            (!cleanedBody.startsWith('Mempersembahkan lagu "') ? cleanedBody : '')
                          : '';

                      return (
                        <article
                          key={post.id}
                          className="px-4 py-3.5 hover:bg-[#FAF7F2]/60 transition-colors flex gap-3"
                        >
                          {/* Official Se.Cretfess Avatar PP */}
                          <div className="relative w-9 h-9 shrink-0">
                            <img
                              src="/logo/avatar-secretfess.png"
                              alt="Se.Cretfess"
                              className="w-9 h-9 rounded-full object-cover border border-[#2D160E]/15"
                            />
                            {post.type === 'songfess' && (
                              <span
                                className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#E4A836] text-[#2D160E] border-[1.5px] border-white flex items-center justify-center"
                                title="Songfess"
                              >
                                <Music size={9} strokeWidth={2.5} />
                              </span>
                            )}
                          </div>

                          <div className="flex-1 min-w-0 space-y-1.5">
                            {/* Post Header */}
                            <div className="flex items-center gap-1 min-w-0 text-[13.5px] leading-tight">
                              <span className="font-bold text-[#2D160E] truncate">
                                {displayName}
                              </span>
                              {displayName === 'Se.Cretfess' && (
                                <BadgeCheck size={14} className="text-[#800020] shrink-0" />
                              )}
                              <span className="text-[#6B5347] text-xs truncate">
                                @se.cretfess · {formatRelativeTime(post.createdAt)}
                              </span>
                            </div>

                            {/* Clean Subtle Recipient Line */}
                            {!isNoToFrom && post.recipient && post.recipient !== '-' && (
                              <p className="text-xs font-semibold text-[#800020]">
                                Untuk {post.recipient}
                              </p>
                            )}

                            {/* Menfess Body */}
                            {post.type === 'menfess' && (
                              <p className="text-[15px] text-[#2D160E] leading-[1.55] whitespace-pre-line break-words">
                                {cleanedBody}
                              </p>
                            )}

                            {/* Songfess Body */}
                            {post.type === 'songfess' && (
                              <div className="space-y-2 pt-0.5">
                                {songNoteDisplay && (
                                  <p className="text-[14.5px] text-[#2D160E] leading-relaxed">
                                    {songNoteDisplay}
                                  </p>
                                )}
                                {post.songData && (
                                  <div className="relative overflow-hidden p-2.5 rounded-xl border border-[#2D160E]/12 bg-[#FAF7F2] space-y-1.5">
                                    <div className="flex items-center gap-3">
                                      {post.songData.albumArtUrl ? (
                                        <img
                                          src={post.songData.albumArtUrl}
                                          alt={post.songData.title}
                                          className="w-10 h-10 rounded-lg object-cover shrink-0"
                                        />
                                      ) : (
                                        <div className="w-10 h-10 rounded-lg bg-[#800020] text-white flex items-center justify-center shrink-0">
                                          <Music size={16} />
                                        </div>
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <p className="text-xs font-bold text-[#2D160E] truncate">
                                          {post.songData.title}
                                        </p>
                                        <p className="text-[11px] text-[#6B5347] truncate">
                                          {post.songData.artist}
                                          {post.songData.formattedTimeRange && ` · ${post.songData.formattedTimeRange}`}
                                        </p>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleToggleAudio({
                                            key: post.id,
                                            title: post.songData?.title,
                                            artist: post.songData?.artist,
                                            startSec:
                                              typeof post.songData?.startTime === 'number'
                                                ? post.songData.startTime
                                                : musicService.parseTimeRangeStartSec(
                                                    post.songData?.formattedTimeRange,
                                                    45
                                                  ),
                                            durationSec: Number(post.songData?.duration) || 15,
                                            youtubeVideoId: post.songData?.youtubeVideoId,
                                            previewUrl: post.songData?.previewUrl,
                                          })
                                        }
                                        disabled={loadingAudioKey === post.id}
                                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                                          playingAudioKey === post.id
                                            ? 'bg-[#800020] text-white'
                                            : 'bg-white text-[#800020] border border-[#2D160E]/15 hover:bg-[#800020] hover:text-white'
                                        }`}
                                        aria-label={
                                          playingAudioKey === post.id
                                            ? `Jeda ${post.songData.title}`
                                            : `Putar ${post.songData.title}`
                                        }
                                      >
                                        {loadingAudioKey === post.id ? (
                                          <Loader2 size={13} className="animate-spin" />
                                        ) : playingAudioKey === post.id ? (
                                          <Pause size={13} />
                                        ) : (
                                          <Play size={13} className="ml-0.5" />
                                        )}
                                      </button>
                                    </div>

                                    {post.songData.favoriteLyric && (
                                      <p className="text-[11px] italic text-[#6B5347] border-t border-[#2D160E]/8 pt-1.5 line-clamp-2">
                                        &ldquo;{post.songData.favoriteLyric}&rdquo;
                                      </p>
                                    )}

                                    {playingAudioKey === post.id && (
                                      <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#800020]/15">
                                        <div
                                          className="h-full bg-[#800020] transition-all duration-150"
                                          style={{ width: `${Math.min(100, Math.max(0, audioProgress))}%` }}
                                        />
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Minimal Action Row */}
                            <div className="pt-1.5 flex items-center justify-between text-xs text-[#6B5347]">
                              <div className="flex items-center gap-5">
                                <button
                                  type="button"
                                  onClick={() => handleToggleLike(post.id)}
                                  className={`inline-flex items-center gap-1 transition-colors ${
                                    liked ? 'text-[#800020]' : 'hover:text-[#800020]'
                                  }`}
                                  aria-label="Suka"
                                >
                                  <Heart size={15} className={liked ? 'fill-[#800020]' : ''} />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard
                                      ?.writeText(`https://secretfess.my.id/?track=${post.trackingCode}`)
                                      .catch(() => {});
                                    setCopiedId(post.id);
                                    setTimeout(() => setCopiedId(null), 1500);
                                  }}
                                  className="inline-flex items-center gap-1 hover:text-[#2D160E] transition-colors"
                                  aria-label="Bagikan"
                                >
                                  {copiedId === post.id ? (
                                    <Check size={14} className="text-emerald-600" />
                                  ) : (
                                    <Share2 size={14} />
                                  )}
                                </button>

                                <span className="text-[10.5px] font-mono text-[#9C887D]">
                                  #{post.trackingCode}
                                </span>
                              </div>

                              <a
                                href={getSafeInstagramUrl(post.instagramPostUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B5347] hover:text-[#800020]"
                              >
                                <span>IG</span>
                                <ExternalLink size={11} />
                              </a>
                            </div>
                          </div>
                        </article>
                      );
                    })}

                    {filteredPosts.length > visibleCount && (
                      <div className="p-4 text-center">
                        <button
                          type="button"
                          onClick={() => setVisibleCount((n) => n + 12)}
                          className="px-4 py-1.5 rounded-full border border-[#2D160E]/15 text-xs font-semibold text-[#800020] hover:bg-[#FAF7F2]"
                        >
                          Muat lebih banyak
                        </button>
                      </div>
                    )}
                  </div>
                )
              )}
            </>
          )}
        </main>

        {/* RIGHT SIDEBAR (Desktop — pinned fixed to viewport while center feed scrolls) */}
        <aside className="hidden lg:block self-start w-[320px] shrink-0 px-5 py-4 space-y-4 sticky top-0 h-dvh">
          <form
            onSubmit={handleQuickSearchSubmit}
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-full bg-white border border-[#2D160E]/12 focus-within:border-[#800020]"
          >
            <Search size={15} className="text-[#6B5347] shrink-0" />
            <input
              type="text"
              value={searchQueryBar}
              onChange={(e) => setSearchQueryBar(e.target.value)}
              placeholder="Cari pesan atau #SF-2026..."
              className="w-full bg-transparent text-xs outline-none placeholder:text-[#9C887D]"
            />
          </form>

          <div className="p-4 rounded-2xl bg-white border border-[#2D160E]/10 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-bold text-[#2D160E]">Status Sesi</h2>
              <button
                type="button"
                onClick={loadFeed}
                className="text-[#6B5347] hover:text-[#800020]"
                title="Muat ulang kiriman"
              >
                <RefreshCw size={13} />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#6B5347]">Menfess</span>
                <span className={`font-semibold ${isMenfessOpen ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {isMenfessOpen ? 'Buka' : 'Tutup'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#6B5347]">Songfess #{liveSession?.sessionNumber ?? 1}</span>
                <span className={`font-semibold ${isSongfessOpen ? 'text-emerald-600' : 'text-[#9C887D]'}`}>
                  {isSongfessOpen
                    ? `${liveSession?.quotaUsed ?? 0}/${liveSession?.quotaTotal ?? 50}`
                    : 'Tutup'}
                </span>
              </div>
              <p className="pt-2 border-t border-[#2D160E]/10 text-[11px] text-[#6B5347]">
                Jadwal Songfess nggak nentu — pantau terus IG Story @se.cretfess.
              </p>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white border border-[#2D160E]/10 space-y-2.5">
            <h2 className="text-[13px] font-bold text-[#2D160E]">Aturan Singkat</h2>
            <ul className="space-y-1.5 text-xs leading-relaxed text-[#6B5347]">
              <li>• Tidak mengandung SARA, perundungan, atau sebar data pribadi.</li>
              <li>• Semua kiriman dicek pengurus terlebih dahulu sebelum tayang.</li>
              <li>• Simpan kode tiket untuk cek status kapan saja.</li>
            </ul>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText('https://secretfess.my.id').catch(() => {});
                showToast('Link secretfess.my.id disalin');
              }}
              className="w-full mt-1 py-2 rounded-xl bg-[#FAF7F2] border border-[#2D160E]/12 text-xs font-semibold text-[#2D160E] hover:border-[#800020] hover:text-[#800020] flex items-center justify-center gap-1.5 transition-colors"
            >
              <Copy size={12} />
              <span>Salin Link</span>
            </button>
          </div>
        </aside>
      </div>

      {/* ====================================================================
          MOBILE FIXED CENTER-NOTCH BOTTOM BAR (Center = Beranda)
      ==================================================================== */}
      <nav
        aria-label="Navigasi utama"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pointer-events-none"
        style={{ transform: 'translateZ(0)' }}
      >
        <div className="relative mx-auto w-full max-w-[390px] h-[68px] pointer-events-auto select-none">
          {/* Fixed Center Floating Beranda Button */}
          <button
            type="button"
            onClick={() => navigateTab('home')}
            aria-label="Beranda"
            aria-current={activeNav === 'home' ? 'page' : undefined}
            className={`absolute left-1/2 -translate-x-1/2 -top-[20px] z-20 w-[54px] h-[54px] rounded-full flex items-center justify-center transition-all duration-200 active:scale-95 touch-manipulation ${
              activeNav === 'home'
                ? 'bg-[#800020] text-[#FAF7F2] shadow-[0_8px_20px_rgba(128,0,32,0.38)] ring-[3px] ring-[#FAF7F2]'
                : 'bg-[#2D160E] text-[#FAF7F2] shadow-[0_6px_16px_rgba(45,22,14,0.26)] hover:bg-[#800020]'
            }`}
          >
            <Home size={22} strokeWidth={2.2} />
          </button>

          {/* Static Center-Notch Pill SVG (Zero movement, zero clipping, soft drop shadow) */}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{ filter: 'drop-shadow(0 8px 20px rgba(45, 22, 14, 0.13))' }}
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 390 68"
              preserveAspectRatio="none"
              className="w-full h-full block"
            >
              <path
                d="M 24 1 L 146 1 C 164 1, 162 39, 195 39 C 228 39, 226 1, 244 1 L 366 1 A 23 23 0 0 1 389 24 L 389 44 A 23 23 0 0 1 366 67 L 24 67 A 23 23 0 0 1 1 44 L 1 24 A 23 23 0 0 1 24 1 Z"
                fill="#FFFFFF"
                stroke="rgba(45, 22, 14, 0.08)"
                strokeWidth="1.25"
              />
            </svg>
          </div>

          {/* 5-Column Layout: [Songfess] [Kirim] [Center Beranda Indicator] [Lacak] [Aturan] */}
          <div className="relative z-10 h-full grid grid-cols-5 px-2">
            {mobileLeftTabs.map((tab) => {
              const isActive = activeNav === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => navigateTab(tab.id)}
                  className="relative h-full flex flex-col items-center justify-center gap-1 focus:outline-none touch-manipulation"
                  aria-label={tab.label}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span
                    className={`transition-colors duration-200 ${
                      isActive ? 'text-[#800020]' : 'text-[#9C887D]'
                    }`}
                  >
                    {tab.icon}
                  </span>
                  <span
                    className={`text-[10.5px] leading-none transition-colors duration-200 ${
                      isActive ? 'text-[#800020] font-bold' : 'text-[#9C887D] font-medium'
                    }`}
                  >
                    {tab.label}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`absolute bottom-1.5 h-[3px] rounded-full bg-[#800020] transition-all duration-200 ${
                      isActive ? 'w-5 opacity-100' : 'w-0 opacity-0'
                    }`}
                  />
                </button>
              );
            })}

            {/* Center Slot Label + Active Indicator under Fixed Beranda Button */}
            <button
              type="button"
              onClick={() => navigateTab('home')}
              className="relative h-full flex flex-col items-center justify-end pb-2.5 focus:outline-none touch-manipulation"
              aria-label="Beranda"
              aria-current={activeNav === 'home' ? 'page' : undefined}
            >
              <span
                className={`text-[10px] leading-none transition-colors duration-200 ${
                  activeNav === 'home' ? 'text-[#800020] font-bold' : 'text-[#9C887D] font-medium'
                }`}
              >
                Beranda
              </span>
              <span
                aria-hidden="true"
                className={`absolute bottom-1 h-[3px] rounded-full bg-[#800020] transition-all duration-200 ${
                  activeNav === 'home' ? 'w-5 opacity-100' : 'w-0 opacity-0'
                }`}
              />
            </button>

            {mobileRightTabs.map((tab) => {
              const isActive = activeNav === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => navigateTab(tab.id)}
                  className="relative h-full flex flex-col items-center justify-center gap-1 focus:outline-none touch-manipulation"
                  aria-label={tab.label}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span
                    className={`transition-colors duration-200 ${
                      isActive ? 'text-[#800020]' : 'text-[#9C887D]'
                    }`}
                  >
                    {tab.icon}
                  </span>
                  <span
                    className={`text-[10.5px] leading-none transition-colors duration-200 ${
                      isActive ? 'text-[#800020] font-bold' : 'text-[#9C887D] font-medium'
                    }`}
                  >
                    {tab.label}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`absolute bottom-1.5 h-[3px] rounded-full bg-[#800020] transition-all duration-200 ${
                      isActive ? 'w-5 opacity-100' : 'w-0 opacity-0'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* RULES MODAL */}
      {showRulesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs">
          <div
            data-lenis-prevent
            className="bg-white rounded-2xl border border-[#2D160E]/15 p-5 max-w-md w-full max-h-[88vh] overflow-y-auto space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#2D160E]/10">
              <h3 className="text-sm font-bold text-[#2D160E]">Aturan &amp; Privasi Se.Cretfess</h3>
              <button
                type="button"
                onClick={() => setShowRulesModal(false)}
                className="p-1 rounded-lg text-[#6B5347] hover:bg-[#FAF7F2]"
              >
                <X size={16} />
              </button>
            </div>
            <div className="space-y-2.5 text-xs text-[#2D160E]">
              <div className="p-3 rounded-xl bg-[#FAF7F2] space-y-1">
                <p className="font-bold flex items-center gap-1.5 text-[#800020]">
                  <Ban size={13} /> 1. Dilarang SARA &amp; Ujaran Kebencian
                </p>
                <p className="text-[#6B5347]">Tidak boleh mengandung hinaan ras, agama, atau diskriminasi.</p>
              </div>
              <div className="p-3 rounded-xl bg-[#FAF7F2] space-y-1">
                <p className="font-bold flex items-center gap-1.5 text-amber-700">
                  <AlertCircle size={13} /> 2. Tanpa Perundungan &amp; Sebar Data Pribadi
                </p>
                <p className="text-[#6B5347]">Dilarang menyebar nomor HP, alamat, atau fitnah pribadi.</p>
              </div>
              <div className="p-3 rounded-xl bg-[#FAF7F2] space-y-1">
                <p className="font-bold flex items-center gap-1.5 text-emerald-700">
                  <Lock size={13} /> 3. Privasi 100% Anonim
                </p>
                <p className="text-[#6B5347]">Semua kiriman dicek pengurus HIMASE terlebih dahulu sebelum tayang.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setRulesAccepted(true);
                setShowRulesModal(false);
              }}
              className="w-full py-2.5 rounded-full bg-[#800020] hover:bg-[#6A001A] text-white text-xs font-bold"
            >
              Saya Paham &amp; Setuju
            </button>
          </div>
        </div>
      )}

      {/* SUCCESS MODAL */}
      {successModalData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-[#2D160E]/15 p-6 max-w-sm w-full text-center space-y-4 shadow-xl">
            <div className="w-11 h-11 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
              <CheckCircle size={24} />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[#2D160E]">Pesan Terkirim</h3>
              <p className="text-xs text-[#6B5347]">
                Masuk antrean pengecekan pengurus. Kode tiket otomatis tersimpan di perangkat ini selama 7 hari di menu Lacak:
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#2D160E]/12 flex items-center justify-between gap-2">
              <span className="font-mono font-bold text-sm text-[#800020]">
                #{successModalData.code}
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(successModalData.code).catch(() => {});
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1800);
                }}
                className="px-2.5 py-1 rounded-lg bg-white border border-[#2D160E]/15 text-xs font-semibold inline-flex items-center gap-1"
              >
                {copiedCode ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                <span>{copiedCode ? 'Disalin' : 'Salin'}</span>
              </button>
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  const code = successModalData.code;
                  handleCloseSuccessModal();
                  setSelectedTrackCode(code);
                  setActiveNav('track');
                }}
                className="w-full py-2.5 rounded-full bg-[#800020] hover:bg-[#6A001A] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <span>Lacak Status</span>
                <ArrowRight size={13} />
              </button>
              <button
                type="button"
                onClick={handleCloseSuccessModal}
                className="w-full py-2 rounded-full text-xs font-semibold text-[#6B5347] hover:bg-[#FAF7F2]"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
