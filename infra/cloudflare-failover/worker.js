/**
 * Se.Cretfess Active-Passive Failover Cloudflare Worker
 * Primary Origin  : VPS (e.g. https://vps.secretfess.my.id)
 * Fallback Origin : Vercel (e.g. https://vercel.secretfess.my.id)
 *
 * Automatically fails over to Vercel when VPS times out, drops connections,
 * or returns gateway/outage status codes (502, 503, 504, 520-526, 530).
 */

const FAILOVER_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530]);
const SLOW_API_PREFIXES = [
  '/api/system-backup',
  '/api/cron-publish-ig',
  '/api/system-health',
  '/api/notify-telegram',
  '/api/telegram-webhook',
  '/api/scheduled-posts',
];

function normalizeOrigin(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

function getTimeoutMs(pathname, env) {
  const base = Number(env?.PRIMARY_TIMEOUT_MS) || 3500;
  const slow = Number(env?.SLOW_API_TIMEOUT_MS) || 9000;
  if (SLOW_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return Math.max(base, slow);
  }
  return base;
}

function buildUpstreamHeaders(request, targetHost, publicUrl) {
  const headers = new Headers(request.headers);
  headers.set('Host', targetHost);
  headers.set('X-Forwarded-Host', publicUrl.host);
  headers.set('X-Forwarded-Proto', publicUrl.protocol.replace(':', ''));

  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp) {
    headers.set('X-Real-IP', clientIp);
  }
  return headers;
}

function rewriteResponse(upstreamRes, { servedBy, failoverReason, publicOrigin, primaryOrigin, fallbackOrigin }) {
  const headers = new Headers(upstreamRes.headers);
  headers.set('X-Served-By', servedBy);
  if (failoverReason) {
    headers.set('X-Failover-Reason', failoverReason);
  }

  // Keep browser on secretfess.my.id if an origin emits an absolute redirect
  const loc = headers.get('Location');
  if (loc) {
    if (primaryOrigin && loc.startsWith(primaryOrigin)) {
      headers.set('Location', publicOrigin + loc.slice(primaryOrigin.length));
    } else if (fallbackOrigin && loc.startsWith(fallbackOrigin)) {
      headers.set('Location', publicOrigin + loc.slice(fallbackOrigin.length));
    }
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers,
  });
}

async function fetchWithTimeout(fetchFn, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function createFailoverHandler(fetchFn = fetch) {
  return async function handleRequest(request, env = {}) {
    const publicUrl = new URL(request.url);
    const publicOrigin = publicUrl.origin;
    const primaryOrigin = normalizeOrigin(env.PRIMARY_ORIGIN);
    const fallbackOrigin = normalizeOrigin(env.FALLBACK_ORIGIN);

    if (!primaryOrigin || !fallbackOrigin) {
      return new Response('Failover Worker belum dikonfigurasi (PRIMARY_ORIGIN / FALLBACK_ORIGIN kosong).', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    const method = request.method.toUpperCase();
    const hasBody = method !== 'GET' && method !== 'HEAD';
    // Buffer request body once so fallback receives identical payload if primary fails
    const bodyBuffer = hasBody ? await request.arrayBuffer() : undefined;

    const primaryUrl = new URL(publicUrl.pathname + publicUrl.search, primaryOrigin);
    const fallbackUrl = new URL(publicUrl.pathname + publicUrl.search, fallbackOrigin);
    const timeoutMs = getTimeoutMs(publicUrl.pathname, env);

    let failoverReason = '';

    // 1. Try Primary Origin (VPS)
    try {
      const primaryRes = await fetchWithTimeout(
        fetchFn,
        primaryUrl.toString(),
        {
          method,
          headers: buildUpstreamHeaders(request, primaryUrl.host, publicUrl),
          body: bodyBuffer,
          redirect: 'manual',
        },
        timeoutMs
      );

      if (!FAILOVER_STATUSES.has(primaryRes.status)) {
        return rewriteResponse(primaryRes, {
          servedBy: 'vps-primary',
          failoverReason: '',
          publicOrigin,
          primaryOrigin,
          fallbackOrigin,
        });
      }

      failoverReason = `http-${primaryRes.status}`;
      // Drain failed primary response body so connection can be released cleanly
      if (primaryRes.body) {
        await primaryRes.body.cancel().catch(() => {});
      }
    } catch (err) {
      failoverReason = err?.name === 'AbortError' ? 'timeout' : 'network-error';
    }

    // 2. Automatic Failover to Secondary Origin (Vercel)
    try {
      const fallbackRes = await fetchFn(fallbackUrl.toString(), {
        method,
        headers: buildUpstreamHeaders(request, fallbackUrl.host, publicUrl),
        body: bodyBuffer,
        redirect: 'manual',
      });

      return rewriteResponse(fallbackRes, {
        servedBy: 'vercel-fallback',
        failoverReason,
        publicOrigin,
        primaryOrigin,
        fallbackOrigin,
      });
    } catch {
      return new Response('Layanan sedang dalam pemeliharaan singkat. Silakan muat ulang beberapa saat lagi.', {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Served-By': 'failover-unavailable',
          'X-Failover-Reason': failoverReason || 'both-unreachable',
        },
      });
    }
  };
}

export default {
  fetch: createFailoverHandler(),
};
