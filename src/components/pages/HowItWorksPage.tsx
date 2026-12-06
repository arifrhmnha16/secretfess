import React from 'react';
import {
  Send,
  ShieldCheck,
  Ban,
  Layers,
  Clock,
  CheckCircle2,
  XCircle
} from 'lucide-react';

interface HowItWorksPageProps {
  onNavigateSubmit: () => void;
}

const STEPS = [
  {
    num: '1',
    title: 'Pilih Menfess atau Songfess',
    desc: 'Menfess buat curhat atau pesan teks ke Feed IG @se.cretfess. Songfess buat kirim lagu favorit beserta catatan singkat opsional ke IG Story.'
  },
  {
    num: '2',
    title: 'Anonim atau Pakai Nama Samaran',
    desc: 'Langsung 100% anonim tanpa perlu login. Kalau mau mencantumkan nama penerima atau nama samaran, cukup klik tombol Untuk/Dari di kotak tulis pesan.'
  },
  {
    num: '3',
    title: 'Tiket Otomatis Tersimpan 7 Hari',
    desc: 'Habis kirim, kode tiketmu (contoh: #SF-2026-0842) otomatis tersimpan di perangkat ini selama 7 hari agar gampang dicek kapan saja di menu Lacak.'
  },
  {
    num: '4',
    title: 'Dicek Admin & Langsung Tayang',
    desc: 'Begitu disetujui admin, pesanmu langsung tampil di beranda website dan akun Instagram @se.cretfess.'
  }
];

const RULES = [
  {
    icon: ShieldCheck,
    title: 'Jangan Sebar Data Pribadi',
    desc: 'Gunakan nama panggilan atau inisial saja. Dilarang mencantumkan nomor WA, alamat kos, atau informasi pribadi orang lain.'
  },
  {
    icon: Ban,
    title: 'Tetap Sopan, Tanpa SARA & Perundungan',
    desc: 'Curhat atau kritik santai dipersilakan asal tetap sopan. Pesan berisi fitnah, ejekan fisik, ujaran kebencian, atau kata kasar pasti ditolak.'
  },
  {
    icon: Layers,
    title: 'Cerita Panjang Aman Sampai 1.800 Huruf',
    desc: 'Menfess bisa menampung cerita panjang hingga 1.800 huruf dan akan dibagi otomatis jadi beberapa slide rapi saat naik ke Feed Instagram.'
  }
];

export const HowItWorksPage: React.FC<HowItWorksPageProps> = ({ onNavigateSubmit }) => {
  return (
    <div className="divide-y divide-[#2D160E]/10">
      {/* 1. Cara Kerja (Connected Vertical Steps) */}
      <section className="px-4 py-5 space-y-4">
        <div className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#800020]">
            Cara Kerja
          </p>
          <h2 className="text-[17px] font-extrabold text-[#2D160E] tracking-tight">
            Kirim Menfess &amp; Songfess tanpa bikin akun
          </h2>
          <p className="text-[13px] text-[#6B5347] leading-relaxed">
            Empat langkah singkat dari tulis pesan sampai tampil di <span className="font-semibold text-[#2D160E]">@se.cretfess</span>.
          </p>
        </div>

        <ol className="relative space-y-4 pt-1">
          {STEPS.map((step, idx) => (
            <li key={step.num} className="relative flex gap-3">
              {/* Vertical connector line */}
              {idx < STEPS.length - 1 && (
                <span
                  aria-hidden="true"
                  className="absolute left-[13px] top-7 -bottom-4 w-px bg-[#2D160E]/12"
                />
              )}
              <div className="relative z-10 w-7 h-7 rounded-full bg-[#FAF7F2] border border-[#800020]/30 text-[#800020] font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                {step.num}
              </div>
              <div className="space-y-0.5 pb-1">
                <h3 className="text-[14px] font-bold text-[#2D160E] leading-snug">
                  {step.title}
                </h3>
                <p className="text-[13px] text-[#6B5347] leading-relaxed">
                  {step.desc}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* 2. Aturan Komunitas */}
      <section className="px-4 py-5 space-y-3.5">
        <div className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#800020]">
            Aturan Komunitas
          </p>
          <h2 className="text-[17px] font-extrabold text-[#2D160E] tracking-tight">
            3 hal biar pesanmu langsung lolos
          </h2>
        </div>

        <div className="rounded-2xl bg-[#FAF7F2] border border-[#2D160E]/10 divide-y divide-[#2D160E]/8">
          {RULES.map((rule) => {
            const Icon = rule.icon;
            return (
              <div key={rule.title} className="p-4 flex items-start gap-3">
                <div className="w-8 h-8 rounded-full bg-white border border-[#2D160E]/10 text-[#800020] flex items-center justify-center shrink-0 mt-0.5">
                  <Icon size={15} />
                </div>
                <div className="space-y-0.5">
                  <h3 className="text-[13.5px] font-bold text-[#2D160E]">
                    {rule.title}
                  </h3>
                  <p className="text-[12.5px] text-[#6B5347] leading-relaxed">
                    {rule.desc}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Arti Status Tiket */}
      <section className="px-4 py-5 space-y-3.5">
        <div className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#800020]">
            Status Tiket
          </p>
          <h2 className="text-[17px] font-extrabold text-[#2D160E] tracking-tight">
            Arti status saat cek di tab Lacak
          </h2>
        </div>

        <div className="space-y-2.5">
          <div className="p-3.5 rounded-2xl bg-white border border-[#2D160E]/10 flex items-start gap-3">
            <Clock size={16} className="text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-bold text-[#2D160E]">Lagi Dicek Admin</span>
                <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200/80 text-amber-800 font-mono text-[10px] font-bold">
                  MENUNGGU
                </span>
              </div>
              <p className="text-xs text-[#6B5347] leading-relaxed">
                Pesan sudah masuk antrean dan sedang dicek admin sebelum ditayangkan.
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-[#2D160E]/10 flex items-start gap-3">
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-bold text-[#2D160E]">Sudah Tayang di IG</span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-800 font-mono text-[10px] font-bold">
                  TAYANG
                </span>
              </div>
              <p className="text-xs text-[#6B5347] leading-relaxed">
                Pesanmu sudah naik di @se.cretfess. Link Instagram bisa langsung dibuka dari halaman Lacak.
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-[#2D160E]/10 flex items-start gap-3">
            <XCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-bold text-[#2D160E]">Belum Bisa Tayang</span>
                <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200/80 text-rose-800 font-mono text-[10px] font-bold">
                  DITOLAK
                </span>
              </div>
              <p className="text-xs text-[#6B5347] leading-relaxed">
                Tidak lolos karena mengandung kata kasar, SARA, fitnah, atau data pribadi.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 4. CTA Banner */}
      <section className="px-4 py-5">
        <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#2D160E]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/logo/avatar-secretfess.png"
              alt="Se.Cretfess"
              className="w-10 h-10 rounded-full object-cover border border-[#2D160E]/15 shrink-0"
            />
            <div>
              <p className="text-[14px] font-bold text-[#2D160E]">Sudah paham aturannya?</p>
              <p className="text-xs text-[#6B5347]">Langsung tulis Menfess atau Songfess pertamamu.</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onNavigateSubmit}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#800020] hover:bg-[#66001A] text-white text-xs font-bold shrink-0 transition-colors"
          >
            <Send size={13} />
            <span>Tulis Pesan</span>
          </button>
        </div>
      </section>
    </div>
  );
};
