import React, { useRef, useState } from 'react';
import { Download, Send, Upload, Loader2, HardDrive } from 'lucide-react';

interface DatabaseBackupCardProps {
  adminTokenKey: string;
  onNotify: (msg: string) => void;
}

export const DatabaseBackupCard: React.FC<DatabaseBackupCardProps> = ({
  adminTokenKey,
  onNotify,
}) => {
  const [busyAction, setBusyAction] = useState<'download' | 'telegram' | 'restore' | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const getToken = () => sessionStorage.getItem(adminTokenKey) || '';

  const handleDownloadBackup = async () => {
    setBusyAction('download');
    try {
      const res = await fetch('/api/system-backup', {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        onNotify(err?.error || 'Gagal mengunduh backup.');
        return;
      }
      const blob = await res.blob();
      const dateTag = new Date().toISOString().slice(0, 10);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `secretfess-backup-${dateTag}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(`Backup secretfess-backup-${dateTag}.json berhasil diunduh!`);
    } catch {
      onNotify('Gagal terhubung ke server backup.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendToTelegram = async () => {
    setBusyAction('telegram');
    try {
      const res = await fetch('/api/system-backup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ action: 'send_telegram' }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onNotify(data.error || 'Gagal kirim backup ke Telegram.');
      } else {
        onNotify(`Backup ${data.filename} terkirim ke grup Telegram!`);
      }
    } catch {
      onNotify('Gagal mengirim backup ke Telegram.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const confirmed = window.confirm(
      `Restore database dari "${file.name}"?\nData akan di-merge aman (tidak menghapus dokumen yang tidak ada di file backup).`
    );
    if (!confirmed) {
      if (fileRef.current) fileRef.current.value = '';
      return;
    }

    setBusyAction('restore');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);

      const res = await fetch('/api/system-backup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ action: 'restore', backup: parsed }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onNotify(data.error || 'Gagal restore database.');
      } else {
        const c = data.restoredCounts || {};
        onNotify(
          `Restore berhasil! (${c.submissions || 0} pesan, ${c.settings || 0} setting, ${c.scheduled_posts || 0} jadwal IG)`
        );
      }
    } catch {
      onNotify('File JSON backup tidak valid atau gagal diproses.');
    } finally {
      setBusyAction(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-[#800020]/10 text-[#800020] flex items-center justify-center shrink-0">
          <HardDrive size={18} />
        </div>
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Backup & Restore Database (Siap Migrasi VPS)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Export seluruh koleksi Firestore (<code>submissions</code>, <code>settings</code>, <code>scheduled_posts</code>) ke file JSON untuk arsip lokal, kirim ke Telegram, atau restore saat pindah server/VPS. Auto-backup mingguan juga aktif setiap Minggu 03:00 WIB ke Telegram.
          </p>
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        onChange={handleRestoreFile}
        className="hidden"
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={handleDownloadBackup}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#800020] text-white text-xs font-bold hover:bg-[#66001A] disabled:opacity-40 transition-colors"
        >
          {busyAction === 'download' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
          <span>Download Backup (.json)</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={handleSendToTelegram}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 disabled:opacity-40 transition-colors"
        >
          {busyAction === 'telegram' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          <span>Kirim Backup ke Telegram</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-bold hover:bg-slate-50 disabled:opacity-40 transition-colors"
        >
          {busyAction === 'restore' ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          <span>Restore dari File (.json)</span>
        </button>
      </div>
    </div>
  );
};
