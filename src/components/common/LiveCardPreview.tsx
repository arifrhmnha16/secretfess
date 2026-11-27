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
  category,
  message,
  theme,
  songData,
  trackingCode = 'SF-PREVIEW',
  onThemeChange,
  showThemePicker = true
}) => {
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
        recipient: recipient || 'Seseorang',
        senderAlias: senderAlias || 'Anonim',
        isAnonymous,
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

      {/* Outer Card Export Canvas: Swiss Editorial 3:4 Feed (Menfess) or 9:16 Story (Songfess) */}
      {type === 'menfess' ? (
        <div
          ref={cardRef}
          className="relative w-[340px] sm:w-[372px] aspect-[3/4] flex flex-col justify-between overflow-hidden rounded-2xl border border-[#1C1513]/15 transition-colors duration-200"
          style={{
            backgroundColor: currentTheme.canvasBg,
            color: currentTheme.ink
          }}
        >
          {/* Razor-thin top brand accent bar */}
          <div
            className="w-full h-1.5 shrink-0"
            style={{ backgroundColor: currentTheme.accent }}
          />

          <div className="flex-1 px-7 py-6 sm:px-8 sm:py-7 flex flex-col justify-between">
            {/* Top Masthead */}
            <div className="space-y-5">
              <div
                className="flex items-center justify-between pb-3.5"
                style={{ borderBottom: `1px solid ${currentTheme.rule}` }}
              >
                <div className="flex items-center gap-2">
                  <img
                    src="/logo/logo-icon-maroon.png"
                    alt="Se.Cretfess"
                    className="w-5 h-5 object-contain"
                  />
                  <span className="text-[11px] font-extrabold tracking-[0.16em] uppercase">
                    Se.Cretfess
                  </span>
                </div>

                <span
                  className="text-[10px] font-mono font-semibold tracking-wider"
                  style={{ color: currentTheme.muted }}
                >
                  #{trackingCode}
                </span>
              </div>

              {/* Recipient Block with clean vertical accent bar */}
              <div
                className="pl-3.5 py-0.5 space-y-0.5"
                style={{ borderLeft: `2.5px solid ${currentTheme.accent}` }}
              >
                <p
                  className="text-[9px] font-mono font-bold tracking-[0.22em] uppercase"
                  style={{ color: currentTheme.muted }}
                >
                  {!isFirstSlide ? `Lanjutan • Slide ${safeSlideIndex + 1}/${totalSlides}` : 'To'}
                </p>
                <p className="text-sm font-extrabold tracking-tight truncate">
                  {recipient.trim() ? recipient : '@kamu'}
                </p>
              </div>
            </div>

            {/* Hero Message Body */}
            <div className="my-auto py-5">
              <p
                className={`font-bold tracking-[-0.015em] leading-[1.58] break-words whitespace-pre-line ${
                  currentSlideText.length > 180
                    ? 'text-[13.5px] sm:text-[14.5px]'
                    : currentSlideText.length > 90
                      ? 'text-[15.5px] sm:text-[16.5px]'
                      : 'text-[18px] sm:text-[20px]'
                }`}
              >
                {currentSlideText ? (
                  currentSlideText
                ) : (
                  <span style={{ color: currentTheme.muted }} className="italic font-normal text-sm">
                    Ketik pesanmu di form... tampilan kartu 3:4 akan diperbarui otomatis.
                  </span>
                )}
              </p>
            </div>

            {/* Bottom Editorial Footer (no emojis, no hearts) */}
            <div
              className="pt-3.5 flex items-end justify-between"
              style={{ borderTop: `1px solid ${currentTheme.rule}` }}
            >
              {!isLastSlide ? (
                <div>
                  <p
                    className="text-[9px] font-mono font-bold tracking-[0.2em] uppercase"
                    style={{ color: currentTheme.muted }}
                  >
                    Swipe
                  </p>
                  <p className="text-xs font-bold mt-0.5" style={{ color: currentTheme.accent }}>
                    Lanjut ke slide {safeSlideIndex + 2} →
                  </p>
                </div>
              ) : (
                <div>
                  <p
                    className="text-[9px] font-mono font-bold tracking-[0.2em] uppercase"
                    style={{ color: currentTheme.muted }}
                  >
                    From
                  </p>
                  <p className="text-sm font-bold italic mt-0.5">
                    {isAnonymous
                      ? 'Anonim'
                      : (senderAlias.trim() ? senderAlias : 'Anonim')}
                  </p>
                </div>
              )}

              <div className="text-right space-y-0.5">
                {totalSlides > 1 && (
                  <p
                    className="text-[9px] font-mono font-bold tracking-[0.18em]"
                    style={{ color: currentTheme.accent }}
                  >
                    {String(safeSlideIndex + 1).padStart(2, '0')} / {String(totalSlides).padStart(2, '0')}
                  </p>
                )}
                <p
                  className="text-[10px] font-mono font-semibold tracking-wider"
                  style={{ color: currentTheme.muted }}
                >
                  @se.cretfess
                </p>
              </div>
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
                <span className="text-[11px] font-black tracking-wider text-[#2D160E] uppercase flex items-center gap-1.5">
                  <img
                    src="/logo/logo-icon-maroon.png"
                    alt="Se.Cretfess"
                    className="w-5 h-5 object-contain"
                  />
                  <span>Se.Cretfess</span>
                </span>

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
              /* Outer Frame Box that holds the 1:1 music box (shifted up to leave space underneath for manual title) */
              <div className="relative w-full max-w-[270px] mx-auto min-h-[220px] sm:min-h-[240px]">
                <div 
                  className="absolute inset-0 rounded-2xl bg-[#2D160E] translate-x-[2.5px] translate-y-[2.5px] pointer-events-none"
                  aria-hidden="true"
                />
                <div className="relative z-10 w-full h-full pt-4 sm:pt-5 pb-12 sm:pb-14 px-4 rounded-2xl border-[1.75px] border-[#2D160E] bg-[#FAF8F5] flex flex-col items-center justify-start">
                  {/* Compact 1:1 Square Box inside (a bit smaller) */}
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
