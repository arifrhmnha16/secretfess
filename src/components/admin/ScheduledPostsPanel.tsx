import React, { useState, useEffect, useRef } from 'react';
import {
  CalendarClock,
  Upload,
  Trash2,
  Send,
  Loader2,
  Film,
  Image as ImageIcon,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Clock,
  Plus,
} from 'lucide-react';
import { cloudinaryService } from '../../services/cloudinary';

interface MediaItem {
  url: string;
  mediaType: 'IMAGE' | 'VIDEO';
  thumbUrl?: string;
}

interface ScheduledPost {
  id: string;
  caption: string;
  mediaItems: MediaItem[];
  scheduledAt: string;
  status: 'SCHEDULED' | 'PUBLISHING' | 'POSTED' | 'FAILED';
  igMediaId?: string;
  errorMessage?: string;
  createdAt: string;
  postedAt?: string;
}

interface ScheduledPostsPanelProps {
  adminTokenKey: string;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

function getDefaultLocalDateTime(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000); // +1 hour
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatWib(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d) + ' WIB';
  } catch {
    return iso;
  }
}

function summarizeMedia(items: MediaItem[]): string {
  const photos = items.filter((i) => i.mediaType !== 'VIDEO').length;
  const videos = items.filter((i) => i.mediaType === 'VIDEO').length;
  if (items.length === 1 && videos === 1) return '1 Video (Reels)';
  if (items.length === 1 && photos === 1) return '1 Foto';
  const parts: string[] = [];
  if (photos > 0) parts.push(`${photos} Foto`);
  if (videos > 0) parts.push(`${videos} Video`);
  return `Carousel (${parts.join(' + ')})`;
}

export const ScheduledPostsPanel: React.FC<ScheduledPostsPanelProps> = ({
  adminTokenKey,
  onNotify,
}) => {
  const [posts, setPosts] = useState<ScheduledPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'SCHEDULED' | 'POSTED' | 'FAILED'>('ALL');

  // Composer states
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [caption, setCaption] = useState('');
  const [scheduledLocal, setScheduledLocal] = useState(getDefaultLocalDateTime);
  const [submitting, setSubmitting] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const getToken = () => sessionStorage.getItem(adminTokenKey) || '';

  const loadPosts = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/scheduled-posts', {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const data = await res.json();
      if (data.ok && Array.isArray(data.posts)) {
        setPosts(data.posts);
      } else {
        onNotify('error', data.error || 'Gagal memuat jadwal IG.');
      }
    } catch {
      onNotify('error', 'Gagal terhubung ke server jadwal.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPosts();
  }, []);

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const remaining = 10 - mediaItems.length;
    if (remaining <= 0) {
      onNotify('error', 'Maksimal 10 slide per postingan Instagram.');
      return;
    }

    const toUpload = files.slice(0, remaining);
    setUploadingMedia(true);
    try {
      const uploaded: MediaItem[] = [];
      for (const file of toUpload) {
        if (file.size > 95 * 1024 * 1024) {
          onNotify('error', `File "${file.name}" melebihi 95MB.`);
          continue;
        }
        const res = await cloudinaryService.uploadMedia(file);
        if (res) uploaded.push(res);
      }
      if (uploaded.length > 0) {
        setMediaItems((prev) => [...prev, ...uploaded]);
        onNotify('success', `${uploaded.length} media berhasil diupload.`);
      }
    } catch (err: any) {
      onNotify('error', err?.message || 'Gagal upload media ke Cloudinary.');
    } finally {
      setUploadingMedia(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const moveMedia = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= mediaItems.length) return;
    setMediaItems((prev) => {
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
  };

  const removeMedia = (idx: number) => {
    setMediaItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleCreatePost = async (postNow: boolean) => {
    if (mediaItems.length === 0) {
      onNotify('error', 'Upload minimal 1 foto atau video dulu.');
      return;
    }
    if (!postNow && !scheduledLocal) {
      onNotify('error', 'Pilih tanggal & jam tayang dulu.');
      return;
    }

    setSubmitting(true);
    try {
      const scheduledIso = postNow
        ? new Date().toISOString()
        : new Date(scheduledLocal).toISOString();

      const res = await fetch('/api/scheduled-posts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          caption,
          mediaItems,
          scheduledAt: scheduledIso,
          postNow,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onNotify('error', data.error || 'Gagal menyimpan/memposting jadwal.');
      } else {
        onNotify(
          'success',
          postNow
            ? 'Berhasil diposting ke Instagram!'
            : 'Jadwal tersimpan & notifikasi dikirim ke Telegram!'
        );
        setMediaItems([]);
        setCaption('');
        setScheduledLocal(getDefaultLocalDateTime());
        await loadPosts();
      }
    } catch {
      onNotify('error', 'Gagal mengirim request ke server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublishNow = async (id: string) => {
    setActionId(id);
    try {
      const res = await fetch('/api/scheduled-posts', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ id, action: 'publish_now' }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onNotify('error', data.error || 'Gagal publish ke Instagram.');
      } else {
        onNotify('success', `Jadwal ${id} berhasil tayang di Instagram!`);
      }
      await loadPosts();
    } catch {
      onNotify('error', 'Gagal mempublish jadwal.');
    } finally {
      setActionId(null);
    }
  };

  const handleDeletePost = async (id: string) => {
    if (!window.confirm(`Hapus jadwal ${id}?`)) return;
    setActionId(id);
    try {
      const res = await fetch(`/api/scheduled-posts?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const data = await res.json();
      if (data.ok) {
        setPosts((prev) => prev.filter((p) => p.id !== id));
        onNotify('success', `Jadwal ${id} dihapus.`);
      } else {
        onNotify('error', data.error || 'Gagal menghapus jadwal.');
      }
    } catch {
      onNotify('error', 'Gagal menghapus jadwal.');
    } finally {
      setActionId(null);
    }
  };

  const filteredPosts = posts.filter((p) => {
    if (filterStatus === 'ALL') return true;
    return p.status === filterStatus;
  });

  return (
    <div className="space-y-6">
      {/* Info Banner */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#800020]/10 text-[#800020] flex items-center justify-center shrink-0">
            <CalendarClock size={18} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Postingan Custom & Jadwal Instagram
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dukung <strong>1 Foto</strong>, <strong>1 Video (Reels)</strong>, atau <strong>Carousel Campuran Foto + Video</strong> (maks 10 slide). Kelola juga dari Telegram via <code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-mono">/jadwal</code>.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadPosts}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 self-start sm:self-auto"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          <span>Muat Ulang</span>
        </button>
      </div>

      {/* Composer Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Buat Postingan / Jadwal Baru</h3>
          <span className="text-xs font-mono font-semibold text-slate-500">
            {mediaItems.length} / 10 slide
          </span>
        </div>

        {/* Media Upload Area */}
        <div className="space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*"
            multiple
            onChange={handleFilesSelected}
            className="hidden"
          />

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
            {mediaItems.map((item, idx) => (
              <div
                key={`${item.url}-${idx}`}
                className="relative group rounded-xl overflow-hidden border border-slate-200 bg-slate-100 aspect-square"
              >
                <img
                  src={item.thumbUrl || item.url}
                  alt={`Slide ${idx + 1}`}
                  className="w-full h-full object-cover"
                />
                <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-bold flex items-center gap-1">
                  {item.mediaType === 'VIDEO' ? <Film size={10} /> : <ImageIcon size={10} />}
                  <span>#{idx + 1}</span>
                </div>
                <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1">
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => moveMedia(idx, -1)}
                      disabled={idx === 0}
                      className="p-1 rounded-md bg-black/70 text-white disabled:opacity-30 hover:bg-black"
                      title="Geser kiri"
                    >
                      <ArrowLeft size={11} />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveMedia(idx, 1)}
                      disabled={idx === mediaItems.length - 1}
                      className="p-1 rounded-md bg-black/70 text-white disabled:opacity-30 hover:bg-black"
                      title="Geser kanan"
                    >
                      <ArrowRight size={11} />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeMedia(idx)}
                    className="p-1 rounded-md bg-rose-600/90 text-white hover:bg-rose-700"
                    title="Hapus"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            ))}

            {mediaItems.length < 10 && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingMedia}
                className="aspect-square rounded-xl border-2 border-dashed border-slate-300 hover:border-[#800020] hover:bg-[#800020]/5 flex flex-col items-center justify-center gap-1.5 text-slate-500 hover:text-[#800020] transition-colors p-3 text-center"
              >
                {uploadingMedia ? (
                  <>
                    <Loader2 size={20} className="animate-spin text-[#800020]" />
                    <span className="text-[11px] font-semibold">Mengupload...</span>
                  </>
                ) : (
                  <>
                    {mediaItems.length === 0 ? <Upload size={20} /> : <Plus size={20} />}
                    <span className="text-[11px] font-bold">
                      {mediaItems.length === 0 ? 'Upload Foto / Video' : 'Tambah Slide'}
                    </span>
                    <span className="text-[10px] opacity-75">JPG, PNG, MP4, MOV</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Caption */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-700">Caption Instagram</label>
            <span className="text-[11px] font-mono text-slate-400">{caption.length} / 2200</span>
          </div>
          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            maxLength={2200}
            rows={4}
            placeholder="Tulis caption postingan di sini... (hashtag, pengumuman, info jam buka, dll)"
            className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#800020]/20 focus:border-[#800020]"
          />
        </div>

        {/* Schedule Time + Action Buttons */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 pt-1">
          <div className="space-y-1 flex-1 max-w-xs">
            <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <Clock size={13} className="text-[#800020]" />
              <span>Jadwal Tayang (WIB)</span>
            </label>
            <input
              type="datetime-local"
              value={scheduledLocal}
              onChange={(e) => setScheduledLocal(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#800020]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={submitting || uploadingMedia || mediaItems.length === 0}
              onClick={() => handleCreatePost(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#800020] text-white text-xs font-bold hover:bg-[#66001A] disabled:opacity-40 transition-colors"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <CalendarClock size={14} />}
              <span>Simpan Jadwal</span>
            </button>

            <button
              type="button"
              disabled={submitting || uploadingMedia || mediaItems.length === 0}
              onClick={() => handleCreatePost(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-40 transition-colors"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
              <span>Post Sekarang</span>
            </button>
          </div>
        </div>
      </div>

      {/* Scheduled Posts List */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">
            Daftar Jadwal & Riwayat ({filteredPosts.length})
          </h3>
          <div className="flex items-center gap-1.5 flex-wrap">
            {([
              { id: 'ALL', label: 'Semua' },
              { id: 'SCHEDULED', label: 'Menunggu' },
              { id: 'POSTED', label: 'Tayang' },
              { id: 'FAILED', label: 'Gagal' },
            ] as const).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterStatus(f.id)}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                  filterStatus === f.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
            <Loader2 size={16} className="animate-spin text-[#800020]" />
            <span>Memuat jadwal...</span>
          </div>
        ) : filteredPosts.length === 0 ? (
          <div className="py-10 text-center text-xs font-medium text-slate-400">
            Belum ada postingan di kategori ini.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredPosts.map((post) => {
              const busy = actionId === post.id;
              return (
                <div
                  key={post.id}
                  className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row gap-4"
                >
                  {/* Thumbnail Strip */}
                  <div className="flex items-center gap-1.5 shrink-0 overflow-x-auto">
                    {(post.mediaItems || []).slice(0, 3).map((m, idx) => (
                      <div
                        key={idx}
                        className="relative w-16 h-16 rounded-lg overflow-hidden border border-slate-200 bg-slate-200 shrink-0"
                      >
                        <img
                          src={m.thumbUrl || m.url}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                        {m.mediaType === 'VIDEO' && (
                          <span className="absolute bottom-1 right-1 p-0.5 rounded bg-black/75 text-white">
                            <Film size={9} />
                          </span>
                        )}
                      </div>
                    ))}
                    {(post.mediaItems || []).length > 3 && (
                      <span className="text-[11px] font-bold text-slate-500 px-1">
                        +{post.mediaItems.length - 3}
                      </span>
                    )}
                  </div>

                  {/* Content & Status */}
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono font-bold text-[#800020]">{post.id}</span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-700">
                        {summarizeMedia(post.mediaItems || [])}
                      </span>
                      {post.status === 'POSTED' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                          <CheckCircle2 size={11} /> Tayang
                        </span>
                      )}
                      {post.status === 'SCHEDULED' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                          <Clock size={11} /> Menunggu
                        </span>
                      )}
                      {post.status === 'PUBLISHING' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                          <Loader2 size={11} className="animate-spin" /> Memproses
                        </span>
                      )}
                      {post.status === 'FAILED' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800">
                          <AlertCircle size={11} /> Gagal
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-700 line-clamp-2 whitespace-pre-line">
                      {post.caption || <span className="italic text-slate-400">(Tanpa caption)</span>}
                    </p>

                    <div className="text-[11px] font-semibold text-slate-500">
                      {post.status === 'POSTED' && post.postedAt
                        ? `Tayang: ${formatWib(post.postedAt)}`
                        : `Jadwal: ${formatWib(post.scheduledAt)}`}
                    </div>

                    {post.errorMessage && (
                      <p className="text-[11px] font-semibold text-rose-600 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200">
                        {post.errorMessage}
                      </p>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      {post.status !== 'POSTED' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handlePublishNow(post.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-40"
                        >
                          {busy ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                          <span>Post Sekarang</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeletePost(post.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 size={13} />
                        <span>Hapus</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
