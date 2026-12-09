/**
 * Se.Cretfess Standalone Production Server for VPS (Node.js 20+)
 * Serves Vite production bundle (dist/) + mounts all Vercel-compatible api/*.js handlers
 * with identical OWASP security headers and SPA fallback rules.
 *
 * Usage:
 *   npm run build
 *   node --env-file=.env server.mjs
 */

import http from 'node:http';
import dns from 'node:dns';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Prevent slow/unreachable IPv6 (e.g. Tailscale-only IPv6 hosts) from stalling outbound fetch() to Telegram/Cloudflare
dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.join(__dirname, 'dist');
const API_DIR = path.join(__dirname, 'api');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB cap

// Ensure production security guards match Vercel behavior on VPS
if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production';
if (!process.env.VERCEL_ENV) process.env.VERCEL_ENV = 'production';
process.env.IS_VPS_RUNTIME = 'true';
process.env.VPS_APP_DIR = __dirname;

const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://www.youtube.com https://s.ytimg.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://res.cloudinary.com https://*.mzstatic.com https://i.ytimg.com; media-src 'self' blob: https://res.cloudinary.com https://*.mzstatic.com https://*.itunes.apple.com; frame-src https://www.youtube.com https://www.youtube-nocookie.com; connect-src 'self' https://*.googleapis.com https://firestore.googleapis.com https://*.firebaseio.com https://api.cloudinary.com https://res.cloudinary.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests",
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
};

const API_ROUTES = [
  'admin-auth',
  'cron-publish-ig',
  'notify-telegram',
  'scheduled-posts',
  'search-music',
  'sign-upload',
  'system-backup',
  'system-health',
  'telegram-webhook',
];

const apiHandlers = new Map();

async function loadApiHandlers() {
  for (const name of API_ROUTES) {
    const filePath = path.join(API_DIR, `${name}.js`);
    if (!fs.existsSync(filePath)) continue;
    const mod = await import(`file://${filePath.replace(/\\/g, '/')}`);
    if (typeof mod.default === 'function') {
      apiHandlers.set(`/api/${name}`, mod.default);
    }
  }
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (ct.includes('application/json')) {
        try {
          return resolve(JSON.parse(raw));
        } catch {
          return resolve({});
        }
      }
      resolve(raw);
    });
    req.on('error', reject);
  });
}

function enhanceResponse(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data) => {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(data));
    return res;
  };
  res.send = (data) => {
    if (data === undefined || data === null) {
      res.end();
      return res;
    }
    if (Buffer.isBuffer(data) || typeof data === 'string') {
      res.end(data);
      return res;
    }
    return res.json(data);
  };
  return res;
}

function applyStaticHeaders(res, isHashedAsset) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(k, v);
  }
  if (isHashedAsset) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'no-cache');
  }
}

function serveStaticFile(res, filePath, isHashedAsset) {
  const ext = path.extname(filePath).toLowerCase();
  applyStaticHeaders(res, isHashedAsset);
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  fs.createReadStream(filePath).pipe(res);
}

await loadApiHandlers();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(url.pathname);

    // 1. Serverless API Routes (/api/*)
    if (pathname.startsWith('/api/')) {
      const handler = apiHandlers.get(pathname);
      if (!handler) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, error: 'Endpoint tidak ditemukan.' }));
        return;
      }

      req.query = Object.fromEntries(url.searchParams.entries());
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
        try {
          req.body = await readRequestBody(req);
        } catch (err) {
          if (err?.message === 'PAYLOAD_TOO_LARGE') {
            res.statusCode = 413;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'Payload terlalu besar.' }));
            return;
          }
          throw err;
        }
      } else {
        req.body = {};
      }

      enhanceResponse(res);
      await handler(req, res);
      return;
    }

    // 2. Static Assets from dist/ (with strict path traversal protection)
    const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const candidate = path.resolve(DIST_DIR, safeRel);
    if (candidate.startsWith(DIST_DIR + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const isHashed = pathname.startsWith('/assets/');
      serveStaticFile(res, candidate, isHashed);
      return;
    }

    // 3. SPA Fallback -> dist/index.html (matches vercel.json rewrite)
    const indexHtml = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(indexHtml)) {
      serveStaticFile(res, indexHtml, false);
      return;
    }

    res.statusCode = 503;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Build dist/ belum ditemukan. Jalankan npm run build terlebih dahulu.');
  } catch (err) {
    console.error('[vps-server error]', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: 'Internal server error.' }));
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[Se.Cretfess VPS] Listening on http://${HOST}:${PORT} (${apiHandlers.size} API routes loaded)`);
});
