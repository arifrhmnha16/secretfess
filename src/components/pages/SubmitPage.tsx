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
  const [includeMenfessToFrom, setIncludeMenfessToFrom] = useState(false);
  const [message, setMessage] = useState('');
  const theme: CardTheme = 'maroon_cream';

  // Official Music Catalog Search States (iTunes / Apple Music — matches IG Music catalog)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MusicTrackResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);

  const [selectedTrack, setSelectedTrack] = useState<MusicTrackResult | null>(null);
  const [songTimeInput, setSongTimeInput] = useState('');

  const [sessionStatus, setSessionStatus] = useState<LiveSessionStatus | null>(null);
  const liveSession = propSessionStatus || sessionStatus;
  const isSongfessOpen = liveSession ? (liveSession.isOpen && liveSession.quotaRemaining > 0) : true;
  const isMenfessOpen = liveSession ? (liveSession.isMenfessOpen !== false) : true;
  const allowPublicMenfessToFrom = liveSession ? (liveSession.showMenfessToFrom !== false) : true;
  const useMenfessToFrom = submissionType === 'menfess' && allowPublicMenfessToFrom && includeMenfessToFrom;
  const showSongfessToFrom = submissionType === 'songfess';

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
    if (cooldownRemaining > 0) {
      return `Mohon tunggu ${cooldownRemaining} menit lagi sebelum mengirim pesan berikutnya.`;
    }
    if (!rulesAccepted) {
      return 'Kamu wajib membaca dan menyetujui peraturan HIMASEFESS terlebih dahulu.';
    }
    if (showSongfessToFrom) {
      if (!recipient.trim()) {
        return 'Harap isi nama atau inisial penerima (Untuk Siapa).';
      }
      if (!isAnonymous && !senderAlias.trim()) {
        return 'Harap isi nama pengirim atau centang "Kirim sebagai Anonim".';
      }
    } else if (useMenfessToFrom && !recipient.trim()) {
      return 'Harap isi kolom "Untuk Siapa" atau tutup opsi Untuk & Dari jika tidak perlu.';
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
    setSongTimeInput('');
    setSearchResults([]);
    setSearchQuery('');
    setManualSongTitle('');
    setManualSongArtist('');
    setManualSongRange('01:00 – 01:15');
    setRecipient('');
    setSenderAlias('');
    setIncludeMenfessToFrom(false);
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
              formattedTimeRange: manualSongRange.trim() || 'Bebas (Bagian Reff)'
            }
          : selectedTrack
            ? {
                title: selectedTrack.title,
                artist: selectedTrack.artist,
                albumArtUrl: selectedTrack.artworkUrl,
                thumbnailUrl: selectedTrack.artworkUrl,
                duration: 15,
                formattedTimeRange: songTimeInput.trim() || 'Bebas (Bagian Reff)'
              }
            : undefined
        : undefined;

      const finalMessage = submissionType === 'songfess' && songData
        ? `Mempersembahkan lagu "${songData.title}" (${songData.artist}) [${songData.formattedTimeRange || '15s'}]`
        : message.trim();

      const isUsingToFrom = showSongfessToFrom || useMenfessToFrom;
      const effectiveRecipient = isUsingToFrom ? recipient.trim() : '-';
      const effectiveAnonymous = showSongfessToFrom
        ? isAnonymous
        : useMenfessToFrom
          ? !senderAlias.trim()
          : true;
      const effectiveSender = effectiveAnonymous ? 'Anonim' : (senderAlias.trim() || 'Anonim');
      const hideToFrom = !isUsingToFrom;

      // Auto-render HD Card(s) directly to Cloudinary (supports multi-slide Carousel for long Menfess)
      let cardImageUrl: string | undefined = undefined;
      let cardImageUrls: string[] | undefined = undefined;
      try {
        const tempSubmission = {
          id: 'temp',
          trackingCode,
          type: submissionType,
          recipient: effectiveRecipient,
          senderAlias: effectiveSender,
          isAnonymous: effectiveAnonymous,
          hideToFrom,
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
          // Deterministic HD Canvas export (ensures official logo is always loaded & crisp on all devices)
          const canvasDataUrl = await cloudinaryService.exportStoryCanvas(tempSubmission);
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
              <p>Tersisa ~{cooldownRemaining} menit lagi sebelum kamu bisa mengirim pesan berikutnya.</p>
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
            
            {showSongfessToFrom && (
              <>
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
              </>
            )}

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
                                setSongTimeInput('');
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
                  /* 2. Selected Track + Simple IG Music Timestamp Input */
                  <div className="space-y-3.5">
                    <div className="flex items-center gap-3 p-3.5 rounded-2xl bg-white border border-[#2D160E] shadow-[2px_2px_0_#2D160E]">
                      <img
                        src={selectedTrack.artworkUrl}
                        alt={selectedTrack.title}
                        className="w-14 h-14 rounded-xl object-cover border border-[#2D160E]/30 shrink-0 shadow-sm"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#800020] flex items-center gap-1">
                          <Music size={10} />
                          Lagu Terpilih
                        </span>
                        <h4 className="text-sm font-black text-[#2D160E] truncate">
                          {selectedTrack.title}
                        </h4>
                        <p className="text-xs font-semibold text-[#6B5347] truncate">
                          {selectedTrack.artist}
                        </p>
                      </div>
                    </div>

                    <div className="p-4 rounded-2xl bg-white border border-[#2D160E] shadow-[2px_2px_0_#2D160E] space-y-3">
                      <div className="space-y-1">
                        <label className="input-label text-xs mb-0">
                          Detik / Bagian Lagu di IG Music
                        </label>
                        <p className="text-[11px] font-medium text-[#6B5347] leading-relaxed">
                          Cek lagunya dulu di <strong>Instagram Music</strong> biar pas, lalu tulis detik yang kamu mau di bawah.
                        </p>
                      </div>

                      <input
                        type="text"
                        value={songTimeInput}
                        onChange={(e) => setSongTimeInput(e.target.value)}
                        placeholder="Contoh: 01:15 – 01:30 atau Reff 1 (kosongkan = Bebas)"
                        className="editorial-input text-xs sm:text-sm"
                        maxLength={40}
                      />

                      <div className="flex flex-wrap gap-1.5">
                        {[
                          'Bebas (Bagian Reff)',
                          'Reff 1',
                          'Reff 2',
                          '00:30 – 00:45',
                          '01:00 – 01:15',
                          '01:30 – 01:45',
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setSongTimeInput(preset)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                              songTimeInput === preset
                                ? 'bg-[#800020] text-white border-[#2D160E] shadow-[1.5px_1.5px_0_#2D160E]'
                                : 'bg-[#FAF8F5] text-[#2D160E] border-[#2D160E]/25 hover:border-[#2D160E]'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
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
            <div className="space-y-3">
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

              {/* Progressive Disclosure: Optional To & From Toggle (default collapsed so form stays 1-box simple) */}
              {allowPublicMenfessToFrom && (
                !includeMenfessToFrom ? (
                  <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                    <button
                      type="button"
                      onClick={() => setIncludeMenfessToFrom(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border border-dashed border-[#2D160E]/45 bg-[#FAF8F5] text-[#2D160E] hover:border-[#800020] hover:text-[#800020] transition-colors"
                    >
                      <span>+ Tambah &quot;Untuk &amp; Dari&quot;</span>
                      <span className="text-[10px] font-medium opacity-65">(Opsional)</span>
                    </button>
                    <span className="text-[11px] text-[#6B5347]">
                      Kosongkan saja kalau mau kirim pesan anonim langsung.
                    </span>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-[#FAF8F5] border border-[#2D160E]/30 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#2D160E]">
                        Untuk &amp; Dari <span className="font-normal text-[#6B5347]">(Opsional)</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setIncludeMenfessToFrom(false);
                          setRecipient('');
                          setSenderAlias('');
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#800020] hover:underline"
                      >
                        <X size={12} />
                        <span>Sembunyikan</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="input-label text-xs">
                          Untuk Siapa? <span className="text-[#800020]">*</span>
                        </label>
                        <input
                          type="text"
                          value={recipient}
                          onChange={(e) => setRecipient(e.target.value)}
                          placeholder="Contoh: @clarissa atau Anak Lab SE"
                          className="editorial-input text-xs sm:text-sm bg-white"
                          maxLength={60}
                          required
                        />
                      </div>

                      <div>
                        <label className="input-label text-xs">
                          Dari Siapa? <span className="text-[10px] font-normal text-[#6B5347]">(kosong = Anonim)</span>
                        </label>
                        <input
                          type="text"
                          value={senderAlias}
                          onChange={(e) => setSenderAlias(e.target.value)}
                          placeholder="Anonim"
                          className="editorial-input text-xs sm:text-sm bg-white"
                          maxLength={50}
                        />
                      </div>
                    </div>
                  </div>
                )
              )}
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
                <span>Buka Aturan &amp; Ketentuan</span>
              </button>
            </div>

            <p className="text-xs text-[#6B5347] leading-relaxed font-medium">
              Untuk menjaga kenyamanan bersama, dilarang keras mengirimkan ujaran kebencian, SARA, bullying, 
              dan penyebaran data pribadi orang lain. Kiriman yang melanggar akan langsung ditolak pengurus.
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
                cooldownRemaining > 0 ||
                !rulesAccepted ||
                (submissionType === 'songfess' && !isSongfessOpen) ||
                (submissionType === 'menfess' && !isMenfessOpen)
              }
              className={`w-full btn text-sm sm:text-base py-3 flex items-center justify-center gap-2 transition-all ${
                cooldownRemaining === 0 &&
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
                * Centang kotak persetujuan aturan di atas untuk mengaktifkan tombol kirim.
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
                  3. Perlindungan Privasi &amp; Data Pribadi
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

    </div>
  );
};
