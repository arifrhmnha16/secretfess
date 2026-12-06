import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { LiveCardPreview } from '../common/LiveCardPreview';
import { TapeStrip, SparkleCluster, PencilDoodle } from '../common/Doodles';
import { cloudinaryService } from '../../services/cloudinary';
import type { CardTheme } from '../../types';

const SAMPLE_SHORT =
  'Buat kamu yang tadi siang duduk di pojok kantin pakai jaket navy, makasih udah minjemin charger waktu bateraiku tinggal 2%. Semoga harimu selalu lancar ya.';

const SAMPLE_LONG =
  'Jujur makasih banget buat temen-temen yang kemarin nemenin sampai sore buat beresin tugas kelompok padahal kalian sendiri juga lagi sibuk ngejar deadline mata kuliah lain.\n\nRasanya lega banget akhirnya semua beres tepat waktu dan presentasinya tadi lancar jaya tanpa kendala. Semoga semester ini nilai kita semua memuaskan, IPK naik, dan gak ada yang keteteran lagi pas minggu UAS nanti ya! Semangat terus semuanya!';

export const TemplatePreviewPage: React.FC = () => {
  const [previewTab, setPreviewTab] = useState<'songfess-compare' | 'menfess'>('songfess-compare');
  const [theme, setTheme] = useState<CardTheme>('maroon_cream');
  const [hideToFrom, setHideToFrom] = useState(true);
  const [message, setMessage] = useState(SAMPLE_SHORT);
  const [recipient, setRecipient] = useState('@clarissa');
  const [senderAlias, setSenderAlias] = useState('Pengagum Rahasia');
  const [songNote, setSongNote] = useState('Dengerin lagu ini tiap pulang praktikum langsung inget kamu.');
  const [canvasSlides, setCanvasSlides] = useState<string[]>([]);
  const [canvasSlideIdx, setCanvasSlideIdx] = useState(0);

  useEffect(() => {
    if (previewTab !== 'menfess') return;
    let active = true;
    cloudinaryService
      .exportMenfessSlides({
        id: 'dev-preview',
        trackingCode: 'SF-2026-DEV01',
        type: 'menfess',
        recipient: hideToFrom ? '-' : recipient,
        senderAlias: hideToFrom ? 'Anonim' : senderAlias,
        isAnonymous: hideToFrom,
        hideToFrom,
        category: 'general',
        message,
        theme,
        status: 'PENDING',
        createdAt: new Date().toISOString()
      })
      .then((urls) => {
        if (active) {
          setCanvasSlides(urls);
          setCanvasSlideIdx((prev) => Math.min(prev, Math.max(0, urls.length - 1)));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [previewTab, theme, hideToFrom, message, recipient, senderAlias]);

  const safeCanvasIdx = Math.min(canvasSlideIdx, Math.max(0, canvasSlides.length - 1));
  const currentCanvasUrl = canvasSlides[safeCanvasIdx] || '';

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#2D160E] p-6 sm:p-10">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2D160E]/15 pb-4">
          <div>
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#800020] text-white text-[10px] font-mono font-bold uppercase tracking-wider">
              LOCAL DEV ONLY (/dev-preview)
            </span>
            <h1 className="text-xl font-black mt-1">
              {previewTab === 'songfess-compare'
                ? 'Perbandingan Songfess 9:16 — Tanpa Pesan vs Pakai Pesan Singkat'
                : 'Preview Template Menfess 3:4'}
            </h1>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setPreviewTab('songfess-compare')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border border-[#2D160E] transition-colors ${
                previewTab === 'songfess-compare' ? 'bg-[#800020] text-white' : 'bg-white text-[#2D160E]'
              }`}
            >
              🎵 Bandingkan Songfess (Opsi 1 vs 2)
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab('menfess')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border border-[#2D160E] transition-colors ${
                previewTab === 'menfess' ? 'bg-[#800020] text-white' : 'bg-white text-[#2D160E]'
              }`}
            >
              💌 Preview Menfess 3:4
            </button>
          </div>
        </div>

        {previewTab === 'songfess-compare' ? (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl border border-[#2D160E]/20 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-[#2D160E]">
                  Uji Teks Pesan Singkat untuk Opsi 2 (maks. 120 karakter):
                </label>
                <span className="text-[11px] font-mono text-[#6B5347]">{songNote.length}/120</span>
              </div>
              <input
                type="text"
                value={songNote}
                onChange={(e) => setSongNote(e.target.value.slice(0, 120))}
                maxLength={120}
                className="editorial-input text-xs w-full"
                placeholder="Ketik catatan singkat..."
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
              {/* OPSI 1: Tanpa Pesan (Saat Ini) */}
              <div className="flex flex-col items-center space-y-3">
                <div className="text-center space-y-0.5">
                  <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold">
                    OPSI 1 — TANPA PESAN (SAAT INI)
                  </span>
                  <p className="text-xs text-[#6B5347]">
                    Ruang bawah kotak lagu 100% lega buat tempel stiker IG Music.
                  </p>
                </div>

                <LiveCardPreview
                  type="songfess"
                  recipient={recipient}
                  senderAlias="Anonim"
                  isAnonymous={true}
                  category="general"
                  message=""
                  theme="maroon_cream"
                  trackingCode="SF-2026-R4P8X2"
                  songData={{
                    title: 'Untungnya, Hidup Harus Tetap Berjalan',
                    artist: 'Bernadya',
                    duration: 15,
                    formattedTimeRange: '01:15 – 01:30'
                  }}
                  showThemePicker={false}
                />
              </div>

              {/* OPSI 2: Dengan Pesan Singkat Opsional */}
              <div className="flex flex-col items-center space-y-3">
                <div className="text-center space-y-0.5">
                  <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#800020]/10 text-[#800020] border border-[#800020]/30 text-[10px] font-bold">
                    OPSI 2 — PAKAI PESAN SINGKAT OPSIONAL
                  </span>
                  <p className="text-xs text-[#6B5347]">
                    Ada catatan singkat 1–2 baris di bawah kotak stiker lagu, tetap aman untuk IG Music.
                  </p>
                </div>

                <div className="relative flex flex-col items-center justify-center bg-[#FAF7F2] rounded-3xl pt-16 sm:pt-20 pb-8 px-4 sm:px-5">
                  <div className="relative w-[300px] sm:w-[320px] aspect-[9/16]">
                    <div
                      className="absolute inset-0 rounded-[24px] bg-[#2D160E] translate-x-[5px] translate-y-[5px] pointer-events-none"
                      aria-hidden="true"
                    />
                    <div className="relative z-10 w-full h-full rounded-[24px] border-[2px] border-[#2D160E] bg-white p-5 sm:p-6 flex flex-col justify-between">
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
                            className="h-7 w-auto object-contain"
                          />
                          <div className="relative inline-flex items-center">
                            <div className="absolute inset-0 rounded-full bg-[#2D160E] translate-x-[1.5px] translate-y-[1.5px]" />
                            <span className="relative z-10 text-[10px] font-mono font-bold bg-[#FAF8F5] border border-[#2D160E] px-2.5 py-0.5 rounded-full text-[#2D160E]">
                              #SF-2026-R4P8X2
                            </span>
                          </div>
                        </div>

                        <div className="relative inline-flex items-center max-w-full">
                          <div className="absolute inset-0 rounded-full bg-[#2D160E] translate-x-[2px] translate-y-[2px]" />
                          <div
                            className="pill-badge text-xs relative z-10 !shadow-none max-w-full"
                            style={{ backgroundColor: '#800020', color: '#FFFFFF', boxShadow: 'none' }}
                          >
                            <span className="font-semibold opacity-80 shrink-0">Didedikasikan untuk:</span>
                            <span className="font-extrabold truncate max-w-[190px]">{recipient}</span>
                          </div>
                        </div>
                      </div>

                      {/* Center Music Box + Short Optional Note Underneath */}
                      <div className="space-y-3 my-auto">
                        <div className="relative w-full max-w-[270px] mx-auto">
                          <div className="absolute inset-0 rounded-2xl bg-[#2D160E] translate-x-[2.5px] translate-y-[2.5px]" />
                          <div className="relative z-10 w-full min-h-[195px] pt-4 pb-10 px-4 rounded-2xl border-[1.75px] border-[#2D160E] bg-[#FAF8F5] flex flex-col items-center justify-start">
                            <div className="relative w-[120px] aspect-square">
                              <div className="absolute inset-0 rounded-xl bg-[#2D160E] translate-x-[1.5px] translate-y-[1.5px]" />
                              <div className="relative z-10 w-full h-full rounded-xl border-[1.5px] border-[#2D160E] bg-white p-2 flex flex-col items-center justify-center text-center space-y-1">
                                <div className="space-y-0.5 px-0.5">
                                  <h4 className="text-[10px] font-black text-[#2D160E] leading-tight line-clamp-2">
                                    Untungnya, Hidup Harus Tetap Berjalan
                                  </h4>
                                  <p className="text-[9px] font-bold text-[#6B5347] truncate max-w-[98px]">
                                    Bernadya
                                  </p>
                                </div>
                                <span className="inline-block px-1.5 py-0.5 rounded bg-[#FAF8F5] border border-[#2D160E]/20 text-[8.5px] font-mono font-bold text-[#2D160E]">
                                  ⏱️ <span className="text-[#800020]">01:15 – 01:30</span>{' '}
                                  <span className="text-[#6B5347] font-medium">(15s)</span>
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Optional Short Note Pill/Quote */}
                        {songNote.trim() && (
                          <div className="px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-dashed border-[#2D160E]/30 text-center">
                            <p className="text-[11px] font-semibold text-[#2D160E] leading-snug italic line-clamp-3">
                              &ldquo;{songNote.trim()}&rdquo;
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-[#2D160E]/15 flex items-end justify-between">
                        <div>
                          <p className="text-[10px] font-bold text-[#6B5347] uppercase tracking-wider">Dari:</p>
                          <p className="font-hand text-sm sm:text-base font-bold text-[#2D160E]">Anonim</p>
                        </div>
                        <span className="text-[10px] font-bold font-mono text-[#2D160E]">@se.cretfess</span>
                      </div>

                      <div className="absolute -bottom-2 -left-2 pointer-events-none opacity-40 z-20">
                        <PencilDoodle size={28} color="#2D160E" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setHideToFrom((v) => !v)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border border-[#2D160E] transition-colors ${
                  hideToFrom ? 'bg-[#800020] text-white' : 'bg-white text-[#2D160E]'
                }`}
              >
                Mode: {hideToFrom ? 'Tanpa To & From (Default)' : 'Pakai To & From'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMessage(SAMPLE_SHORT);
                  setCanvasSlideIdx(0);
                }}
                className="px-3 py-2 rounded-xl text-xs font-bold border border-[#2D160E] bg-white hover:bg-[#F6F2EB]"
              >
                Teks Pendek (1 Slide)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMessage(SAMPLE_LONG);
                  setCanvasSlideIdx(0);
                }}
                className="px-3 py-2 rounded-xl text-xs font-bold border border-[#2D160E] bg-white hover:bg-[#F6F2EB]"
              >
                Teks Panjang (Carousel)
              </button>
            </div>

            <div className="bg-white rounded-2xl border border-[#2D160E]/20 p-4 space-y-3">
              {!hideToFrom && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={recipient}
                    onChange={(e) => setRecipient(e.target.value)}
                    placeholder="Untuk siapa"
                    className="editorial-input text-xs"
                  />
                  <input
                    type="text"
                    value={senderAlias}
                    onChange={(e) => setSenderAlias(e.target.value)}
                    placeholder="Dari siapa"
                    className="editorial-input text-xs"
                  />
                </div>
              )}
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={3}
                className="editorial-input text-xs w-full"
                placeholder="Ketik pesan menfess untuk uji tampilan..."
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
              <div className="flex flex-col items-center space-y-2">
                <p className="text-xs font-mono font-bold uppercase tracking-wider text-[#6B5347]">
                  1. Live DOM Preview (Admin Modal)
                </p>
                <LiveCardPreview
                  type="menfess"
                  recipient={hideToFrom ? '-' : recipient}
                  senderAlias={hideToFrom ? 'Anonim' : senderAlias}
                  isAnonymous={hideToFrom}
                  hideToFrom={hideToFrom}
                  category="general"
                  message={message}
                  theme={theme}
                  trackingCode="SF-2026-DEV01"
                  onThemeChange={setTheme}
                  showThemePicker={true}
                />
              </div>

              <div className="flex flex-col items-center space-y-2">
                <p className="text-xs font-mono font-bold uppercase tracking-wider text-[#6B5347]">
                  2. Hasil Export Canvas 1080×1440 ({canvasSlides.length || 1} Slide — Yang Dipost ke IG)
                </p>
                {currentCanvasUrl ? (
                  <img
                    src={currentCanvasUrl}
                    alt="Export Canvas 1080x1440"
                    className="w-[340px] sm:w-[372px] aspect-[3/4] rounded-2xl border border-[#2D160E]/15 shadow-sm"
                  />
                ) : (
                  <div className="w-[340px] sm:w-[372px] aspect-[3/4] rounded-2xl bg-white border border-dashed border-[#2D160E]/20 flex items-center justify-center text-xs text-[#6B5347]">
                    Merender canvas 1080×1440...
                  </div>
                )}

                {canvasSlides.length > 1 && (
                  <div className="pt-1 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCanvasSlideIdx((prev) => Math.max(0, prev - 1))}
                      disabled={safeCanvasIdx === 0}
                      className="btn btn-white btn-sm px-2 py-1 disabled:opacity-40"
                      aria-label="Slide canvas sebelumnya"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <span className="text-xs font-mono font-bold text-[#2D160E] px-2">
                      Slide {safeCanvasIdx + 1} / {canvasSlides.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCanvasSlideIdx((prev) => Math.min(canvasSlides.length - 1, prev + 1))}
                      disabled={safeCanvasIdx === canvasSlides.length - 1}
                      className="btn btn-white btn-sm px-2 py-1 disabled:opacity-40"
                      aria-label="Slide canvas berikutnya"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
