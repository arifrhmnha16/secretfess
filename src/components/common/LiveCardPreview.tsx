import React, { useRef, useState, useEffect } from 'react';
import { Download, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import { toPng } from 'html-to-image';
import type { CardTheme, SongData, SubmissionCategory } from '../../types';
import { 
  PencilDoodle, 
  SparkleCluster, 
  TapeStrip 
} from './Doodles';
import { cloudinaryService } from '../../services/cloudinary';
import { splitMessageIntoSlides } from '../../utils/slides';

interface LiveCardPreviewProps {
  type: 'menfess' | 'songfess';
  recipient: string;
  senderAlias: string;
  isAnonymous: boolean;
  hideToFrom?: boolean;
  category: SubmissionCategory;
  message: string;
  theme: CardTheme;
  songData?: SongData;
  trackingCode?: string;
  onThemeChange?: (theme: CardTheme) => void;
  showThemePicker?: boolean;
}

export const LiveCardPreview: React.FC<LiveCardPreviewProps> = ({
  type,
  recipient,
  senderAlias,
  isAnonymous,
  hideToFrom = false,
  category,
  message,
  theme,
  songData,
  trackingCode = 'SF-PREVIEW',
  onThemeChange,
  showThemePicker = true
}) => {
  const isNoToFrom =
    type === 'menfess' &&
    (hideToFrom || !recipient.trim() || recipient.trim() === '-');
  const cardRef = useRef<HTMLDivElement>(null);

  const getThemeStyles = () => {
    switch (theme) {
      case 'matcha':
        return {
          canvasBg: '#F1F4EF',
          cardBg: '#FAFAF7',
          ink: '#1B2B21',
          muted: '#5A6E61',
          accent: '#2F5D40',
          accentBg: '#D8F3DC',
          accentText: '#1B2B21',
          rule: 'rgba(27, 43, 33, 0.14)'
        };
      case 'caramel':
        return {
          canvasBg: '#F6F1E6',
          cardBg: '#FDFBF7',
          ink: '#231A14',
          muted: '#7A6352',
          accent: '#9A6324',
          accentBg: '#FEEAA1',
          accentText: '#231A14',
          rule: 'rgba(35, 26, 20, 0.14)'
        };
      case 'lavender':
        return {
          canvasBg: '#F3F1F7',
          cardBg: '#FAF8FC',
          ink: '#1F1926',
          muted: '#695C78',
          accent: '#5B3E82',
          accentBg: '#EADCF8',
          accentText: '#1F1926',
          rule: 'rgba(31, 25, 38, 0.14)'
        };
      case 'maroon_cream':
      case 'pink_cream':
      default:
        return {
          canvasBg: '#F6F2EB',
          cardBg: '#FFFFFF',
          ink: '#1C1513',
          muted: '#74635C',
          accent: '#7A0D25',
          accentBg: '#800020',
          accentText: '#FFFFFF',
          rule: 'rgba(28, 21, 19, 0.14)'
        };
    }
  };

  const currentTheme = getThemeStyles();

  const [isExporting, setIsExporting] = useState(false);
  const [activeSlide, setActiveSlide] = useState(0);

  const slides = type === 'menfess' ? splitMessageIntoSlides(message) : [message];
  const totalSlides = slides.length;
  const safeSlideIndex = Math.min(activeSlide, Math.max(0, totalSlides - 1));
  const currentSlideText = slides[safeSlideIndex] || '';
  const isFirstSlide = safeSlideIndex === 0;
  const isLastSlide = safeSlideIndex === totalSlides - 1;

  useEffect(() => {
    if (activeSlide >= totalSlides) {
      setActiveSlide(0);
    }
  }, [activeSlide, totalSlides]);

  const handleDownloadCard = async () => {
    if (!cardRef.current) return;
    setIsExporting(true);

    try {
      // 1. Snapshot the exact styled DOM node with 3x pixelRatio for ultra-sharp HD
      const dataUrl = await toPng(cardRef.current, {
        pixelRatio: 3,
        quality: 1,
        cacheBust: true,
        imagePlaceholder: 'data:image/svg+xml;charset=utf-8,%3Csvg xmlns="http://www.w3.org/2000/svg" width="60" height="60"%3E%3Ccircle cx="30" cy="30" r="30" fill="%23800020"/%3E%3C/svg%3E',
        style: {
          transform: 'none'
        }
      });

      const link = document.createElement('a');
      link.download = `secretfess_${trackingCode}_${type}.png`;
      link.href = dataUrl;
      link.click();

      // Silently sync the sharp LiveCardPreview PNG to Cloudinary so Telegram always gets this exact visual
      if (trackingCode && !trackingCode.includes('PREVIEW') && cloudinaryService.isConfigured()) {
        cloudinaryService.uploadCardImage(dataUrl, trackingCode).catch(() => {});
      }
    } catch (err) {
      console.warn('DOM snapshot failed, falling back to canvas:', err);
      // Fallback to canvas renderer if needed
      const mockSubmission = {
        id: 'preview',
        trackingCode,
        type,
        recipient: isNoToFrom ? '-' : (recipient || 'Seseorang'),
        senderAlias: isNoToFrom ? 'Anonim' : (senderAlias || 'Anonim'),
        isAnonymous: isNoToFrom ? true : isAnonymous,
        hideToFrom: isNoToFrom,
        category,
        message: message || 'Pesan belum diisi...',
        theme,
        songData,
        status: 'DESIGNED' as const,
        createdAt: new Date().toISOString()
      };

      const dataUrl = await cloudinaryService.exportStoryCanvas(mockSubmission);
      if (dataUrl) {
        const link = document.createElement('a');
        link.download = `secretfess_${trackingCode}_${type}.png`;
        link.href = dataUrl;
        link.click();
      }
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="w-full flex flex-col items-center">
      {/* Theme Picker Pills */}
      {showThemePicker && onThemeChange && (
        <div className="mb-3 flex items-center gap-1.5 flex-wrap justify-center">
          <span className="text-[11px] font-bold text-[#6B5347] uppercase tracking-wider mr-1">
            Warna:
          </span>
          <button
            type="button"
            onClick={() => onThemeChange('maroon_cream')}
            className={`px-2.5 py-0.5 text-xs font-bold rounded-full border border-[#2D160E] transition-all ${
              theme === 'maroon_cream' || theme === 'pink_cream' ? 'bg-[#800020] text-white shadow-[1.5px_1.5px_0_#2D160E]' : 'bg-white opacity-70'
            }`}
          >
            Maroon Cream
          </button>
          <button
            type="button"
            onClick={() => onThemeChange('matcha')}
            className={`px-2.5 py-0.5 text-xs font-bold rounded-full border border-[#2D160E] transition-all ${
              theme === 'matcha' ? 'bg-[#D8F3DC] shadow-[1.5px_1.5px_0_#2D160E]' : 'bg-white opacity-70'
            }`}
          >
            Matcha
          </button>
          <button
            type="button"
            onClick={() => onThemeChange('caramel')}
            className={`px-2.5 py-0.5 text-xs font-bold rounded-full border border-[#2D160E] transition-all ${
              theme === 'caramel' ? 'bg-[#FEEAA1] shadow-[1.5px_1.5px_0_#2D160E]' : 'bg-white opacity-70'
            }`}
          >
            Caramel
          </button>
          <button
            type="button"
            onClick={() => onThemeChange('lavender')}
            className={`px-2.5 py-0.5 text-xs font-bold rounded-full border border-[#2D160E] transition-all ${
              theme === 'lavender' ? 'bg-[#EADCF8] shadow-[1.5px_1.5px_0_#2D160E]' : 'bg-white opacity-70'
            }`}
          >
            Lavender
          </button>
        </div>
      )}

      {/* Outer Card Export Canvas: Refined Tech-Editorial Window 3:4 Feed (Menfess) or 9:16 Story (Songfess) */}
      {type === 'menfess' ? (
        <div
          ref={cardRef}
          className="relative w-[340px] sm:w-[372px] aspect-[3/4] flex flex-col justify-center p-5 sm:p-6 overflow-hidden rounded-2xl transition-colors duration-200"
          style={{
            backgroundColor: currentTheme.canvasBg,
            color: currentTheme.ink,
            backgroundImage:
              'linear-gradient(to right, rgba(28, 21, 19, 0.055) 1px, transparent 1px), linear-gradient(to bottom, rgba(28, 21, 19, 0.055) 1px, transparent 1px)',
            backgroundSize: '20px 20px'
          }}
        >
          {/* Subtle Technical Corner Registration Crosshairs (+) */}
          <span className="absolute top-2 left-2.5 text-[10px] font-mono leading-none select-none opacity-35" aria-hidden="true">+</span>
          <span className="absolute top-2 right-2.5 text-[10px] font-mono leading-none select-none opacity-35" aria-hidden="true">+</span>
          <span className="absolute bottom-2 left-2.5 text-[10px] font-mono leading-none select-none opacity-35" aria-hidden="true">+</span>
          <span className="absolute bottom-2 right-2.5 text-[10px] font-mono leading-none select-none opacity-35" aria-hidden="true">+</span>

          {/* Crisp Tech-Editorial Frame */}
          <div
            className="relative w-full h-full rounded-[10px] border-[1.5px] border-[#2D160E] flex flex-col overflow-hidden"
            style={{
              backgroundColor: currentTheme.cardBg,
              boxShadow: '4px 4px 0 rgba(45, 22, 14, 0.14)'
            }}
          >
            {/* Minimal Monochrome Window Header */}
            <div
              className="px-4 py-2.5 border-b border-[#2D160E]/15 flex items-center justify-between gap-2 shrink-0"
              style={{ backgroundColor: currentTheme.canvasBg }}
            >
              <img
                src="/logo/logo-full-dark.png"
                alt="Se.Cretfess"
                crossOrigin="anonymous"
                loading="eager"
                decoding="sync"
                className="h-4 w-auto object-contain opacity-95 shrink-0"
              />

              <div className="flex items-center gap-3 shrink-0">
                {totalSlides > 1 && (
                  <span
                    className="text-[10px] font-mono font-bold tracking-wider"
                    style={{ color: currentTheme.accent }}
                  >
                    {String(safeSlideIndex + 1).padStart(2, '0')} / {String(totalSlides).padStart(2, '0')}
                  </span>
                )}

                {/* Minimal Monochrome OS Window Glyphs */}
                <div className="flex items-center gap-1.5 opacity-45" aria-hidden="true">
                  <span className="w-2.5 h-[1.5px] bg-[#2D160E] block" />
                  <span className="w-2.5 h-2.5 border-[1.5px] border-[#2D160E] rounded-[2px] block" />
                  <span className="text-[11px] font-mono leading-none font-bold text-[#2D160E]">×</span>
                </div>
              </div>
            </div>

            {/* Clean, Airy & Playful Message Body */}
            <div className="relative flex-1 px-7 sm:px-8 py-6 flex flex-col items-center justify-center text-center overflow-hidden">
              {/* Subtle Cute Corner Sparkles (top-right & bottom-left) */}
              <svg
                className="absolute top-4 right-5 w-6 h-6 pointer-events-none opacity-65"
                viewBox="0 0 32 32"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M14 2 C14 10, 14 10, 22 10 C14 10, 14 10, 14 18 C14 10, 14 10, 6 10 C14 10, 14 10, 14 2 Z"
                  fill={currentTheme.accent}
                />
                <circle cx="25" cy="19" r="2.2" fill={currentTheme.accent} opacity="0.45" />
              </svg>
              <svg
                className="absolute bottom-4 left-5 w-5 h-5 pointer-events-none opacity-40"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M12 3 C12 9.5, 12 9.5, 18.5 9.5 C12 9.5, 12 9.5, 12 16 C12 9.5, 12 9.5, 5.5 9.5 C12 9.5, 12 9.5, 12 3 Z"
                  stroke={currentTheme.accent}
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              </svg>

              <div className="relative z-10 w-full max-w-[268px] flex flex-col items-center space-y-3.5">
                {!isNoToFrom ? (
                  <span
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[10.5px] font-bold tracking-tight max-w-full border border-[#2D160E]/15"
                    style={{
                      backgroundColor: currentTheme.canvasBg,
                      color: currentTheme.accent
                    }}
                  >
                    <span className="opacity-75 shrink-0">
                      {!isFirstSlide ? 'Lanjutan untuk' : 'Untuk:'}
                    </span>
                    <span className="truncate">{recipient.trim() ? recipient : '@kamu'}</span>
                  </span>
                ) : (
                  <span
                    className="text-3xl leading-none font-serif font-bold select-none -mb-2"
                    style={{ color: currentTheme.accent, opacity: 0.78 }}
                    aria-hidden="true"
                  >
                    “
                  </span>
                )}

                <p
                  className={`font-semibold tracking-[-0.015em] leading-[1.64] break-words whitespace-pre-line ${
                    isNoToFrom
                      ? currentSlideText.length > 180
                        ? 'text-[13.5px] sm:text-[14.5px]'
                        : currentSlideText.length > 90
                          ? 'text-[15.5px] sm:text-[17px]'
                          : 'text-[18.5px] sm:text-[20.5px]'
                      : currentSlideText.length > 180
                        ? 'text-[13px] sm:text-[14px]'
                        : currentSlideText.length > 90
                          ? 'text-[15px] sm:text-[16.5px]'
                          : 'text-[17.5px] sm:text-[19px]'
                  }`}
                >
                  {currentSlideText ? (
                    currentSlideText
                  ) : (
                    <span style={{ color: currentTheme.muted }} className="italic font-normal text-sm">
                      Ketik pesanmu di form...
                    </span>
                  )}
                </p>
              </div>
            </div>

            {/* Clean Hairline Footer Bar */}
            <div
              className="px-4 py-2.5 border-t border-[#2D160E]/12 flex items-center justify-between text-[10.5px] shrink-0"
              style={{ backgroundColor: currentTheme.canvasBg }}
            >
              {!isLastSlide ? (
                <span className="font-mono font-bold tracking-tight" style={{ color: currentTheme.accent }}>
                  Geser →
                </span>
              ) : isNoToFrom ? (
                <span className="font-mono font-medium tracking-wide" style={{ color: currentTheme.muted }}>
                  secretfess.my.id
                </span>
              ) : (
                <span className="truncate max-w-[175px]" style={{ color: currentTheme.muted }}>
                  Dari:{' '}
                  <strong className="font-semibold" style={{ color: currentTheme.ink }}>
                    {isAnonymous ? 'Anonim' : (senderAlias.trim() ? senderAlias : 'Anonim')}
                  </strong>
                </span>
              )}

              <span className="inline-flex items-center gap-1.5 font-mono font-semibold tracking-wide shrink-0" style={{ color: currentTheme.ink }}>
                <span
                  className="w-1.5 h-1.5 rounded-full inline-block"
                  style={{ backgroundColor: currentTheme.accent }}
                  aria-hidden="true"
                />
                @se.cretfess
              </span>
            </div>
          </div>
        </div>
      ) : (
      <div 
        ref={cardRef}
        className="relative flex flex-col items-center justify-center bg-[#FAF7F2] rounded-3xl transition-all pt-16 sm:pt-20 pb-8 px-4 sm:px-5"
      >
        <div className="relative w-[300px] sm:w-[320px] aspect-[9/16]">
          {/* Card Solid Shadow */}
          <div 
            className="absolute inset-0 rounded-[24px] bg-[#2D160E] translate-x-[5px] translate-y-[5px] pointer-events-none"
            aria-hidden="true"
          />

          {/* Main Card (Songfess 9:16) */}
          <div 
            className="relative z-10 w-full h-full rounded-[24px] border-[2px] border-[#2D160E] p-5 sm:p-6 flex flex-col justify-between transition-all duration-200"
            style={{
              backgroundColor: currentTheme.cardBg,
              boxShadow: 'none'
            }}
          >
            <div className="absolute left-1/2 -translate-x-1/2 z-20 -top-2.5">
              <TapeStrip width={74} height={16} rotate={1} />
            </div>

            <div className="absolute top-3.5 right-3.5 pointer-events-none opacity-50">
              <SparkleCluster size={24} color="#2D160E" />
            </div>

            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between pb-2.5 border-b border-dashed border-[#2D160E]/20">
                <img
                  src="/logo/logo-full-dark.png"
                  alt="Se.Cretfess"
                  crossOrigin="anonymous"
                  loading="eager"
                  decoding="sync"
                  className="h-7 w-auto object-contain"
                />

                <div className="relative inline-flex items-center">
                  <div 
                    className="absolute inset-0 rounded-full bg-[#2D160E] translate-x-[1.5px] translate-y-[1.5px] pointer-events-none"
                    aria-hidden="true"
                  />
                  <span className="relative z-10 text-[10px] font-mono font-bold bg-[#FAF8F5] border border-[#2D160E] px-2.5 py-0.5 rounded-full text-[#2D160E]">
                    #{trackingCode}
                  </span>
                </div>
              </div>

              <div className="relative inline-flex items-center max-w-full">
                <div 
                  className="absolute inset-0 rounded-full bg-[#2D160E] translate-x-[2px] translate-y-[2px] pointer-events-none"
                  aria-hidden="true"
                />
                <div 
                  className="pill-badge text-xs relative z-10 !shadow-none max-w-full"
                  style={{ 
                    backgroundColor: currentTheme.accentBg, 
                    color: currentTheme.accentText,
                    boxShadow: 'none'
                  }}
                >
                  <span className="font-semibold opacity-80 shrink-0">Didedikasikan untuk:</span>
                  <span className="font-extrabold truncate max-w-[190px]">
                    {recipient.trim() ? recipient : '@kamu'}
                  </span>
                </div>
              </div>
            </div>

            {(
              /* Outer Frame Box that holds the 1:1 music box (+ optional short note underneath) */
              <div className="space-y-3 my-auto">
                <div className="relative w-full max-w-[270px] mx-auto">
                  <div 
                    className="absolute inset-0 rounded-2xl bg-[#2D160E] translate-x-[2.5px] translate-y-[2.5px] pointer-events-none"
                    aria-hidden="true"
                  />
                  <div className={`relative z-10 w-full ${songData?.note?.trim() ? 'min-h-[190px] pb-9' : 'min-h-[220px] sm:min-h-[240px] pb-12 sm:pb-14'} pt-4 sm:pt-5 px-4 rounded-2xl border-[1.75px] border-[#2D160E] bg-[#FAF8F5] flex flex-col items-center justify-start`}>
                    {/* Compact 1:1 Square Box inside */}
                    <div className="relative w-[112px] sm:w-[120px] aspect-square">
                      <div 
                        className="absolute inset-0 rounded-xl bg-[#2D160E] translate-x-[1.5px] translate-y-[1.5px] pointer-events-none"
                        aria-hidden="true"
                      />
                      <div className="relative z-10 w-full h-full rounded-xl border-[1.5px] border-[#2D160E] bg-white p-2 flex flex-col items-center justify-center text-center space-y-1 transition-all">
                        <div className="space-y-0.5 px-0.5">
                          <h4 className="text-[10px] font-black text-[#2D160E] leading-tight line-clamp-2">
                            {songData?.title?.trim() ? songData.title : 'Judul Lagu Pilihan'}
                          </h4>
                          <p className="text-[9px] font-bold text-[#6B5347] truncate max-w-[98px]">
                            {songData?.artist?.trim() ? songData.artist : 'Nama Artis / Band'}
                          </p>
                        </div>
                        <div className="pt-0.5">
                          <span className="inline-block px-1.5 py-0.5 rounded bg-[#FAF8F5] border border-[#2D160E]/20 text-[8.5px] font-mono font-bold text-[#2D160E]">
                            ⏱️ <span className="text-[#800020]">{songData?.formattedTimeRange || (songData?.favoriteTimestamp ? songData.favoriteTimestamp : '00:00 - 00:15')}</span>{' '}
                            <span className="text-[#6B5347] font-medium">({songData?.duration ? `${songData.duration}s` : '15s'})</span>
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {songData?.note?.trim() && (
                  <div className="w-full max-w-[270px] mx-auto px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-dashed border-[#2D160E]/30 text-center">
                    <p className="text-[11px] font-semibold text-[#2D160E] leading-snug italic line-clamp-3">
                      &ldquo;{songData.note.trim()}&rdquo;
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Footer Section (Songfess) */}
            <div className="pt-2 border-t border-[#2D160E]/15 flex items-end justify-between">
              <div>
                <p className="text-[10px] font-bold text-[#6B5347] uppercase tracking-wider">
                  Dari:
                </p>
                <p className="font-hand text-sm sm:text-base font-bold text-[#2D160E]">
                  {isAnonymous 
                    ? 'Anonim' 
                    : (senderAlias.trim() ? senderAlias : 'Anonim')}
                </p>
              </div>

              <div className="text-right flex flex-col items-end">
                <span className="text-[10px] font-bold font-mono text-[#2D160E]">@se.cretfess</span>
              </div>
            </div>

            <div className="absolute -bottom-2 -left-2 pointer-events-none opacity-40 z-20">
              <PencilDoodle size={28} color="#2D160E" />
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Multi-Slide Switcher (shown automatically when Menfess > 1 slide) */}
      {type === 'menfess' && totalSlides > 1 && (
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSlide((prev) => Math.max(0, prev - 1))}
            disabled={safeSlideIndex === 0}
            className="btn btn-white btn-sm px-2 py-1 disabled:opacity-40"
            aria-label="Slide sebelumnya"
          >
            <ChevronLeft size={14} />
          </button>
          <span className="text-xs font-mono font-bold text-[#2D160E] px-2">
            Slide {safeSlideIndex + 1} / {totalSlides}
          </span>
          <button
            type="button"
            onClick={() => setActiveSlide((prev) => Math.min(totalSlides - 1, prev + 1))}
            disabled={safeSlideIndex === totalSlides - 1}
            className="btn btn-white btn-sm px-2 py-1 disabled:opacity-40"
            aria-label="Slide berikutnya"
          >
            <ChevronRight size={14} />
          </button>
        </div>
      )}

      {/* Download Action Button */}
      <div className="mt-3">
        <button
          type="button"
          onClick={handleDownloadCard}
          disabled={isExporting}
          className="btn btn-white btn-sm flex items-center gap-1.5 text-xs font-bold shadow-[2px_2px_0_#2D160E]"
        >
          {isExporting ? (
            <Loader2 size={13} className="animate-spin text-[#800020]" />
          ) : (
            <Download size={13} />
          )}
          <span>{isExporting ? 'Menyiapkan Gambar HD...' : 'Download Kartu HD (PNG)'}</span>
        </button>
      </div>
    </div>
  );
};
