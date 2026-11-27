import React from 'react';
import { 
  Send, 
  Search, 
  Mail, 
  Sparkles,
  ShieldCheck,
  MessageSquareHeart
} from 'lucide-react';

interface HowItWorksPageProps {
  onNavigateSubmit: () => void;
}

export const HowItWorksPage: React.FC<HowItWorksPageProps> = ({ onNavigateSubmit }) => {
  return (
    <div className="editorial-container py-10 md:py-16 space-y-14 md:space-y-20">
      
      {/* Header Banner */}
      <div className="max-w-2xl mx-auto text-center space-y-3">
        <div className="pill-badge pill-maroon text-xs inline-flex items-center gap-1.5">
          <Sparkles size={12} />
          <span>Cara Pakai</span>
        </div>
        <h1 className="text-3xl sm:text-5xl font-black text-[#2D160E] tracking-tight">
          Gampang Banget Kirim{' '}
          <span className="highlight-maroon-box">
            Menfess & Songfess
          </span>
        </h1>
        <p className="text-xs sm:text-sm md:text-base text-[#6B5347] font-medium leading-relaxed max-w-xl mx-auto">
          Nggak perlu bikin akun atau login. Ikuti 4 langkah singkat ini, pesanmu langsung meluncur ke @se.cretfess.
        </p>
      </div>

      {/* 4 Simple Steps */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
        
        {/* Step 1 */}
        <div className="editorial-card p-6 flex flex-col justify-between bg-white space-y-4">
          <div className="space-y-3">
            <div className="w-8 h-8 rounded-lg bg-[#800020] border border-[#2D160E] flex items-center justify-center font-black text-sm text-white shadow-[1.5px_1.5px_0_#2D160E]">
              1
            </div>
            <h3 className="text-lg font-black text-[#2D160E] flex items-center gap-2">
              <Mail size={16} className="text-[#800020]" />
              <span>Pilih Jenis Pesan</span>
            </h3>
            <p className="text-xs text-[#6B5347] leading-relaxed">
              Pilih <strong>Menfess</strong> buat kirim pesan teks atau cerita ke Feed IG, atau <strong>Songfess</strong> buat kirim potongan lagu favoritmu ke IG Story.
            </p>
          </div>
          <div className="pt-3 border-t border-[#2D160E]/15 text-[11px] font-mono font-bold text-[#800020]">
            01 • Isi Form
          </div>
        </div>

        {/* Step 2 */}
        <div className="editorial-card p-6 flex flex-col justify-between bg-[#FAF8F5] space-y-4">
          <div className="space-y-3">
            <div className="w-8 h-8 rounded-lg bg-[#D8F3DC] border border-[#2D160E] flex items-center justify-center font-black text-sm text-[#2D5A34] shadow-[1.5px_1.5px_0_#2D160E]">
              2
            </div>
            <h3 className="text-lg font-black text-[#2D160E] flex items-center gap-2">
              <ShieldCheck size={16} className="text-[#2D5A34]" />
              <span>Anonim atau Nama Samaran</span>
            </h3>
            <p className="text-xs text-[#6B5347] leading-relaxed">
              Tulis nama atau inisial orang yang dituju. Pengirimnya bebas: mau <strong>100% Anonim</strong> biar rahasia, atau pakai inisial/nama samaran.
            </p>
          </div>
          <div className="pt-3 border-t border-[#2D160E]/15 text-[11px] font-mono font-bold text-[#2D5A34]">
            02 • Privasi Aman
          </div>
        </div>

        {/* Step 3 */}
        <div className="editorial-card p-6 flex flex-col justify-between bg-white space-y-4">
          <div className="space-y-3">
            <div className="w-8 h-8 rounded-lg bg-[#FEEAA1] border border-[#2D160E] flex items-center justify-center font-black text-sm text-[#664E19] shadow-[1.5px_1.5px_0_#2D160E]">
              3
            </div>
            <h3 className="text-lg font-black text-[#2D160E] flex items-center gap-2">
              <Search size={16} className="text-[#664E19]" />
              <span>Simpan Kode Tiket</span>
            </h3>
            <p className="text-xs text-[#6B5347] leading-relaxed">
              Habis kirim, kamu langsung dapat <strong>Kode Tiket</strong> (contoh: <code>#SF-2026-0842</code>). Simpan buat ngecek apakah pesanmu sudah tayang atau belum.
            </p>
          </div>
          <div className="pt-3 border-t border-[#2D160E]/15 text-[11px] font-mono font-bold text-[#664E19]">
            03 • Cek Status
          </div>
        </div>

        {/* Step 4 */}
        <div className="editorial-card p-6 flex flex-col justify-between bg-[#FAF8FC] space-y-4">
          <div className="space-y-3">
            <div className="w-8 h-8 rounded-lg bg-[#EADCF8] border border-[#2D160E] flex items-center justify-center font-black text-sm text-[#503170] shadow-[1.5px_1.5px_0_#2D160E]">
              4
            </div>
            <h3 className="text-lg font-black text-[#2D160E] flex items-center gap-2">
              <Sparkles size={16} className="text-[#503170]" />
              <span>Naik ke Instagram</span>
            </h3>
            <p className="text-xs text-[#6B5347] leading-relaxed">
              Begitu disetujui admin, Menfess otomatis naik ke <strong>Feed IG @se.cretfess</strong> (cerita panjang otomatis jadi banyak slide) dan Songfess tayang di <strong>IG Story</strong>.
            </p>
          </div>
          <div className="pt-3 border-t border-[#2D160E]/15 text-[11px] font-mono font-bold text-[#503170]">
            04 • Auto Tayang
          </div>
        </div>

      </div>

      {/* Tips Section */}
      <div className="editorial-card p-6 sm:p-10 bg-white space-y-6">
        <div className="space-y-2">
          <div className="pill-badge pill-matcha text-xs inline-flex items-center gap-1.5">
            <MessageSquareHeart size={12} />
            <span>Biar Langsung Lolos</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-[#2D160E]">
            3 Aturan Simpel Sebelum Kirim
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="p-4 rounded-xl bg-[#FAF8F5] border border-[#2D160E]/20 space-y-2">
            <div className="w-7 h-7 rounded-lg bg-[#800020] border border-[#2D160E] flex items-center justify-center font-black text-xs text-white">
              1
            </div>
            <h4 className="text-sm font-black text-[#2D160E]">Jangan Sebar Data Pribadi</h4>
            <p className="text-xs text-[#6B5347] leading-relaxed">
              Pakai nama panggilan atau inisial aja. Jangan tulis nomor WA, alamat kos, atau info pribadi orang lain.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#FAF8F5] border border-[#2D160E]/20 space-y-2">
            <div className="w-7 h-7 rounded-lg bg-[#D8F3DC] border border-[#2D160E] flex items-center justify-center font-black text-xs text-[#2D5A34]">
              2
            </div>
            <h4 className="text-sm font-black text-[#2D160E]">No Toxic, No SARA, No Bullying</h4>
            <p className="text-xs text-[#6B5347] leading-relaxed">
              Mau curhat atau kritik boleh banget asal tetap sopan. Pesan berisi fitnah, body shaming, atau kata kasar pasti ditolak.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#FAF8F5] border border-[#2D160E]/20 space-y-2">
            <div className="w-7 h-7 rounded-lg bg-[#EADCF8] border border-[#2D160E] flex items-center justify-center font-black text-xs text-[#503170]">
              3
            </div>
            <h4 className="text-sm font-black text-[#2D160E]">Cerita Panjang? Santai Aja</h4>
            <p className="text-xs text-[#6B5347] leading-relaxed">
              Menfess bisa sampai 1.800 karakter. Kalau panjang, sistem otomatis bagi jadi beberapa slide rapi pas naik ke Feed IG.
            </p>
          </div>
        </div>
      </div>

      {/* Simple Status Explainer */}
      <div className="space-y-5">
        <div className="text-center space-y-1">
          <div className="pill-badge pill-white text-xs text-[#2D160E]">
            Arti Status
          </div>
          <h2 className="text-xl sm:text-3xl font-black text-[#2D160E]">
            Biar Nggak Bingung Pas Cek Status
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="editorial-card p-5 bg-white space-y-2">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 font-mono font-bold text-xs">
              PENDING
            </span>
            <h4 className="text-sm font-black text-[#2D160E]">Lagi Dicek Admin</h4>
            <p className="text-xs text-[#6B5347] leading-relaxed">
              Pesanmu sudah masuk antrean dan lagi dicek admin sebelum diposting ke IG.
            </p>
          </div>

          <div className="editorial-card p-5 bg-white space-y-2">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-300 font-mono font-bold text-xs">
              POSTED
            </span>
            <h4 className="text-sm font-black text-[#2D160E]">Sudah Tayang di IG</h4>
            <p className="text-xs text-[#6B5347] leading-relaxed">
              Pesanmu sudah naik di @se.cretfess! Kamu bisa langsung klik tombol link IG dari halaman Cek Status.
            </p>
          </div>

          <div className="editorial-card p-5 bg-white space-y-2">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-300 font-mono font-bold text-xs">
              REJECTED
            </span>
            <h4 className="text-sm font-black text-[#2D160E]">Belum Bisa Tayang</h4>
            <p className="text-xs text-[#6B5347] leading-relaxed">
              Pesan tidak lolos karena melanggar aturan (kata kasar, SARA, fitnah, atau sebar data pribadi).
            </p>
          </div>
        </div>
      </div>

      {/* Call to Action */}
      <div className="text-center pt-2">
        <button
          onClick={onNavigateSubmit}
          className="btn btn-primary btn-capsule text-sm sm:text-base py-3 px-8"
        >
          <Send size={15} />
          <span>Gas, Kirim Pesan Sekarang</span>
        </button>
      </div>

    </div>
  );
};
