import { useState, useEffect, lazy, Suspense } from 'react';
import Lenis from 'lenis';
import { PublicFeedPage } from './components/pages/PublicFeedPage';
import { submissionService, type LiveSessionStatus } from './services/firebase';

const AdminPage = lazy(() =>
  import('./components/pages/AdminPage').then((m) => ({
    default: m.AdminPage
  }))
);

const DevTemplatePreview = import.meta.env.DEV
  ? lazy(() =>
      import('./components/dev/TemplatePreviewPage').then((m) => ({
        default: m.TemplatePreviewPage
      }))
    )
  : null;

const SECRET_ADMIN_PATH = (
  import.meta.env.VITE_ADMIN_PATH || '/ruang-kendali-himase26'
)
  .trim()
  .toLowerCase()
  .replace(/\/+$/, '');

export function App() {
  const [isAdminRoute, setIsAdminRoute] = useState(false);
  const [isBlankRoute, setIsBlankRoute] = useState(false);
  const [initialTrackCode, setInitialTrackCode] = useState<string>('');
  const [sessionStatus, setSessionStatus] = useState<LiveSessionStatus | null>(null);

  const refreshSession = async () => {
    try {
      const s = await submissionService.getSessionStatus();
      setSessionStatus(s);
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    refreshSession();
    const timer = setInterval(refreshSession, 10000);
    return () => clearInterval(timer);
  }, []);

  // Smooth tactile scrolling via Lenis (respects prefers-reduced-motion & skips blank route)
  useEffect(() => {
    if (isBlankRoute) return;
    if (typeof window === 'undefined') return;
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const lenis = new Lenis({
      autoRaf: true,
      lerp: 0.1,
      duration: 1.05,
      smoothWheel: true,
      wheelMultiplier: 0.95,
      touchMultiplier: 1.35,
      anchors: true
    });

    (window as unknown as { __lenis?: Lenis }).__lenis = lenis;

    return () => {
      delete (window as unknown as { __lenis?: Lenis }).__lenis;
      lenis.destroy();
    };
  }, [isBlankRoute]);

  useEffect(() => {
    const checkRoute = () => {
      const rawPathname = window.location.pathname.toLowerCase();
      const pathname = rawPathname.replace(/\/+$/, '') || '/';
      const hash = window.location.hash.toLowerCase();
      const params = new URLSearchParams(window.location.search);

      // 1. ONLY the single secret pathname opens the admin panel
      if (pathname === SECRET_ADMIN_PATH) {
        setIsBlankRoute(false);
        setIsAdminRoute(true);
        return;
      }

      // 2. Any other pathname (/admin, /secret-admin, /login, /anything) -> pure blank page
      if (pathname !== '/') {
        setIsAdminRoute(false);
        setIsBlankRoute(true);
        return;
      }

      // 3. Even on root '/', block old/guessable hash or query admin probes with blank page
      const isSuspiciousProbe =
        hash === '#admin' ||
        hash === '#/admin' ||
        hash === '#secret-admin' ||
        hash === '#/secret-admin' ||
        params.has('panel');

      if (isSuspiciousProbe) {
        setIsAdminRoute(false);
        setIsBlankRoute(true);
        return;
      }

      const trackParam = params.get('track')?.trim();
      if (trackParam) {
        setInitialTrackCode(trackParam.toUpperCase());
      }

      setIsAdminRoute(false);
      setIsBlankRoute(false);
    };

    checkRoute();
    window.addEventListener('hashchange', checkRoute);
    window.addEventListener('popstate', checkRoute);
    return () => {
      window.removeEventListener('hashchange', checkRoute);
      window.removeEventListener('popstate', checkRoute);
    };
  }, []);

  if (
    import.meta.env.DEV &&
    DevTemplatePreview &&
    window.location.pathname.toLowerCase().replace(/\/+$/, '') === '/dev-preview'
  ) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#FAF7F2]" />}>
        <DevTemplatePreview />
      </Suspense>
    );
  }

  if (isBlankRoute) {
    return <div className="min-h-screen bg-white" />;
  }

  if (isAdminRoute) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#FAF7F2]" />}>
        <AdminPage
          onBackToHome={() => {
            setIsAdminRoute(false);
            setIsBlankRoute(false);
            try {
              window.history.pushState({}, '', '/');
            } catch {
              // ignore
            }
          }}
          onSessionUpdated={refreshSession}
        />
      </Suspense>
    );
  }

  return (
    <PublicFeedPage
      sessionStatus={sessionStatus}
      onSessionUpdated={refreshSession}
      initialTrackingCode={initialTrackCode}
    />
  );
}
export default App;
