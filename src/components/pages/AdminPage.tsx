import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  CheckCircle2,
  SlidersHorizontal,
  LogOut,
  RefreshCw,
  Search,
  Eye,
  Trash2,
  ExternalLink,
  XCircle,
  Lock,
  Loader2,
  Music,
  Mail,
  Home,
  Power,
  Send,
  ShieldCheck,
  Database,
  Server,
  AlertTriangle,
  Activity,
  CalendarClock
} from 'lucide-react';
import { submissionService, type LiveSessionStatus } from '../../services/firebase';
import type { Submission, SubmissionStatus } from '../../types';
import { LiveCardPreview } from '../common/LiveCardPreview';
import { ScheduledPostsPanel } from '../admin/ScheduledPostsPanel';
import { DatabaseBackupCard } from '../admin/DatabaseBackupCard';
import { EnvBackupCard } from '../admin/EnvBackupCard';
import { DeployControlCard } from '../admin/DeployControlCard';
import { getSafeInstagramUrl, isValidInstagramUrl } from '../../utils/url';

const ADMIN_TOKEN_KEY = 'secretfess_admin_token';

type AdminRole = 'admin' | 'maintenance';
type AdminNavTab = 'overview' | 'menfess' | 'songfess' | 'schedule' | 'settings' | 'health';

interface SystemHealthReport {
  checkedAt: string;
  database: {
    status: 'healthy' | 'degraded' | 'error';
    latencyMs: number;
    projectId: string;
    totalDocs?: number;
    breakdown?: { pending: number; posted: number; rejected: number };
    error?: string;
  };
  server: {
    status: 'healthy' | 'degraded' | 'error';
    mode: string;
    runtime: {
      nodeVersion: string;
      platform: string;
      region: string;
      environment: string;
      uptimeSec: number;
      memoryMb: { rss: number; heapUsed: number; heapTotal: number };
    };
    vps: {
      configured: boolean;
      url?: string;
      httpStatus?: number;
      latencyMs?: number;
      ok?: boolean;
      message?: string;
      error?: string;
    };
  };
  integrations: {
    telegram: {
      status: string;
      latencyMs?: number;
      botUsername?: string;
      webhookUrl?: string;
      pendingUpdates?: number;
      lastError?: string | null;
      error?: string;
    };
    instagram: {
      status: string;
      latencyMs?: number;
      username?: string;
      error?: string;
    };
    cloudinary: {
      status: string;
      cloudName: string;
    };
  };
  security: {
    score: number;
    checks: Array<{
      id: string;
      title: string;
      severity: 'pass' | 'warn' | 'critical';
      detail: string;
      fix?: string;
    }>;
  };
}

interface AdminPageProps {
  onBackToHome: () => void;
  onSessionUpdated?: () => void;
}

export const AdminPage: React.FC<AdminPageProps> = ({ onBackToHome, onSessionUpdated }) => {
  const [authChecking, setAuthChecking] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [userRole, setUserRole] = useState<AdminRole>('admin');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [authError, setAuthError] = useState('');
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutUntil, setLockoutUntil] = useState<number>(0);

  const [activeNav, setActiveNav] = useState<AdminNavTab>('overview');
  const [healthReport, setHealthReport] = useState<SystemHealthReport | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [sessionData, setSessionData] = useState<LiveSessionStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatingSession, setUpdatingSession] = useState(false);
  const [filterStatus, setFilterStatus] = useState<SubmissionStatus | 'ALL'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [previewItem, setPreviewItem] = useState<Submission | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Modals
  const [postedModalItem, setPostedModalItem] = useState<Submission | null>(null);
  const [instagramUrl, setInstagramUrl] = useState('');
  const [rejectModalItem, setRejectModalItem] = useState<Submission | null>(null);
  const [rejectReason, setRejectReason] = useState('Melanggar aturan komunitas (SARA / Bullying / Privasi).');

  // Session settings form
  const [sessionNumber, setSessionNumber] = useState<number>(1);
  const [quotaTotal, setQuotaTotal] = useState<number>(50);
  const [openTime, setOpenTime] = useState<string>('18:00');
  const [closeTime, setCloseTime] = useState<string>('23:00');
  const [savingSettings, setSavingSettings] = useState(false);

  const parseOperatingHours = (raw?: string) => {
    const matches = (raw || '').match(/(\d{1,2}:\d{2})/g);
    if (matches && matches.length >= 2) {
      return {
        start: matches[0].padStart(5, '0'),
        end: matches[1].padStart(5, '0')
      };
    }
    return { start: '18:00', end: '23:00' };
  };

  const [confirmModal, setConfirmModal] = useState<{
    title: string;
    message: string;
    confirmLabel?: string;
    isDestructive?: boolean;
    onConfirm: () => void;
  } | null>(null);

  const isLiveDb = submissionService.isLiveFirebase();

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Verify existing HttpOnly session cookie on mount via server-side API (no token stored in JS storage)
  useEffect(() => {
    const verifySession = async () => {
      // Remove any legacy token previously stored in sessionStorage
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      try {
        const res = await fetch('/api/admin-auth', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'verify' })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          setIsAuthenticated(true);
          setUserRole(data.role === 'maintenance' ? 'maintenance' : 'admin');
        }
      } catch {
        // unauthenticated
      } finally {
        setAuthChecking(false);
      }
    };

    verifySession();
  }, []);

  const loadSubmissions = async () => {
    setLoading(true);
    try {
      const data = await submissionService.getAllSubmissions();
      setSubmissions(data);
    } catch (err) {
      console.error('Failed to load submissions:', err);
    } finally {
      setLoading(false);
    }
  };

  const loadSession = async (syncForm = false) => {
    try {
      const s = await submissionService.getSessionStatus();
      setSessionData(s);
      if (syncForm) {
        setSessionNumber(s.sessionNumber || 1);
        setQuotaTotal(s.quotaTotal || 50);
        const parsed = parseOperatingHours(s.operatingHours);
        setOpenTime(parsed.start);
        setCloseTime(parsed.end);
      }
    } catch (err) {
      console.warn('Failed to load session:', err);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    loadSubmissions();
    loadSession(true);

    const timer = setInterval(() => {
      loadSubmissions();
      loadSession(false);
    }, 20000);
    return () => clearInterval(timer);
  }, [isAuthenticated]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (Date.now() < lockoutUntil) {
      const waitSec = Math.ceil((lockoutUntil - Date.now()) / 1000);
      setAuthError(`Terlalu banyak percobaan. Coba lagi dalam ${waitSec} detik.`);
      return;
    }

    setLoginLoading(true);
    setAuthError('');
    try {
      const res = await fetch('/api/admin-auth', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'login',
          password,
          ...(totpCode.trim() ? { totpCode: totpCode.trim() } : {})
        })
      });
      const data = await res.json();

      if (res.ok && data.ok) {
        const role: AdminRole = data.role === 'maintenance' ? 'maintenance' : 'admin';
        setUserRole(role);
        setIsAuthenticated(true);
        if (role === 'maintenance') setActiveNav('health');
        setPassword('');
        setTotpCode('');
        setMfaRequired(false);
        setFailedAttempts(0);
      } else {
        if (data.mfaRequired) {
          setMfaRequired(true);
          setAuthError(data.error || 'Masukkan kode MFA 6 digit dari Authenticator.');
        } else {
          const nextCount = failedAttempts + 1;
          setFailedAttempts(nextCount);
          if (nextCount >= 5) {
            setLockoutUntil(Date.now() + 60000);
            setAuthError('Akses dikunci 60 detik karena 5x salah kata sandi.');
          } else {
            setAuthError(data.error || `Kata sandi salah (${nextCount}/5).`);
          }
        }
      }
    } catch {
      setAuthError('Gagal terhubung ke server autentikasi. Pastikan berjalan di Vercel / server aktif.');
    } finally {
      setLoginLoading(false);
    }
  };

  const loadSystemHealth = async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const res = await fetch('/api/system-health', {
        credentials: 'include'
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setHealthReport(data);
      } else {
        setHealthError(data.error || 'Gagal memuat laporan kesehatan sistem.');
      }
    } catch {
      setHealthError('Endpoint /api/system-health tidak dapat dijangkau.');
    } finally {
      setHealthLoading(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated && userRole === 'maintenance' && activeNav === 'health' && !healthReport) {
      loadSystemHealth();
    }
  }, [isAuthenticated, userRole, activeNav]);

  const handleLogout = async () => {
    try {
      await fetch('/api/admin-auth', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' })
      });
    } catch {
      // ignore network error on logout
    }
    setIsAuthenticated(false);
    setUserRole('admin');
    setHealthReport(null);
    setSubmissions([]);
    setTotpCode('');
    setMfaRequired(false);
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    // Clear cached moderation queue from localStorage so unposted/rejected items never linger on shared devices
    submissionService.clearLocalCache();
  };

  const handleUpdateStatus = async (
    id: string,
    status: SubmissionStatus,
    note?: string,
    igUrl?: string
  ) => {
    const target = submissions.find((s) => s.id === id);
    const trackingCode = target?.trackingCode || id;

    setSubmissions((prev) =>
      prev.map((s) =>
        s.id === id
          ? {
              ...s,
              status,
              statusNote: note !== undefined ? note : s.statusNote,
              instagramPostUrl: igUrl !== undefined ? igUrl : s.instagramPostUrl
            }
          : s
      )
    );

    showToast(`#${trackingCode} diperbarui ke ${status}`);
    await submissionService.updateSubmissionStatus(id, status, note, igUrl);
    await loadSubmissions();
    await loadSession();
  };

  const handleDelete = (id: string, code: string) => {
    setConfirmModal({
      title: 'Hapus Pesan?',
      message: `Pesan #${code} akan dihapus permanen dari database.`,
      confirmLabel: 'Hapus',
      isDestructive: true,
      onConfirm: async () => {
        setSubmissions((prev) => prev.filter((s) => s.id !== id));
        showToast(`#${code} berhasil dihapus.`);
        await submissionService.deleteSubmission(id);
        await loadSubmissions();
        await loadSession();
        if (previewItem?.id === id) setPreviewItem(null);
      }
    });
  };

  const handleToggleSongfess = async () => {
    if (!sessionData) return;
    setUpdatingSession(true);
    try {
      const nextOpen = !sessionData.isOpen;
      await submissionService.updateSessionConfig({ isOpen: nextOpen });
      await loadSession();
      onSessionUpdated?.();
      showToast(`Sesi Songfess sekarang ${nextOpen ? 'DIBUKA' : 'DITUTUP'}.`);
    } finally {
      setUpdatingSession(false);
    }
  };

  const handleToggleMenfess = async () => {
    if (!sessionData) return;
    setUpdatingSession(true);
    try {
      const currentlyOpen = sessionData.isMenfessOpen !== false;
      const nextOpen = !currentlyOpen;
      await submissionService.updateSessionConfig({ isMenfessOpen: nextOpen });
      await loadSession();
      onSessionUpdated?.();
      showToast(`Pengiriman Menfess sekarang ${nextOpen ? 'DIBUKA' : 'DITUTUP'}.`);
    } finally {
      setUpdatingSession(false);
    }
  };

  const handleToggleMenfessToFrom = async () => {
    if (!sessionData) return;
    setUpdatingSession(true);
    try {
      const currentlyAllowed = sessionData.showMenfessToFrom !== false;
      const nextAllowed = !currentlyAllowed;
      await submissionService.updateSessionConfig({ showMenfessToFrom: nextAllowed });
      await loadSession();
      onSessionUpdated?.();
      showToast(
        nextAllowed
          ? 'Opsi opsional "Untuk & Dari" di form Menfess sekarang AKTIF untuk publik.'
          : 'Opsi "Untuk & Dari" di form Menfess sekarang DIMATIKAN (semua langsung pesan).'
      );
    } finally {
      setUpdatingSession(false);
    }
  };

  const handleSaveSessionSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const start = openTime || '18:00';
      const end = closeTime || '23:00';
      const savedHours = `${start} – ${end} WIB`;
      const ok = await submissionService.updateSessionConfig({
        sessionNumber: Math.max(1, Number(sessionNumber) || 1),
        quotaTotal: Math.max(1, Number(quotaTotal) || 50),
        operatingHours: savedHours
      });
      await loadSession(true);
      onSessionUpdated?.();
      showToast(ok ? `Pengaturan sesi tersimpan (${savedHours}).` : 'Gagal menyimpan ke Firestore (cek rules).');
    } finally {
      setSavingSettings(false);
    }
  };

  const counts = {
    all: submissions.length,
    pending: submissions.filter((s) => s.status === 'PENDING').length,
    posted: submissions.filter((s) => s.status === 'POSTED').length,
    rejected: submissions.filter((s) => s.status === 'REJECTED').length,
    menfessPending: submissions.filter((s) => s.type !== 'songfess' && s.status === 'PENDING').length,
    songfessPending: submissions.filter((s) => s.type === 'songfess' && s.status === 'PENDING').length
  };

  const filteredSubmissions = submissions.filter((s) => {
    const matchesType =
      activeNav === 'menfess'
        ? s.type !== 'songfess'
        : activeNav === 'songfess'
          ? s.type === 'songfess'
          : true;
    const matchesStatus = filterStatus === 'ALL' || s.status === filterStatus;
    const term = searchTerm.toLowerCase().trim();
    const matchesSearch =
      !term ||
      s.trackingCode.toLowerCase().includes(term) ||
      s.recipient.toLowerCase().includes(term) ||
      s.senderAlias.toLowerCase().includes(term) ||
      s.message.toLowerCase().includes(term) ||
      Boolean(s.songData?.title?.toLowerCase().includes(term));
    return matchesType && matchesStatus && matchesSearch;
  });

  const getStatusPill = (status: SubmissionStatus) => {
    switch (status) {
      case 'PENDING':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'DESIGNED':
        return 'bg-purple-50 text-purple-700 border-purple-200';
      case 'READY':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'POSTED':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'REJECTED':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  // Checking existing session
  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-6">
        <div className="flex items-center gap-2.5 text-sm font-semibold text-slate-600">
          <Loader2 size={18} className="animate-spin text-[#800020]" />
          <span>Memverifikasi akses admin...</span>
        </div>
      </div>
    );
  }

  // Strict Login Screen (No hardcoded password, no hints)
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-4">
        <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-3">
            <div className="w-12 h-12 rounded-xl bg-[#800020] flex items-center justify-center mx-auto p-2.5">
              <img
                src="/logo/logo-icon-white.png"
                alt="Se.Cretfess Admin"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-slate-900 flex items-center justify-center gap-1.5">
                <Lock size={15} className="text-[#800020]" />
                <span>Admin Se.Cretfess</span>
              </h1>
              <p className="text-xs text-slate-500">
                Area khusus pengurus. Masukkan kata sandi admin untuk masuk.
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Kata Sandi Admin
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan kata sandi"
                autoComplete="current-password"
                autoFocus
                required
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#800020]/20 focus:border-[#800020]"
              />
              {mfaRequired && (
                <div className="pt-2 space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Kode MFA Authenticator (6 Digit)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    autoComplete="one-time-code"
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono tracking-widest text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#800020]/20 focus:border-[#800020]"
                  />
                </div>
              )}
              {authError && (
                <p className="text-xs font-medium text-rose-600 pt-1">{authError}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full py-2.5 px-4 rounded-xl bg-[#800020] hover:bg-[#6a001a] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {loginLoading && <Loader2 size={15} className="animate-spin" />}
              <span>{loginLoading ? 'Memeriksa...' : 'Masuk Dashboard'}</span>
            </button>
          </form>

          <div className="text-center pt-1">
            <button
              type="button"
              onClick={onBackToHome}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 transition-colors"
            >
              ← Kembali ke Beranda
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: AdminNavTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'overview', label: 'Ringkasan', icon: <LayoutDashboard size={17} /> },
    { id: 'menfess', label: 'Menfess', icon: <Mail size={17} />, badge: counts.menfessPending },
    { id: 'songfess', label: 'Songfess', icon: <Music size={17} />, badge: counts.songfessPending },
    { id: 'schedule', label: 'Jadwal IG', icon: <CalendarClock size={17} /> },
    { id: 'settings', label: 'Sesi', icon: <SlidersHorizontal size={17} /> },
    ...(userRole === 'maintenance'
      ? [{ id: 'health' as AdminNavTab, label: 'Sistem', icon: <ShieldCheck size={17} /> }]
      : [])
  ];

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-slate-900 flex flex-col lg:flex-row pb-20 lg:pb-0">
      
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-16 px-5 flex items-center border-b border-slate-100">
          <img
            src="/logo/logo-full-dark.png"
            alt="Se.Cretfess"
            className="h-10 w-auto object-contain"
          />
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveNav(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                  active
                    ? 'bg-[#800020] text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      active ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-100 space-y-1">
          <button
            onClick={onBackToHome}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            <Home size={15} />
            <span>Lihat Web Publik</span>
          </button>
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50"
          >
            <LogOut size={15} />
            <span>Keluar</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen">
        
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/logo/logo-icon-maroon.png"
              alt="Se.Cretfess"
              className="w-7 h-7 object-contain lg:hidden shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate flex items-center gap-2">
                <span>
                  {activeNav === 'overview' && 'Ringkasan Dashboard'}
                  {activeNav === 'menfess' && 'Kelola Menfess (Feed IG 3:4)'}
                  {activeNav === 'songfess' && 'Kelola Songfess (Story IG Manual)'}
                  {activeNav === 'schedule' && 'Jadwal Postingan Custom IG'}
                  {activeNav === 'settings' && 'Pengaturan Sesi'}
                  {activeNav === 'health' && 'Kesehatan Sistem & Keamanan'}
                </span>
                <span
                  className={`hidden sm:inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                    userRole === 'maintenance'
                      ? 'bg-indigo-100 text-indigo-800'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {userRole}
                </span>
              </h1>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <span className={`w-1.5 h-1.5 rounded-full ${isLiveDb ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                <span>{isLiveDb ? 'Firestore Live' : 'Mode Lokal'}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                loadSubmissions();
                loadSession();
              }}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              onClick={handleLogout}
              className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700"
              aria-label="Keluar"
            >
              <LogOut size={13} />
            </button>
          </div>
        </header>

        {/* Main Body */}
        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-5">
          
          {/* Toast */}
          {toastMessage && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 size={15} className="shrink-0" />
              <span>{toastMessage}</span>
            </div>
          )}

          {/* KPI Cards (Overview) */}
          {activeNav === 'overview' && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="bg-white rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-medium text-slate-500">Total Masuk</p>
                <p className="text-2xl font-bold text-slate-900 mt-1">{counts.all}</p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-medium text-amber-600">Menunggu</p>
                <p className="text-2xl font-bold text-slate-900 mt-1">{counts.pending}</p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-medium text-emerald-600">Sudah Tayang</p>
                <p className="text-2xl font-bold text-slate-900 mt-1">{counts.posted}</p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-medium text-rose-600">Ditolak</p>
                <p className="text-2xl font-bold text-slate-900 mt-1">{counts.rejected}</p>
              </div>
            </div>
          )}

          {/* Maintenance: System Health & Security Audit View */}
          {activeNav === 'health' && userRole === 'maintenance' ? (
            <div className="space-y-5">
              {/* Top Action & Score Banner */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div
                    className={`w-14 h-14 rounded-2xl flex flex-col items-center justify-center font-black shrink-0 ${
                      !healthReport
                        ? 'bg-slate-100 text-slate-500'
                        : healthReport.security.score >= 85
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : healthReport.security.score >= 60
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    <span className="text-lg leading-none">
                      {healthReport ? healthReport.security.score : '--'}
                    </span>
                    <span className="text-[9px] font-mono uppercase mt-0.5">Skor</span>
                  </div>
                  <div>
                    <h2 className="text-sm sm:text-base font-bold text-slate-900">
                      Panel Maintenance — Kesehatan & Keamanan
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {healthReport
                        ? `Terakhir dicek: ${new Date(healthReport.checkedAt).toLocaleTimeString('id-ID')} WIB`
                        : 'Klik Scan Ulang untuk mengecek DB, Server/VPS, & kerentanan.'}
                    </p>
                  </div>
                </div>

                <button
                  onClick={loadSystemHealth}
                  disabled={healthLoading}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#800020] hover:bg-[#6a001a] text-white text-xs font-semibold disabled:opacity-60"
                >
                  <Activity size={14} className={healthLoading ? 'animate-pulse' : ''} />
                  <span>{healthLoading ? 'Scanning...' : 'Scan Ulang'}</span>
                </button>
              </div>

              {healthError && (
                <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                  {healthError}
                </div>
              )}

              {healthReport && (
                <>
                  {/* DB & Server/VPS Cards */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Database Health */}
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Database size={16} className="text-[#800020]" />
                          <h3 className="text-sm font-bold text-slate-900">Database (Firestore)</h3>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                            healthReport.database.status === 'healthy'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : healthReport.database.status === 'degraded'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {healthReport.database.status.toUpperCase()}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div className="p-3 rounded-xl bg-slate-50">
                          <p className="text-slate-500">Latensi Baca</p>
                          <p className="font-mono font-bold text-slate-900 text-sm mt-0.5">
                            {healthReport.database.latencyMs} ms
                          </p>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-50">
                          <p className="text-slate-500">Total Dokumen</p>
                          <p className="font-mono font-bold text-slate-900 text-sm mt-0.5">
                            {healthReport.database.totalDocs ?? '-'}
                          </p>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-500 font-mono truncate">
                        Project: {healthReport.database.projectId}
                      </p>
                      {healthReport.database.error && (
                        <p className="text-xs text-rose-600 font-medium">{healthReport.database.error}</p>
                      )}
                    </div>

                    {/* Server / VPS Health */}
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Server size={16} className="text-[#800020]" />
                          <h3 className="text-sm font-bold text-slate-900">
                            Server / VPS ({healthReport.server.mode})
                          </h3>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                            healthReport.server.status === 'healthy'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : healthReport.server.status === 'degraded'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {healthReport.server.status.toUpperCase()}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div className="p-2.5 rounded-xl bg-slate-50">
                          <p className="text-slate-500 text-[11px]">Node</p>
                          <p className="font-mono font-bold text-slate-900 mt-0.5">
                            {healthReport.server.runtime.nodeVersion}
                          </p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50">
                          <p className="text-slate-500 text-[11px]">Region</p>
                          <p className="font-mono font-bold text-slate-900 mt-0.5">
                            {healthReport.server.runtime.region}
                          </p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50">
                          <p className="text-slate-500 text-[11px]">RAM RSS</p>
                          <p className="font-mono font-bold text-slate-900 mt-0.5">
                            {healthReport.server.runtime.memoryMb.rss} MB
                          </p>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-500">
                        {healthReport.server.vps.configured
                          ? `VPS Ping: HTTP ${healthReport.server.vps.httpStatus || 'ERR'} (${healthReport.server.vps.latencyMs}ms)`
                          : healthReport.server.vps.message}
                      </p>
                    </div>
                  </div>

                  {/* External Integrations */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span>Telegram Bot</span>
                        <span className={healthReport.integrations.telegram.status === 'healthy' ? 'text-emerald-600' : 'text-rose-600'}>
                          {healthReport.integrations.telegram.status.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 font-mono truncate">
                        {healthReport.integrations.telegram.botUsername || healthReport.integrations.telegram.error}
                      </p>
                      {healthReport.integrations.telegram.latencyMs && (
                        <p className="text-[11px] text-slate-400">
                          {healthReport.integrations.telegram.latencyMs}ms • Pending: {healthReport.integrations.telegram.pendingUpdates || 0}
                        </p>
                      )}
                      {healthReport.integrations.telegram.lastError && (
                        <p className="text-[11px] text-rose-600 line-clamp-2">
                          {healthReport.integrations.telegram.lastError}
                        </p>
                      )}
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span>Instagram Graph API</span>
                        <span className={healthReport.integrations.instagram.status === 'healthy' ? 'text-emerald-600' : 'text-amber-600'}>
                          {healthReport.integrations.instagram.status.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 font-mono truncate">
                        {healthReport.integrations.instagram.username || healthReport.integrations.instagram.error}
                      </p>
                      {healthReport.integrations.instagram.latencyMs && (
                        <p className="text-[11px] text-slate-400">
                          {healthReport.integrations.instagram.latencyMs}ms
                        </p>
                      )}
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span>Cloudinary Storage</span>
                        <span className={healthReport.integrations.cloudinary.status === 'healthy' ? 'text-emerald-600' : 'text-amber-600'}>
                          {healthReport.integrations.cloudinary.status.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 font-mono truncate">
                        {healthReport.integrations.cloudinary.cloudName}
                      </p>
                    </div>
                  </div>

                  {/* Security & Vulnerability Audit */}
                  <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
                      <AlertTriangle size={16} className="text-[#800020]" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Audit Keamanan & Potensi Kerentanan
                      </h3>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {healthReport.security.checks.map((chk) => (
                        <div key={chk.id} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                          <div className="space-y-1">
                            <p className="text-xs sm:text-sm font-bold text-slate-900">{chk.title}</p>
                            <p className="text-xs text-slate-600">{chk.detail}</p>
                            {chk.fix && (
                              <p className="text-[11px] font-medium text-[#800020] bg-[#800020]/5 px-2.5 py-1 rounded-lg inline-block mt-1">
                                Saran: {chk.fix}
                              </p>
                            )}
                          </div>
                          <span
                            className={`self-start px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border shrink-0 ${
                              chk.severity === 'pass'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : chk.severity === 'warn'
                                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {chk.severity === 'pass' ? 'AMAN' : chk.severity === 'warn' ? 'PERINGATAN' : 'RENTAN'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              <DatabaseBackupCard
                adminTokenKey={ADMIN_TOKEN_KEY}
                onNotify={(msg) => showToast(msg)}
              />

              <EnvBackupCard
                onNotify={(msg) => showToast(msg)}
              />

              <DeployControlCard
                onNotify={(msg) => showToast(msg)}
              />
            </div>
          ) : activeNav === 'settings' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="space-y-4">
                {/* Toggle Menfess */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Status Menfess</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Tutup sementara sebelum launching atau saat ada kendala.
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                        sessionData?.isMenfessOpen !== false
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}
                    >
                      {sessionData?.isMenfessOpen !== false ? 'Buka' : 'Tutup'}
                    </span>
                  </div>

                  <button
                    onClick={handleToggleMenfess}
                    disabled={updatingSession}
                    className={`w-full py-2.5 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors ${
                      sessionData?.isMenfessOpen !== false
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    <Power size={15} />
                    <span>
                      {updatingSession
                        ? 'Memproses...'
                        : sessionData?.isMenfessOpen !== false
                          ? 'Tutup Menfess'
                          : 'Buka Menfess'}
                    </span>
                  </button>
                </div>

                {/* Toggle Opsi To & From Menfess */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Opsi "Untuk & Dari" (Menfess)</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Jika aktif, pengunjung Menfess dapat memilih tombol opsional "+ Tambah Untuk &amp; Dari" (default tertutup). Jika dimatikan, semua Menfess langsung pesan saja.
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold border shrink-0 ${
                        sessionData?.showMenfessToFrom !== false
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {sessionData?.showMenfessToFrom !== false ? 'Aktif (Opsional)' : 'Dimatikan'}
                    </span>
                  </div>

                  <button
                    onClick={handleToggleMenfessToFrom}
                    disabled={updatingSession}
                    className={`w-full py-2.5 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors ${
                      sessionData?.showMenfessToFrom !== false
                        ? 'bg-slate-800 hover:bg-slate-900 text-white'
                        : 'bg-[#800020] hover:bg-[#6a001a] text-white'
                    }`}
                  >
                    <SlidersHorizontal size={15} />
                    <span>
                      {updatingSession
                        ? 'Memproses...'
                        : sessionData?.showMenfessToFrom !== false
                          ? 'Matikan Opsi To & From'
                          : 'Aktifkan Opsi To & From di Publik'}
                    </span>
                  </button>
                </div>

                {/* Toggle Songfess */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Status Sesi Songfess</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Buka atau tutup pengiriman Songfess dari website.
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                        sessionData?.isOpen
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}
                    >
                      {sessionData?.isOpen ? 'Buka' : 'Tutup'}
                    </span>
                  </div>

                  <button
                    onClick={handleToggleSongfess}
                    disabled={updatingSession}
                    className={`w-full py-2.5 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors ${
                      sessionData?.isOpen
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    <Power size={15} />
                    <span>
                      {updatingSession
                        ? 'Memproses...'
                        : sessionData?.isOpen
                          ? 'Tutup Sesi Songfess'
                          : 'Buka Sesi Songfess'}
                    </span>
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleSaveSessionSettings}
                className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4"
              >
                <h2 className="text-sm font-bold text-slate-900">Kuota & Jam Buka</h2>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Nomor Sesi
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={sessionNumber}
                      onChange={(e) => setSessionNumber(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Batas Kuota
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={quotaTotal}
                      onChange={(e) => setQuotaTotal(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-600">
                    Jam Buka Sesi (WIB)
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <span className="block text-[11px] text-slate-400 mb-1">Mulai</span>
                      <input
                        type="time"
                        value={openTime}
                        onChange={(e) => setOpenTime(e.target.value)}
                        required
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-[#800020]"
                      />
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-400 mb-1">Selesai</span>
                      <input
                        type="time"
                        value={closeTime}
                        onChange={(e) => setCloseTime(e.target.value)}
                        required
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-[#800020]"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Tampil di web: <strong className="font-mono text-slate-700">{openTime} – {closeTime} WIB</strong>
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={savingSettings}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#800020] hover:bg-[#6a001a] text-white text-sm font-semibold"
                >
                  {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan'}
                </button>
              </form>
            </div>
          ) : (
            /* Submissions List View (Overview / Queue / Posted) */
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              {/* Search & Filters */}
              <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Cari kode tiket, penerima, atau isi pesan..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:border-[#800020]"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {(
                    [
                      { key: 'ALL', label: 'Semua' },
                      { key: 'PENDING', label: 'Menunggu' },
                      { key: 'POSTED', label: 'Tayang' },
                      { key: 'REJECTED', label: 'Ditolak' }
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.key}
                      onClick={() => setFilterStatus(f.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 transition-colors ${
                        filterStatus === f.key
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* List */}
              {filteredSubmissions.length === 0 ? (
                <div className="p-10 text-center space-y-1">
                  <p className="text-sm font-semibold text-slate-700">Belum ada data di sini</p>
                  <p className="text-xs text-slate-400">
                    Kiriman baru bakal otomatis muncul di sini dan di grup Telegram.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filteredSubmissions.map((item) => (
                    <div
                      key={item.id}
                      className="p-4 sm:p-5 hover:bg-slate-50/70 transition-colors flex flex-col gap-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-mono font-bold text-[#800020]">
                              #{item.trackingCode}
                            </span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-semibold text-slate-700">
                              {item.type === 'songfess' ? <Music size={11} /> : <Mail size={11} />}
                              {item.type === 'songfess' ? 'Songfess' : 'Menfess'}
                            </span>
                            {item.cardImageUrls && item.cardImageUrls.length > 1 && (
                              <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[11px] font-semibold">
                                {item.cardImageUrls.length} Slide
                              </span>
                            )}
                            <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${getStatusPill(item.status)}`}>
                              {item.status}
                            </span>
                          </div>
                          {item.type === 'menfess' && (item.hideToFrom || !item.recipient?.trim() || item.recipient.trim() === '-') ? (
                            <p className="text-xs text-slate-400 italic">
                              Menfess langsung (tanpa Untuk &amp; Dari)
                            </p>
                          ) : (
                            <p className="text-xs text-slate-500">
                              Untuk <strong className="text-slate-800">{item.recipient}</strong> • Dari{' '}
                              <strong className="text-slate-800">
                                {item.isAnonymous ? 'Anonim' : item.senderAlias}
                              </strong>
                            </p>
                          )}
                        </div>

                        <span className="text-[11px] text-slate-400 shrink-0">
                          {new Date(item.createdAt).toLocaleDateString('id-ID', {
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </div>

                      <p className="text-xs sm:text-sm text-slate-800 leading-relaxed line-clamp-3 whitespace-pre-line">
                        {item.message}
                      </p>

                      {item.songData && (
                        <div className="inline-flex items-center gap-1.5 text-xs text-slate-600 bg-slate-100 px-2.5 py-1.5 rounded-lg self-start">
                          <Music size={13} className="text-[#800020] shrink-0" />
                          <span className="font-semibold truncate max-w-[260px]">
                            {item.songData.title} — {item.songData.artist}
                          </span>
                        </div>
                      )}

                      {/* Clean Action Row */}
                      <div className="flex items-center gap-2 flex-wrap pt-1">
                        <button
                          onClick={() => setPreviewItem(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
                        >
                          <Eye size={13} />
                          <span>Preview Kartu</span>
                        </button>

                        {item.status !== 'POSTED' && (
                          <button
                            onClick={() => {
                              setPostedModalItem(item);
                              setInstagramUrl(item.instagramPostUrl || 'https://instagram.com/se.cretfess');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white"
                          >
                            <Send size={13} />
                            <span>Tandai Tayang</span>
                          </button>
                        )}

                        {item.status === 'POSTED' && item.instagramPostUrl && (
                          <a
                            href={getSafeInstagramUrl(item.instagramPostUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-700"
                          >
                            <ExternalLink size={13} />
                            <span>Lihat di IG</span>
                          </a>
                        )}

                        {item.status !== 'REJECTED' && item.status !== 'POSTED' && (
                          <button
                            onClick={() => {
                              setRejectModalItem(item);
                              setRejectReason('Melanggar aturan komunitas (SARA / Bullying / Privasi).');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700"
                          >
                            <XCircle size={13} />
                            <span>Tolak</span>
                          </button>
                        )}

                        <button
                          onClick={() => handleDelete(item.id, item.trackingCode)}
                          className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          title="Hapus permanen"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeNav === 'schedule' && (
            <ScheduledPostsPanel
              adminTokenKey={ADMIN_TOKEN_KEY}
              onNotify={(_type, text) => showToast(text)}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        className={`lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 px-1.5 py-1.5 grid gap-1 ${
          userRole === 'maintenance' ? 'grid-cols-6' : 'grid-cols-5'
        }`}
      >
        {navItems.map((item) => {
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveNav(item.id)}
              className={`relative flex flex-col items-center justify-center py-1.5 rounded-xl text-[11px] font-semibold transition-colors ${
                active ? 'text-[#800020] bg-[#800020]/5' : 'text-slate-500'
              }`}
            >
              {item.icon}
              <span className="mt-0.5">{item.label}</span>
              {item.badge !== undefined && item.badge > 0 && (
                <span className="absolute top-1 right-3 w-4 h-4 rounded-full bg-[#800020] text-white text-[9px] font-bold flex items-center justify-center">
                  {item.badge > 9 ? '9+' : item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Preview Modal */}
      {previewItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[92vh] overflow-y-auto p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 font-mono">
                Preview #{previewItem.trackingCode}
              </h3>
              <button
                onClick={() => setPreviewItem(null)}
                className="px-3 py-1 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Tutup
              </button>
            </div>
            <LiveCardPreview
              type={previewItem.type}
              recipient={previewItem.recipient}
              senderAlias={previewItem.senderAlias}
              isAnonymous={previewItem.isAnonymous}
              hideToFrom={Boolean(
                previewItem.hideToFrom ||
                (previewItem.type === 'menfess' && (!previewItem.recipient?.trim() || previewItem.recipient.trim() === '-'))
              )}
              category={previewItem.category}
              message={previewItem.message}
              theme={previewItem.theme}
              songData={previewItem.songData}
              trackingCode={previewItem.trackingCode}
              showThemePicker={false}
            />
          </div>
        </div>
      )}

      {/* Mark Posted Modal */}
      {postedModalItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl">
            <h3 className="text-sm font-bold text-slate-900">
              Tandai #{postedModalItem.trackingCode} Tayang
            </h3>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-600">
                Link Post / Story Instagram
              </label>
              <input
                type="url"
                value={instagramUrl}
                onChange={(e) => setInstagramUrl(e.target.value)}
                placeholder="https://instagram.com/p/..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => setPostedModalItem(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
              >
                Batal
              </button>
              <button
                onClick={() => {
                  const trimmedUrl = instagramUrl.trim();
                  if (trimmedUrl && !isValidInstagramUrl(trimmedUrl)) {
                    showToast('URL tidak valid. Harus diawali https://instagram.com/...');
                    return;
                  }
                  handleUpdateStatus(
                    postedModalItem.id,
                    'POSTED',
                    'Sudah tayang di Instagram @se.cretfess!',
                    trimmedUrl || 'https://instagram.com/se.cretfess'
                  );
                  setPostedModalItem(null);
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
              >
                Simpan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectModalItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl">
            <h3 className="text-sm font-bold text-slate-900">
              Tolak #{rejectModalItem.trackingCode}
            </h3>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              rows={3}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => setRejectModalItem(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
              >
                Batal
              </button>
              <button
                onClick={() => {
                  handleUpdateStatus(rejectModalItem.id, 'REJECTED', rejectReason.trim());
                  setRejectModalItem(null);
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold"
              >
                Tolak Pesan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Modal */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl">
            <h3 className="text-sm font-bold text-slate-900">{confirmModal.title}</h3>
            <p className="text-xs text-slate-600">{confirmModal.message}</p>
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => setConfirmModal(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
              >
                Batal
              </button>
              <button
                onClick={() => {
                  confirmModal.onConfirm();
                  setConfirmModal(null);
                }}
                className={`px-4 py-2 rounded-xl text-white text-xs font-semibold ${
                  confirmModal.isDestructive ? 'bg-rose-600' : 'bg-[#800020]'
                }`}
              >
                {confirmModal.confirmLabel || 'Konfirmasi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
