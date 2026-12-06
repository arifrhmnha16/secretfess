import React, { useEffect, useState } from 'react';
import {
  Rocket,
  RefreshCw,
  CloudDownload,
  CloudUpload,
  Loader2,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertTriangle,
  GitBranch,
} from 'lucide-react';

interface DeployStatusResponse {
  ok: boolean;
  isVps: boolean;
  region: string;
  environment: string;
  gitCommit: string | null;
  gitMessage: string | null;
  gitDate: string | null;
  distMeta: { commit?: string; shortCommit?: string; builtAt?: string } | null;
  hasVercelDeployHook: boolean;
  vercelFallbackUrl: string | null;
  error?: string;
}

interface DeployControlCardProps {
  onNotify: (msg: string) => void;
}

export const DeployControlCard: React.FC<DeployControlCardProps> = ({ onNotify }) => {
  const [status, setStatus] = useState<DeployStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busyAction, setBusyAction] = useState<'deploy_vps' | 'sync_env_from_vercel' | 'deploy_vercel' | null>(null);
  const [lastResult, setLastResult] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshStatus = async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/system-backup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'deploy_status' }),
      });
      const data: DeployStatusResponse = await res.json();
      if (res.ok && data.ok) {
        setStatus(data);
      } else {
        onNotify(data.error || 'Gagal memuat status deploy.');
      }
    } catch {
      onNotify('Gagal terhubung ke server untuk status deploy.');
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
          body: JSON.stringify({ action: 'deploy_status' }),
        });
        const data: DeployStatusResponse = await res.json();
        if (!cancelled && res.ok && data.ok) {
          setStatus(data);
        }
      } catch {
        // Silent initial mount
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const runAction = async (action: 'deploy_vps' | 'sync_env_from_vercel' | 'deploy_vercel') => {
    if (!confirmPassword.trim()) {
      onNotify('Masukkan konfirmasi password Maintenance terlebih dahulu.');
      return;
    }

    const confirmText =
      action === 'deploy_vps'
        ? 'Tarik kode main + build dist-prod terbaru ke VPS lalu restart secretfess.service? (Failover Vercel menjaga situs tetap online selama 2 detik restart.)'
        : action === 'sync_env_from_vercel'
          ? 'Tarik seluruh variabel ENV aktif dari Vercel ke /var/www/secretfess/.env di VPS dan restart service jika ada perubahan?'
          : 'Picu build ulang (Redeploy) di Vercel Production sekarang?';

    if (!window.confirm(confirmText)) return;

    setBusyAction(action);
    setLastResult(null);

    try {
      const res = await fetch('/api/system-backup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          confirmPassword: confirmPassword.trim(),
        }),
      });
      const data = await res.json().catch(() => null);

      if (!res.ok || !data?.ok) {
        const errMsg = data?.error || `Aksi gagal (HTTP ${res.status}).`;
        setLastResult({ ok: false, text: errMsg });
        onNotify(errMsg);
        return;
      }

      setConfirmPassword('');

      if (action === 'deploy_vps') {
        const summary = `Deploy VPS selesai (${data.commit}: ${data.message}). ${data.distNote} Service sedang restart (~3 detik).`;
        setLastResult({ ok: true, text: summary });
        onNotify('Deploy ke VPS berhasil. Service sedang restart.');
        setTimeout(() => {
          void refreshStatus();
        }, 4000);
      } else if (action === 'sync_env_from_vercel') {
        const changedParts: string[] = [];
        if (Array.isArray(data.addedKeys) && data.addedKeys.length > 0) {
          changedParts.push(`Baru: ${data.addedKeys.join(', ')}`);
        }
        if (Array.isArray(data.updatedKeys) && data.updatedKeys.length > 0) {
          changedParts.push(`Diubah: ${data.updatedKeys.join(', ')}`);
        }
        const detail = changedParts.length > 0 ? ` (${changedParts.join(' | ')})` : '';
        const summary = `${data.message}${detail}`;
        setLastResult({ ok: true, text: summary });
        onNotify(data.message);
        if (data.restarting) {
          setTimeout(() => {
            void refreshStatus();
          }, 4000);
        }
      } else {
        const summary = `${data.message}${data.jobId ? ` (Job ID: ${data.jobId})` : ''}`;
        setLastResult({ ok: true, text: summary });
        onNotify(summary);
      }
    } catch {
      const msg = 'Koneksi terputus saat menjalankan aksi deploy/sync.';
      setLastResult({ ok: false, text: msg });
      onNotify(msg);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#800020]/10 text-[#800020] flex items-center justify-center shrink-0">
            <Rocket size={18} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Deploy & Sinkronisasi Server (VPS + Vercel)
              </h3>
              {status && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                    status.isVps
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-700 border-amber-200'
                  }`}
                >
                  {status.isVps ? `Aktif di VPS (${status.region})` : `Mode Fallback Vercel (${status.region})`}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Perbarui kode dan hasil build frontend ke VPS dari GitHub (<code>main</code> + <code>dist-prod</code>), sinkronkan ENV terbaru langsung dari Vercel ke VPS, atau picu redeploy Vercel dalam 1 klik.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={refreshStatus}
          disabled={loadingStatus}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
        >
          <RefreshCw size={13} className={loadingStatus ? 'animate-spin' : ''} />
          <span>Muat Ulang</span>
        </button>
      </div>

      {/* Current VPS Commit & Dist Metadata */}
      {status && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
              <GitBranch size={12} />
              <span>Versi Kode Aktif</span>
            </div>
            <div className="font-mono font-bold text-slate-900 mt-0.5 truncate">
              {status.gitCommit ? `${status.gitCommit} - ${status.gitMessage}` : 'Terdeteksi di mode VPS'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <div className="text-[11px] font-semibold text-slate-500">
              Build Frontend & Hook Vercel
            </div>
            <div className="font-semibold text-slate-800 mt-0.5 truncate">
              {status.distMeta?.shortCommit
                ? `dist-prod ${status.distMeta.shortCommit}`
                : 'dist lokal VPS'}{' '}
              / Deploy Hook: {status.hasVercelDeployHook ? 'Aktif' : 'Belum diset'}
            </div>
          </div>
        </div>
      )}

      {/* Step-up Password Input */}
      <div className="space-y-1 max-w-md">
        <label className="block text-xs font-semibold text-slate-700">
          Konfirmasi Password Maintenance
        </label>
        <div className="relative">
          <input
            type={showPassword ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Masukkan ulang password maintenance untuk aksi deploy"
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

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={busyAction !== null || !confirmPassword.trim() || status?.isVps === false}
          onClick={() => runAction('deploy_vps')}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#800020] text-white text-xs font-bold hover:bg-[#66001A] disabled:opacity-40 transition-colors"
        >
          {busyAction === 'deploy_vps' ? <Loader2 size={14} className="animate-spin" /> : <Rocket size={14} />}
          <span>Deploy Update ke VPS</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null || !confirmPassword.trim() || status?.isVps === false}
          onClick={() => runAction('sync_env_from_vercel')}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-40 transition-colors"
        >
          {busyAction === 'sync_env_from_vercel' ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <CloudDownload size={14} />
          )}
          <span>Sync ENV dari Vercel ke VPS</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null || !confirmPassword.trim() || !status?.hasVercelDeployHook}
          onClick={() => runAction('deploy_vercel')}
          title={status?.hasVercelDeployHook ? 'Picu build ulang Vercel' : 'Set VERCEL_DEPLOY_HOOK_URL terlebih dahulu'}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-bold hover:bg-slate-50 disabled:opacity-40 transition-colors"
        >
          {busyAction === 'deploy_vercel' ? <Loader2 size={14} className="animate-spin" /> : <CloudUpload size={14} />}
          <span>Redeploy Vercel</span>
        </button>
      </div>

      {lastResult && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
            lastResult.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {lastResult.ok ? (
            <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-emerald-600" />
          ) : (
            <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-600" />
          )}
          <span>{lastResult.text}</span>
        </div>
      )}
    </div>
  );
};
