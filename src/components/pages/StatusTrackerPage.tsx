import React, { useState, useEffect } from 'react';
import {
  Search,
  ExternalLink,
  ShieldAlert,
  Clock,
  CheckCircle2,
  XCircle,
  Music,
  BadgeCheck,
  Loader2,
  CalendarClock,
  Users,
  Radio,
  History,
  X,
  Trash2
} from 'lucide-react';
import { submissionService } from '../../services/firebase';
import type { Submission } from '../../types';
import { InstagramIcon } from '../common/Doodles';
import { getSafeInstagramUrl } from '../../utils/url';
import {
  getTicketHistory,
  saveTicketToHistory,
  removeTicketFromHistory,
  clearTicketHistory,
  formatTicketRemaining,
  type SavedTicketItem
} from '../../utils/ticketHistory';

interface StatusTrackerPageProps {
  initialTrackingCode?: string;
}

function formatPublicRejectionNote(note?: string): string {
  const fallback =
    'Ditolak oleh Admin karena belum memenuhi aturan komunitas (SARA, perundungan, kata kasar, atau sebar data pribadi).';
  const raw = (note || '').trim();
  if (!raw) return fallback;
  // Hide legacy personal moderator names/usernames stored in older Firestore records
  if (/^ditolak\s+oleh\s+(?!admin\b|pengurus\b)/i.test(raw)) {
    return fallback;
  }
  const masked = raw
    .replace(/ditolak\s*\([^)]*\)\s*:?\s*/i, 'Ditolak oleh Admin: ')
    .replace(/\boleh\s+@?[\w.-]+/gi, 'oleh Admin')
    .trim();
  return masked || fallback;
}

export const StatusTrackerPage: React.FC<StatusTrackerPageProps> = ({
  initialTrackingCode = ''
}) => {
  const [searchInput, setSearchInput] = useState(initialTrackingCode);
  const [currentResult, setCurrentResult] = useState<Submission | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ticketHistory, setTicketHistory] = useState<SavedTicketItem[]>(() => getTicketHistory());

  useEffect(() => {
    setTicketHistory(getTicketHistory());
  }, []);

  useEffect(() => {
    if (initialTrackingCode) {
      setSearchInput(initialTrackingCode);
      handleSearch(initialTrackingCode);
    }
  }, [initialTrackingCode]);

  const handleSearch = async (codeToSearch?: string) => {
    const code = (codeToSearch ?? searchInput).trim();
    if (!code) return;

    setLoading(true);
    setHasSearched(true);
    try {
      const res = await submissionService.getSubmissionByCode(code);
      setCurrentResult(res);
      if (res) {
        const preview =
          res.type === 'songfess' && res.songData?.title
            ? `${res.songData.title}${res.songData.artist ? ` — ${res.songData.artist}` : ''}`
            : res.message;
        const updated = saveTicketToHistory({
          code: res.trackingCode,
          type: res.type,
          preview
        });
        setTicketHistory(updated);
      }
    } catch (err) {
      console.error('Search error:', err);
      setCurrentResult(null);
    } finally {
      setLoading(false);
    }
  };

  const getStatusMeta = (status: Submission['status']) => {
    switch (status) {
      case 'PENDING':
        return {
          label: 'Lagi Dicek Admin',
          pillClass: 'bg-amber-50 text-amber-800 border-amber-200/80',
          dotClass: 'bg-amber-500',
          desc: 'Pesanmu sudah masuk antrean dan sedang dicek admin sebelum tayang.'
        };
      case 'DESIGNED':
      case 'READY':
        return {
          label: 'Siap Tayang',
          pillClass: 'bg-sky-50 text-sky-800 border-sky-200/80',
          dotClass: 'bg-sky-500',
          desc: 'Pesanmu sudah disetujui dan tinggal menunggu giliran naik ke @se.cretfess.'
        };
      case 'POSTED':
        return {
          label: 'Sudah Tayang di IG',
          pillClass: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
          dotClass: 'bg-emerald-500',
          desc: 'Pesanmu sudah tayang di beranda web dan Instagram @se.cretfess.'
        };
      case 'REJECTED':
        return {
          label: 'Belum Bisa Tayang',
          pillClass: 'bg-rose-50 text-rose-800 border-rose-200/80',
          dotClass: 'bg-rose-500',
          desc: 'Maaf, pesanmu belum lolos pengecekan karena melanggar aturan komunitas.'
        };
      default:
        return {
          label: status,
          pillClass: 'bg-[#FAF7F2] text-[#6B5347] border-[#2D160E]/15',
          dotClass: 'bg-[#6B5347]',
          desc: ''
        };
    }
  };

  const formatDateTime = (ts: string | number) => {
    const d = new Date(ts);
    const date = d.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
    const time = d.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    });
    return `${date} · ${time} WIB`;
  };

  return (
    <div className="divide-y divide-[#2D160E]/10">
      {/* 1. Search Section */}
      <section className="px-4 py-5 space-y-3.5">
        <div className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#800020]">
            Cek Status Tiket
          </p>
          <p className="text-[13px] text-[#6B5347] leading-relaxed">
            Masukkan kode tiket yang kamu dapat setelah mengirim pesan untuk memantau progres penayangannya.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSearch();
          }}
          className="flex items-center gap-2 pl-3.5 pr-1.5 py-1.5 rounded-full bg-[#FAF7F2] border border-[#2D160E]/15 focus-within:border-[#800020]/50 focus-within:bg-white transition-colors"
        >
          <Search size={16} className="text-[#6B5347] shrink-0" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Contoh: SF-2026-XXXX"
            className="w-full bg-transparent border-none outline-none font-mono font-bold text-[13px] text-[#2D160E] placeholder:text-[#6B5347]/50 placeholder:font-sans placeholder:font-normal uppercase"
          />
          <button
            type="submit"
            disabled={loading || !searchInput.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#800020] hover:bg-[#66001A] disabled:opacity-45 text-white text-xs font-bold shrink-0 transition-colors"
          >
            {loading ? <Loader2 size={13} className="animate-spin" /> : null}
            <span>{loading ? 'Mencari' : 'Cek'}</span>
          </button>
        </form>
      </section>

      {/* 1b. Local Device Ticket History (Auto-expires in 7 days, no login) */}
      {ticketHistory.length > 0 && (
        <section className="px-4 py-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <History size={13} className="text-[#800020]" />
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B5347]">
                Riwayat Tiket di Perangkat Ini
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                clearTicketHistory();
                setTicketHistory([]);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6B5347] hover:text-rose-700 transition-colors"
            >
              <Trash2 size={11} />
              <span>Hapus semua</span>
            </button>
          </div>

          <div className="space-y-1.5">
            {ticketHistory.map((item) => {
              const isSelected =
                currentResult?.trackingCode.toUpperCase() === item.code.toUpperCase();
              return (
                <div
                  key={item.code}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border transition-colors ${
                    isSelected
                      ? 'bg-[#F9EBEF]/70 border-[#800020]/30'
                      : 'bg-[#FAF7F2] border-[#2D160E]/10 hover:border-[#800020]/25'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput(item.code);
                      handleSearch(item.code);
                    }}
                    className="flex-1 min-w-0 text-left space-y-0.5"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-xs text-[#800020]">
                        #{item.code}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-full bg-white border border-[#2D160E]/10 text-[10px] font-semibold text-[#6B5347] uppercase">
                        {item.type}
                      </span>
                      <span className="text-[10.5px] text-[#6B5347]/80">
                        · {formatTicketRemaining(item.expiresAt)}
                      </span>
                    </div>
                    {item.preview && (
                      <p className="text-xs text-[#6B5347] truncate">{item.preview}</p>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setTicketHistory(removeTicketFromHistory(item.code))}
                    aria-label={`Hapus tiket ${item.code}`}
                    className="p-1.5 rounded-lg text-[#6B5347]/70 hover:text-rose-700 hover:bg-white/80 shrink-0 transition-colors"
                  >
                    <X size={13} />
                  </button>
                </div>
              );
            })}
          </div>

          <p className="text-[11px] text-[#6B5347]/80">
            Tersimpan lokal di perangkat ini tanpa login dan otomatis terhapus setelah 7 hari.
          </p>
        </section>
      )}

      {/* 2. Result State */}
      {currentResult ? (
        <>
          {/* Ticket Summary & Progress */}
          <section className="px-4 py-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B5347]">
                    Kode Tiket
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F5EFE6] text-[#800020] text-[10px] font-bold uppercase tracking-wide">
                    {currentResult.type === 'songfess' && <Music size={10} />}
                    {currentResult.type}
                  </span>
                </div>
                <h2 className="text-xl font-extrabold font-mono tracking-tight text-[#2D160E]">
                  #{currentResult.trackingCode}
                </h2>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-bold ${getStatusMeta(currentResult.status).pillClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${getStatusMeta(currentResult.status).dotClass}`} />
                {getStatusMeta(currentResult.status).label}
              </span>
            </div>

            {/* Progress Stepper or Rejection Notice */}
            {currentResult.status !== 'REJECTED' ? (
              <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#2D160E]/10 space-y-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B5347]">
                  Progres Antrean
                </p>
                <div className="grid grid-cols-3 gap-2.5">
                  {[
                    {
                      label: 'Terkirim',
                      done: true
                    },
                    {
                      label: 'Dicek Admin',
                      done: ['PENDING', 'DESIGNED', 'READY', 'POSTED'].includes(currentResult.status)
                    },
                    {
                      label: 'Tayang di IG',
                      done: currentResult.status === 'POSTED'
                    }
                  ].map((step, idx) => (
                    <div key={idx} className="space-y-1.5">
                      <div
                        className={`h-1.5 rounded-full transition-colors ${
                          step.done ? 'bg-[#800020]' : 'bg-[#2D160E]/12'
                        }`}
                      />
                      <p
                        className={`text-[11px] font-semibold ${
                          step.done ? 'text-[#2D160E]' : 'text-[#6B5347]/55'
                        }`}
                      >
                        {step.label}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-rose-50/75 border border-rose-200/80 space-y-1.5">
                <div className="flex items-center gap-1.5 text-rose-800 font-bold text-xs">
                  <ShieldAlert size={15} />
                  <span>Pesan Belum Bisa Tayang</span>
                </div>
                <p className="text-[13px] text-rose-700/90 leading-relaxed">
                  {formatPublicRejectionNote(currentResult.statusNote)}
                </p>
              </div>
            )}

            {/* Latest Update Note + IG Link */}
            <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#2D160E]/10 space-y-2.5">
              <div className="space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B5347]">
                  Update Terbaru
                </p>
                <p className="text-[13px] font-medium text-[#2D160E] leading-relaxed">
                  {currentResult.statusNote || getStatusMeta(currentResult.status).desc}
                </p>
              </div>

              {currentResult.status === 'POSTED' && currentResult.instagramPostUrl && (
                <a
                  href={getSafeInstagramUrl(currentResult.instagramPostUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#800020] hover:bg-[#66001A] text-white text-xs font-bold transition-colors"
                >
                  <InstagramIcon size={13} />
                  <span>
                    Lihat di {currentResult.type === 'songfess' ? 'IG Story' : 'IG Feed'} @se.cretfess
                  </span>
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          </section>

          {/* Tracked Post Preview (Matches Main Timeline) */}
          <section className="px-4 py-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B5347] mb-3">
              Isi Pesan Kamu
            </p>

            {(() => {
              const isNoToFrom =
                currentResult.type === 'menfess' &&
                (Boolean(currentResult.hideToFrom) ||
                  !currentResult.recipient?.trim() ||
                  currentResult.recipient.trim() === '-');
              const hasCustomSender =
                !isNoToFrom &&
                !currentResult.isAnonymous &&
                Boolean(currentResult.senderAlias?.trim());
              const displayAuthor = hasCustomSender
                ? currentResult.senderAlias!.trim()
                : 'Se.Cretfess';

              return (
                <div className="flex gap-3 p-3.5 rounded-2xl bg-white border border-[#2D160E]/10">
                  <div className="relative w-9 h-9 shrink-0">
                    <img
                      src="/logo/avatar-secretfess.png"
                      alt="Se.Cretfess"
                      className="w-9 h-9 rounded-full object-cover border border-[#2D160E]/15"
                    />
                    {currentResult.type === 'songfess' && (
                      <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#E4A836] text-[#2D160E] border-[1.5px] border-white flex items-center justify-center">
                        <Music size={9} strokeWidth={2.5} />
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px]">
                      <span className="font-bold text-[#2D160E] truncate max-w-[170px]">
                        {displayAuthor}
                      </span>
                      {!hasCustomSender && (
                        <BadgeCheck size={14} className="text-[#800020] shrink-0" />
                      )}
                      <span className="text-[#6B5347] text-xs">@se.cretfess</span>
                      <span className="text-[#6B5347]/50 text-xs">·</span>
                      <span className="text-[#6B5347] text-xs">
                        {formatDateTime(currentResult.createdAt)}
                      </span>
                    </div>

                    {!isNoToFrom && currentResult.recipient?.trim() && (
                      <div>
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#FAF7F2] border border-[#2D160E]/10 text-[11px] font-semibold text-[#800020]">
                          Untuk: {currentResult.recipient}
                        </span>
                      </div>
                    )}

                    {currentResult.type === 'songfess' && currentResult.songData ? (
                      <div className="space-y-2">
                        <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[#FAF7F2] border border-[#2D160E]/10">
                          {(currentResult.songData.albumArtUrl || currentResult.songData.thumbnailUrl) ? (
                            <img
                              src={currentResult.songData.albumArtUrl || currentResult.songData.thumbnailUrl}
                              alt={currentResult.songData.title}
                              className="w-11 h-11 rounded-lg object-cover shrink-0 border border-[#2D160E]/10"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-lg bg-[#800020]/10 text-[#800020] flex items-center justify-center shrink-0">
                              <Music size={18} />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-[13px] font-bold text-[#2D160E] truncate">
                              {currentResult.songData.title}
                            </p>
                            <p className="text-xs text-[#6B5347] truncate">
                              {currentResult.songData.artist}
                            </p>
                          </div>
                        </div>

                        {currentResult.songData.note?.trim() && (
                          <p className="text-[13px] italic text-[#6B5347] leading-relaxed pl-3 border-l-2 border-[#800020]/30">
                            “{currentResult.songData.note.trim()}”
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-[14px] text-[#2D160E] leading-relaxed whitespace-pre-wrap break-words">
                        {currentResult.message}
                      </p>
                    )}
                  </div>
                </div>
              );
            })()}
          </section>
        </>
      ) : hasSearched && !loading ? (
        <section className="px-4 py-10 text-center space-y-2.5">
          <div className="w-10 h-10 rounded-full bg-[#FAF7F2] border border-[#2D160E]/10 text-[#800020] flex items-center justify-center mx-auto">
            <Search size={18} />
          </div>
          <h3 className="text-[15px] font-bold text-[#2D160E]">
            Kode tiket tidak ditemukan
          </h3>
          <p className="text-xs text-[#6B5347] max-w-xs mx-auto leading-relaxed">
            Pastikan penulisan kode sudah sesuai (contoh: <span className="font-mono font-semibold text-[#2D160E]">SF-2026-XXXX</span>) tanpa spasi tambahan.
          </p>
        </section>
      ) : (
        /* Helpful Status Guide when idle */
        <section className="px-4 py-5 space-y-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B5347]">
            Arti Status Pesan
          </p>
          <div className="space-y-2.5">
            <div className="flex items-start gap-2.5">
              <Clock size={15} className="text-amber-600 mt-0.5 shrink-0" />
              <div className="text-[13px] leading-snug">
                <span className="font-bold text-[#2D160E]">Lagi Dicek Admin</span>
                <span className="text-[#6B5347]"> — Pesan sedang dicek admin sebelum naik ke Instagram.</span>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <CheckCircle2 size={15} className="text-emerald-600 mt-0.5 shrink-0" />
              <div className="text-[13px] leading-snug">
                <span className="font-bold text-[#2D160E]">Sudah Tayang di IG</span>
                <span className="text-[#6B5347]"> — Tampil di beranda website dan @se.cretfess lengkap dengan link postingan.</span>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <XCircle size={15} className="text-rose-600 mt-0.5 shrink-0" />
              <div className="text-[13px] leading-snug">
                <span className="font-bold text-[#2D160E]">Belum Bisa Tayang</span>
                <span className="text-[#6B5347]"> — Ditolak karena melanggar aturan komunitas.</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 3. Session Information Card */}
      <section className="px-4 py-5">
        <div className="rounded-2xl bg-[#FAF7F2] border border-[#2D160E]/10 p-4 space-y-3.5">
          <div className="flex items-center gap-2">
            <Radio size={14} className="text-[#800020]" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#2D160E]">
              Informasi Sesi Songfess
            </h3>
          </div>

          <div className="divide-y divide-[#2D160E]/8 text-[13px]">
            <div className="pb-2.5 flex items-start gap-2.5">
              <CalendarClock size={15} className="text-[#6B5347] mt-0.5 shrink-0" />
              <div>
                <p className="font-bold text-[#2D160E]">Jadwal Buka Nggak Nentu</p>
                <p className="text-xs text-[#6B5347]">Sesuai mood pengurus — pantau terus IG Story @se.cretfess biar nggak ketinggalan.</p>
              </div>
            </div>

            <div className="py-2.5 flex items-start gap-2.5">
              <Users size={15} className="text-[#6B5347] mt-0.5 shrink-0" />
              <div>
                <p className="font-bold text-[#2D160E]">Maksimal 50 Kiriman / Sesi</p>
                <p className="text-xs text-[#6B5347]">Kuota dibatasi agar IG Story tetap rapi dan nyaman dibaca.</p>
              </div>
            </div>

            <div className="pt-2.5 flex items-start gap-2.5">
              <InstagramIcon size={14} className="text-[#800020] mt-0.5 shrink-0" />
              <div>
                <p className="font-bold text-[#2D160E]">Instagram @se.cretfess</p>
                <p className="text-xs text-[#6B5347]">Menfess tayang ke Feed otomatis; Songfess ke IG Story.</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
