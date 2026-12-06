import React, { useEffect, useState } from 'react';
import {
  KeyRound,
  Download,
  Loader2,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  CircleDashed,
  ShieldAlert,
  Eye,
  EyeOff,
} from 'lucide-react';

interface EnvStatusItem {
  key: string;
  configured: boolean;
  length: number;
}

interface EnvStatusGroup {
  group: string;
  items: EnvStatusItem[];
}

interface EnvStatusResponse {
  ok: boolean;
  environment: string;
  region: string;
  totalKeys: number;
  configuredCount: number;
  groups: EnvStatusGroup[];
  error?: string;
}

type ExportFormat = 'dotenv' | 'docker_yaml' | 'pm2_cjs' | 'json';

const FORMAT_OPTIONS: Array<{ value: ExportFormat; label: string; ext: string }> = [
  { value: 'dotenv', label: '.env Standar (VPS / Node / Docker)', ext: '.env' },
  { value: 'docker_yaml', label: 'Docker Compose (YAML)', ext: '.docker.yml' },
  { value: 'pm2_cjs', label: 'PM2 Ecosystem (.cjs)', ext: '.cjs' },
  { value: 'json', label: 'JSON (Coolify / Script)', ext: '.json' },
];

interface EnvBackupCardProps {
  onNotify: (msg: string) => void;
}

export const EnvBackupCard: React.FC<EnvBackupCardProps> = ({ onNotify }) => {
  const [status, setStatus] = useState<EnvStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [showList, setShowList] = useState(false);

  const [format, setFormat] = useState<ExportFormat>('dotenv');
  const [includeEmpty, setIncludeEmpty] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const fetchEnvStatus = async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/system-backup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'env_status' }),
      });
      const data: EnvStatusResponse = await res.json();
      if (!res.ok || !data.ok) {
        onNotify(data.error || 'Gagal memuat status ENV Vercel.');
        return;
      }
      setStatus(data);
    } catch {
      onNotify('Gagal terhubung ke server untuk cek ENV.');
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/system-backup', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'env_status' }),
        });
        const data: EnvStatusResponse = await res.json();
        if (!cancelled && res.ok && data.ok) {
          setStatus(data);
        }
      } catch {
        // Silent on initial mount; user can click Cek Ulang
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleDownloadEnv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmPassword.trim()) {
      onNotify('Masukkan password Maintenance untuk konfirmasi unduh ENV.');
      return;
    }

    setDownloading(true);
    try {
      const res = await fetch('/api/system-backup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'export_env',
          confirmPassword: confirmPassword.trim(),
          format,
          includeEmpty,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => null);
        onNotify(err?.error || 'Gagal mengunduh backup ENV.');
        return;
      }

      const headerName = res.headers.get('X-Export-Filename');
      const disp = res.headers.get('Content-Disposition') || '';
      const dispMatch = disp.match(/filename="([^"]+)"/);
      const dateTag = new Date().toISOString().slice(0, 10);
      const ext = FORMAT_OPTIONS.find((f) => f.value === format)?.ext || '.env';
      const filename = headerName || dispMatch?.[1] || `secretfess-env-${dateTag}${ext}`;

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);

      setConfirmPassword('');
      onNotify(`Backup ENV (${filename}) berhasil diunduh.`);
    } catch {
      onNotify('Gagal mengunduh backup ENV dari server.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#800020]/10 text-[#800020] flex items-center justify-center shrink-0">
            <KeyRound size={18} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Backup Environment Variables (Vercel)
              </h3>
              {status && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {status.configuredCount}/{status.totalKeys} terisi ({status.environment})
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Unduh seluruh variabel aplikasi aktif dari runtime Vercel untuk migrasi VPS atau arsip darurat. Mendukung konversi otomatis ke format <code>.env</code>, Docker YAML, PM2, dan JSON.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchEnvStatus}
          disabled={loadingStatus}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
        >
          <RefreshCw size={13} className={loadingStatus ? 'animate-spin' : ''} />
          <span>Cek Ulang</span>
        </button>
      </div>

      {/* Collapsible status list (keys only, zero secret values displayed) */}
      {status && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowList((v) => !v)}
            className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-700 hover:bg-slate-100/80 transition-colors"
          >
            <span>
              Rincian Status Variabel ({status.configuredCount} aktif, {status.totalKeys - status.configuredCount} kosong, region {status.region})
            </span>
            {showList ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>

          {showList && (
            <div className="px-3.5 pb-3.5 pt-1 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-3">
              {status.groups.map((grp) => (
                <div key={grp.group} className="bg-white rounded-lg border border-slate-200/80 p-3 space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    {grp.group}
                  </div>
                  <div className="space-y-1">
                    {grp.items.map((item) => (
                      <div key={item.key} className="flex items-center justify-between gap-2 text-[11px]">
                        <code className="text-slate-800 font-mono truncate">{item.key}</code>
                        {item.configured ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold shrink-0">
                            <CheckCircle2 size={12} />
                            <span>{item.length} kar</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-400 shrink-0">
                            <CircleDashed size={12} />
                            <span>Kosong</span>
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Export Form with Step-up Password Confirmation */}
      <form onSubmit={handleDownloadEnv} className="space-y-3 pt-1">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700">
              Format File Output
            </label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as ExportFormat)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#800020]/25 focus:border-[#800020]"
            >
              {FORMAT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700">
              Konfirmasi Password Maintenance
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Masukkan ulang password maintenance"
                autoComplete="current-password"
                className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#800020]/25 focus:border-[#800020]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label="Tampilkan atau sembunyikan password"
              >
                {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeEmpty}
              onChange={(e) => setIncludeEmpty(e.target.checked)}
              className="rounded border-slate-300 text-[#800020] focus:ring-[#800020]"
            />
            <span>Sertakan variabel yang masih kosong sebagai template</span>
          </label>

          <button
            type="submit"
            disabled={downloading || !confirmPassword.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#800020] text-white text-xs font-bold hover:bg-[#66001A] disabled:opacity-40 transition-colors"
          >
            {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            <span>Download Backup ENV</span>
          </button>
        </div>

        <div className="flex items-start gap-2 rounded-xl bg-amber-50/80 border border-amber-200/80 px-3 py-2 text-[11px] text-amber-800">
          <ShieldAlert size={14} className="shrink-0 mt-0.5 text-amber-700" />
          <span>
            File hasil unduhan berisi kredensial produksi (token Telegram, Instagram, dan password admin). Simpan di tempat aman, jangan pernah commit ke Git atau kirim ke grup publik.
          </span>
        </div>
      </form>
    </div>
  );
};
