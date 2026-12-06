import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { initializeApp, getApps } from 'firebase/app';
import {
  getFirestore,
  collection,
  getDocs,
  doc,
  setDoc,
} from 'firebase/firestore';
import { verifyTokenAsync } from './admin-auth.js';
import {
  applySecurityHeaders,
  checkDistributedRateLimit,
  timingSafeEqualStr,
} from './_lib/security.js';

const execFileAsync = promisify(execFile);

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID,
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const db = getFirestore(app);

const COLLECTIONS = ['submissions', 'config', 'scheduled_posts'];
const SAFE_DOC_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Strict explicit allowlist of Se.Cretfess application env keys ONLY.
// Never dumps Vercel/AWS runtime secrets (AWS_SECRET_ACCESS_KEY, VERCEL_OIDC_TOKEN, PATH, etc.).
const APP_ENV_GROUPS = [
  {
    group: 'Firebase Firestore',
    keys: [
      'VITE_FIREBASE_API_KEY',
      'VITE_FIREBASE_AUTH_DOMAIN',
      'VITE_FIREBASE_PROJECT_ID',
      'VITE_FIREBASE_STORAGE_BUCKET',
      'VITE_FIREBASE_MESSAGING_SENDER_ID',
      'VITE_FIREBASE_APP_ID',
    ],
  },
  {
    group: 'Cloudinary Storage',
    keys: [
      'VITE_CLOUDINARY_CLOUD_NAME',
      'VITE_CLOUDINARY_UPLOAD_PRESET',
      'CLOUDINARY_CLOUD_NAME',
      'CLOUDINARY_API_KEY',
      'CLOUDINARY_API_SECRET',
    ],
  },
  {
    group: 'Telegram Bot',
    keys: [
      'TELEGRAM_BOT_TOKEN',
      'TELEGRAM_CHAT_ID',
      'TELEGRAM_THREAD_ID',
      'TELEGRAM_WEBHOOK_SECRET',
    ],
  },
  {
    group: 'Instagram Graph API',
    keys: [
      'IG_USER_ID',
      'IG_ACCESS_TOKEN',
      'IG_GRAPH_VERSION',
      'IG_DEFAULT_IMAGE_URL',
    ],
  },
  {
    group: 'Layanan Eksternal & URL',
    keys: [
      'VITE_YOUTUBE_API_KEY',
      'VITE_BACKEND_API_URL',
      'VPS_HEALTH_URL',
      'VERCEL_FALLBACK_URL',
      'VERCEL_DEPLOY_HOOK_URL',
    ],
  },
  {
    group: 'Keamanan, Admin & Cron',
    keys: [
      'VITE_ADMIN_PATH',
      'ADMIN_PASSWORD',
      'MAINTENANCE_PASSWORD',
      'ADMIN_TOKEN_SECRET',
      'ADMIN_TOTP_SECRET',
      'MAINTENANCE_TOTP_SECRET',
      'CRON_SECRET',
    ],
  },
];

function getEnvStatusSummary() {
  let totalKeys = 0;
  let configuredCount = 0;
  const groups = APP_ENV_GROUPS.map((g) => {
    const items = g.keys.map((key) => {
      totalKeys++;
      const raw = process.env[key];
      const configured = typeof raw === 'string' && raw.length > 0;
      if (configured) configuredCount++;
      return {
        key,
        configured,
        length: configured ? raw.length : 0,
      };
    });
    return { group: g.group, items };
  });

  return {
    ok: true,
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'unknown',
    region: process.env.VERCEL_REGION || 'local',
    totalKeys,
    configuredCount,
    groups,
  };
}

function formatDotenvValue(val) {
  if (/[\s#"'`$\\]/.test(val)) {
    const escaped = val
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return val;
}

function buildEnvExportPayload(format, includeEmpty) {
  const dateTag = new Date().toISOString().slice(0, 10);
  const envName = process.env.VERCEL_ENV || process.env.NODE_ENV || 'production';
  const flatEnv = {};

  for (const g of APP_ENV_GROUPS) {
    for (const key of g.keys) {
      const raw = process.env[key];
      if (typeof raw === 'string' && raw.length > 0) {
        flatEnv[key] = raw;
      } else if (includeEmpty) {
        flatEnv[key] = '';
      }
    }
  }

  if (format === 'json') {
    return {
      filename: `secretfess-env-${envName}-${dateTag}.json`,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(
        {
          app: 'secretfess',
          source: 'vercel',
          environment: envName,
          exportedAt: new Date().toISOString(),
          count: Object.keys(flatEnv).length,
          env: flatEnv,
        },
        null,
        2
      ),
    };
  }

  if (format === 'docker_yaml') {
    const lines = [
      `# Se.Cretfess Environment Backup (${envName}) - ${dateTag}`,
      `# Tempel di dalam service docker-compose.yml`,
      `environment:`,
    ];
    for (const g of APP_ENV_GROUPS) {
      const groupLines = [];
      for (const key of g.keys) {
        if (!(key in flatEnv)) continue;
        const val = flatEnv[key];
        groupLines.push(`  ${key}: ${JSON.stringify(val)}`);
      }
      if (groupLines.length > 0) {
        lines.push(`  # ${g.group}`);
        lines.push(...groupLines);
      }
    }
    return {
      filename: `secretfess-env-${envName}-${dateTag}.docker.yml`,
      contentType: 'text/yaml; charset=utf-8',
      body: lines.join('\n') + '\n',
    };
  }

  if (format === 'pm2_cjs') {
    const envJson = JSON.stringify(flatEnv, null, 6).replace(/\n}$/, '\n    }');
    const body = [
      `// Se.Cretfess PM2 Ecosystem Backup (${envName}) - ${dateTag}`,
      `// JANGAN commit file ini ke repository Git!`,
      `module.exports = {`,
      `  apps: [`,
      `    {`,
      `      name: 'secretfess',`,
      `      script: './server.mjs',`,
      `      instances: 1,`,
      `      autorestart: true,`,
      `      env: ${envJson},`,
      `    },`,
      `  ],`,
      `};`,
      ``,
    ].join('\n');
    return {
      filename: `ecosystem.secretfess-${envName}-${dateTag}.cjs`,
      contentType: 'application/javascript; charset=utf-8',
      body,
    };
  }

  // Default: standard .env format
  const lines = [
    `# Se.Cretfess Environment Backup (Vercel ${envName})`,
    `# Exported: ${new Date().toISOString()}`,
    `# PERINGATAN: File ini berisi kredensial produksi. JANGAN commit ke Git.`,
    ``,
  ];
  for (const g of APP_ENV_GROUPS) {
    const groupLines = [];
    for (const key of g.keys) {
      if (!(key in flatEnv)) continue;
      const val = flatEnv[key];
      groupLines.push(`${key}=${val === '' ? '' : formatDotenvValue(val)}`);
    }
    if (groupLines.length > 0) {
      lines.push(`# --- ${g.group} ---`);
      lines.push(...groupLines);
      lines.push('');
    }
  }
  return {
    filename: `secretfess-${envName}-${dateTag}.env`,
    contentType: 'text/plain; charset=utf-8',
    body: lines.join('\n'),
  };
}

const ALLOWED_ENV_KEY_SET = new Set(APP_ENV_GROUPS.flatMap((g) => g.keys));
const ALLOWED_VERCEL_FALLBACK_RE = /^https:\/\/(vercel\.secretfess\.my\.id|secretfess[a-z0-9-]*\.vercel\.app)$/i;
const ALLOWED_VERCEL_HOOK_PREFIX = 'https://api.vercel.com/v1/integrations/deploy/';

function isVpsRuntime() {
  return process.env.IS_VPS_RUNTIME === 'true' && !process.env.VERCEL;
}

function getVpsAppDir() {
  return process.env.VPS_APP_DIR || '/var/www/secretfess';
}

function getAllowedVercelFallbackOrigin() {
  const raw = (process.env.VERCEL_FALLBACK_URL || 'https://vercel.secretfess.my.id').trim().replace(/\/+$/, '');
  if (!ALLOWED_VERCEL_FALLBACK_RE.test(raw)) return '';
  return raw;
}

async function getDeployStatus() {
  const isVps = isVpsRuntime();
  const appDir = getVpsAppDir();
  const hookUrl = (process.env.VERCEL_DEPLOY_HOOK_URL || '').trim();
  const hasVercelDeployHook = hookUrl.startsWith(ALLOWED_VERCEL_HOOK_PREFIX);

  let gitCommit = null;
  let gitMessage = null;
  let gitDate = null;
  let distMeta = null;

  if (isVps) {
    try {
      const { stdout } = await execFileAsync('git', ['-C', appDir, 'log', '-1', '--format=%h|%s|%cI'], {
        timeout: 5000,
      });
      const parts = stdout.trim().split('|');
      gitCommit = parts[0] || null;
      gitMessage = parts[1] || null;
      gitDate = parts[2] || null;
    } catch {
      // Git metadata optional
    }

    try {
      const metaPath = path.join(appDir, 'dist', 'build-meta.json');
      if (fs.existsSync(metaPath)) {
        distMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      }
    } catch {
      // Optional build-meta.json
    }
  }

  return {
    ok: true,
    isVps,
    region: process.env.VERCEL_REGION || (isVps ? 'vps' : 'unknown'),
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'production',
    gitCommit,
    gitMessage,
    gitDate,
    distMeta,
    hasVercelDeployHook,
    vercelFallbackUrl: getAllowedVercelFallbackOrigin() || null,
  };
}

function scheduleVpsRestart() {
  if (!isVpsRuntime()) return;
  setTimeout(() => {
    execFile('systemctl', ['restart', 'secretfess.service'], { timeout: 10000 }, (err) => {
      if (err) console.error('[vps-restart error]', err.message);
    });
  }, 700);
}

async function executeVpsDeploy() {
  const appDir = getVpsAppDir();
  try {
    // 1. Pull latest main branch (backend, server.mjs, scripts)
    await execFileAsync('git', ['-C', appDir, 'fetch', '--depth', '1', 'origin', 'main'], { timeout: 30000 });
    await execFileAsync('git', ['-C', appDir, 'reset', '--hard', 'origin/main'], { timeout: 15000 });

    // 2. Check if orphan branch dist-prod exists (built by GitHub Actions)
    let distUpdated = false;
    let distNote = 'Branch dist-prod belum ada (build frontend masih versi sebelumnya).';
    const { stdout: remoteDist } = await execFileAsync(
      'git',
      ['-C', appDir, 'ls-remote', '--heads', 'origin', 'dist-prod'],
      { timeout: 15000 }
    );

    if (remoteDist.trim()) {
      await execFileAsync('git', ['-C', appDir, 'fetch', '--depth', '1', 'origin', 'dist-prod'], { timeout: 30000 });
      const stageDir = path.join(appDir, '.dist-stage');
      const tarFile = path.join(appDir, '.dist-stage.tar');
      fs.rmSync(stageDir, { recursive: true, force: true });
      fs.rmSync(tarFile, { force: true });
      fs.mkdirSync(stageDir, { recursive: true });

      try {
        await execFileAsync(
          'git',
          ['-C', appDir, 'archive', '--format=tar', `--output=${tarFile}`, 'FETCH_HEAD', 'dist'],
          { timeout: 20000 }
        );
        await execFileAsync('tar', ['-xf', tarFile, '-C', stageDir], { timeout: 20000 });

        const extractedDist = path.join(stageDir, 'dist');
        if (fs.existsSync(path.join(extractedDist, 'index.html'))) {
          const liveDist = path.join(appDir, 'dist');
          const oldDist = path.join(appDir, '.dist-old');
          fs.rmSync(oldDist, { recursive: true, force: true });
          if (fs.existsSync(liveDist)) {
            fs.renameSync(liveDist, oldDist);
          }
          fs.renameSync(extractedDist, liveDist);
          fs.rmSync(oldDist, { recursive: true, force: true });
          distUpdated = true;
          distNote = 'Frontend dist/ berhasil diperbarui dari GitHub Actions (dist-prod).';
        }
      } finally {
        fs.rmSync(stageDir, { recursive: true, force: true });
        fs.rmSync(tarFile, { force: true });
      }
    }

    const { stdout: logOut } = await execFileAsync('git', ['-C', appDir, 'log', '-1', '--format=%h|%s'], {
      timeout: 5000,
    });
    const [commit, message] = logOut.trim().split('|');

    return {
      ok: true,
      commit: commit || 'unknown',
      message: message || '',
      distUpdated,
      distNote,
      restarting: true,
    };
  } catch (err) {
    console.error('[deploy_vps error]', err);
    return {
      ok: false,
      error: `Deploy VPS gagal: ${err?.message || 'periksa log journalctl -u secretfess'}`,
    };
  }
}

function parseDotenvFile(content) {
  const map = {};
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    if (key) map[key] = val;
  }
  return map;
}

async function syncEnvFromVercelToVps(confirmPassword, totpCode) {
  const targetOrigin = getAllowedVercelFallbackOrigin();
  if (!targetOrigin) {
    return {
      ok: false,
      statusCode: 400,
      error: 'VERCEL_FALLBACK_URL tidak valid (harus vercel.secretfess.my.id atau *.vercel.app).',
    };
  }

  const ua = 'SeCretfess-VPS-Sync/1.0';
  let sessionCookie = '';

  try {
    // 1. Authenticate to Vercel fallback with same maintenance credentials
    const loginRes = await fetch(`${targetOrigin}/api/admin-auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': ua },
      body: JSON.stringify({
        action: 'login',
        password: confirmPassword,
        ...(totpCode ? { totpCode } : {}),
      }),
    });
    const loginData = await loginRes.json().catch(() => null);
    if (!loginRes.ok || !loginData?.ok || loginData.role !== 'maintenance') {
      return {
        ok: false,
        statusCode: 502,
        error: loginData?.error || `Gagal login ke Vercel (${loginRes.status}). Pastikan MAINTENANCE_PASSWORD di Vercel sama.`,
      };
    }

    const rawSetCookie = loginRes.headers.get('set-cookie') || '';
    sessionCookie = rawSetCookie.split(';')[0] || '';
    if (!sessionCookie.startsWith('secretfess_session=')) {
      return { ok: false, statusCode: 502, error: 'Cookie sesi tidak diterima dari Vercel.' };
    }

    // 2. Pull live allowlisted ENV JSON from Vercel runtime
    const envRes = await fetch(`${targetOrigin}/api/system-backup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': ua,
        Cookie: sessionCookie,
      },
      body: JSON.stringify({
        action: 'export_env',
        confirmPassword,
        format: 'json',
        includeEmpty: false,
      }),
    });
    const envPayload = await envRes.json().catch(() => null);
    if (!envRes.ok || !envPayload?.env || typeof envPayload.env !== 'object') {
      return {
        ok: false,
        statusCode: 502,
        error: envPayload?.error || `Gagal mengambil ENV dari Vercel (HTTP ${envRes.status}).`,
      };
    }

    // 3. Merge strictly allowlisted keys into /var/www/secretfess/.env atomically
    const appDir = getVpsAppDir();
    const envFilePath = path.join(appDir, '.env');
    const currentMap = fs.existsSync(envFilePath)
      ? parseDotenvFile(fs.readFileSync(envFilePath, 'utf8'))
      : {};

    const merged = { ...currentMap };
    const addedKeys = [];
    const updatedKeys = [];

    for (const [k, v] of Object.entries(envPayload.env)) {
      if (!ALLOWED_ENV_KEY_SET.has(k)) continue;
      if (typeof v !== 'string' || v.length === 0) continue;
      if (!(k in currentMap) || currentMap[k] === '') {
        addedKeys.push(k);
      } else if (currentMap[k] !== v) {
        updatedKeys.push(k);
      }
      merged[k] = v;
    }

    const lines = [
      `# Se.Cretfess VPS Environment (Synced from Vercel)`,
      `# SyncedAt: ${new Date().toISOString()}`,
      ``,
    ];
    for (const g of APP_ENV_GROUPS) {
      const groupLines = [];
      for (const key of g.keys) {
        if (!(key in merged)) continue;
        const val = merged[key];
        groupLines.push(`${key}=${val === '' ? '' : formatDotenvValue(val)}`);
      }
      if (groupLines.length > 0) {
        lines.push(`# --- ${g.group} ---`);
        lines.push(...groupLines);
        lines.push('');
      }
    }

    const changed = addedKeys.length > 0 || updatedKeys.length > 0;
    if (changed) {
      const tmpPath = `${envFilePath}.tmp.${Date.now()}`;
      fs.writeFileSync(tmpPath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, envFilePath);
      fs.chmodSync(envFilePath, 0o600);
    }

    return {
      ok: true,
      syncedCount: Object.keys(envPayload.env).filter((k) => ALLOWED_ENV_KEY_SET.has(k)).length,
      addedKeys,
      updatedKeys,
      restarting: changed,
      message: changed
        ? `ENV tersinkron (${addedKeys.length} baru, ${updatedKeys.length} diubah). Service VPS sedang restart.`
        : 'Seluruh ENV di VPS sudah identik dengan Vercel (tidak ada perubahan).',
    };
  } catch (err) {
    console.error('[sync_env_from_vercel error]', err);
    return {
      ok: false,
      statusCode: 502,
      error: `Gagal sinkronisasi ENV dari Vercel: ${err?.message || 'network error'}`,
    };
  } finally {
    if (sessionCookie) {
      await fetch(`${targetOrigin}/api/admin-auth`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': ua,
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ action: 'logout' }),
      }).catch(() => {});
    }
  }
}

async function triggerVercelDeployHook() {
  const hookUrl = (process.env.VERCEL_DEPLOY_HOOK_URL || '').trim();
  if (!hookUrl) {
    return {
      ok: false,
      statusCode: 400,
      error: 'VERCEL_DEPLOY_HOOK_URL belum diatur. Buat Deploy Hook di Vercel -> Settings -> Git -> Deploy Hooks lalu simpan di ENV.',
    };
  }
  if (!hookUrl.startsWith(ALLOWED_VERCEL_HOOK_PREFIX)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'VERCEL_DEPLOY_HOOK_URL tidak valid (harus URL resmi api.vercel.com/v1/integrations/deploy/...).',
    };
  }

  try {
    const res = await fetch(hookUrl, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        statusCode: 502,
        error: data?.error?.message || `Vercel Deploy Hook merespons HTTP ${res.status}.`,
      };
    }
    return {
      ok: true,
      jobId: data?.job?.id || null,
      state: data?.job?.state || 'PENDING',
      message: 'Build ulang Vercel berhasil dipicu.',
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: 502,
      error: `Gagal menghubungi Vercel Deploy Hook: ${err?.message || 'network error'}`,
    };
  }
}

function getBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

async function isAuthorized(req) {
  const verified = await verifyTokenAsync(getBearerToken(req), req);
  if (verified && verified.role === 'maintenance') {
    return { ok: true, actor: 'maintenance' };
  }

  // Least-privilege CRON_SECRET: ONLY permits mode=cron_telegram (NEVER GET DB dump or POST restore), header-only & timing-safe
  const expectedSecret = (process.env.CRON_SECRET || '').trim();
  const providedSecret = String(req.headers['x-cron-secret'] || '').trim();

  if (req.query.mode === 'cron_telegram') {
    if (!expectedSecret) {
      return { ok: false, actor: null, misconfigured: true };
    }
    if (providedSecret && timingSafeEqualStr(providedSecret, expectedSecret)) {
      return { ok: true, actor: 'cron_telegram_only' };
    }
  }

  return { ok: false, actor: null };
}

async function exportAllCollections() {
  const data = {};
  const counts = {};

  for (const colName of COLLECTIONS) {
    const snap = await getDocs(collection(db, colName));
    const docs = {};
    snap.forEach((d) => {
      docs[d.id] = d.data();
    });
    data[colName] = docs;
    counts[colName] = Object.keys(docs).length;
  }

  return {
    app: 'secretfess',
    version: 1,
    exportedAt: new Date().toISOString(),
    projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'unknown',
    counts,
    collections: data,
  };
}

async function sendBackupToTelegram(backupObj, triggeredBy) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN || process.env.VITE_TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID || process.env.VITE_TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) {
    return { ok: false, error: 'TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID belum diatur.' };
  }

  const dateTag = new Date().toISOString().slice(0, 10);
  const filename = `secretfess-backup-${dateTag}.json`;
  const jsonText = JSON.stringify(backupObj, null, 2);

  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append(
    'caption',
    `💾 <b>BACKUP DATABASE SE.CRETFESS</b>\n` +
    `📅 ${dateTag} • Pemicu: ${triggeredBy}\n` +
    `• Submissions: ${backupObj.counts.submissions || 0}\n` +
    `• Config: ${backupObj.counts.config || 0}\n` +
    `• Scheduled IG: ${backupObj.counts.scheduled_posts || 0}`
  );
  form.append('parse_mode', 'HTML');
  form.append('document', new Blob([jsonText], { type: 'application/json' }), filename);

  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendDocument`, {
    method: 'POST',
    body: form,
  });
  const result = await res.json();
  if (!res.ok || !result.ok) {
    return { ok: false, error: result?.description || `Telegram HTTP ${res.status}` };
  }
  return { ok: true, filename, counts: backupObj.counts };
}

export default async function handler(req, res) {
  if (!applySecurityHeaders(req, res, 'GET,POST,OPTIONS')) return;

  if (req.method === 'OPTIONS') return res.status(200).end();

  const auth = await isAuthorized(req);
  if (!auth.ok) {
    if (auth.misconfigured) {
      return res.status(503).json({
        ok: false,
        error: 'CRON_SECRET belum dikonfigurasi di Environment Variables Vercel.',
      });
    }
    return res.status(401).json({
      ok: false,
      error: 'Akses ditolak. Fitur backup & restore khusus role Maintenance.',
    });
  }

  try {
    // Weekly cron trigger -> ONLY sends backup file to Telegram (rate-limited globally: 1/hour)
    if (req.query.mode === 'cron_telegram') {
      const rl = await checkDistributedRateLimit(req, {
        bucket: 'cron_backup_tg',
        limit: 1,
        windowMs: 60 * 60 * 1000,
        keyOverride: 'global',
      });
      if (!rl.allowed) {
        return res.status(429).json({ ok: false, error: 'Backup otomatis sudah dijalankan dalam 1 jam terakhir.' });
      }
      const backupObj = await exportAllCollections();
      const sent = await sendBackupToTelegram(backupObj, 'Auto-Backup Mingguan');
      return res.status(sent.ok ? 200 : 500).json(sent);
    }

    // Strict least-privilege guard: ALL GET downloads and POST actions require role === 'maintenance'
    if (auth.actor !== 'maintenance') {
      return res.status(403).json({ ok: false, error: 'Forbidden: akses khusus role Maintenance.' });
    }

    // GET: Download full JSON backup
    if (req.method === 'GET') {
      const backupObj = await exportAllCollections();
      const dateTag = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="secretfess-backup-${dateTag}.json"`);
      return res.status(200).send(JSON.stringify(backupObj, null, 2));
    }

    if (req.method === 'POST') {
      const { action, backup } = req.body || {};

      if (action === 'env_status') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        return res.status(200).json(getEnvStatusSummary());
      }

      if (action === 'deploy_status') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        return res.status(200).json(await getDeployStatus());
      }

      if (action === 'deploy_vps' || action === 'sync_env_from_vercel' || action === 'deploy_vercel') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.setHeader('Pragma', 'no-cache');

        const rl = await checkDistributedRateLimit(req, {
          bucket: `maint_${action}`,
          limit: 3,
          windowMs: 15 * 60 * 1000,
        });
        if (!rl.allowed) {
          return res.status(429).json({
            ok: false,
            error: 'Terlalu banyak percobaan deploy/sync. Coba lagi dalam 15 menit.',
          });
        }

        const expectedMaintPass = (process.env.MAINTENANCE_PASSWORD || '').trim();
        const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword.trim() : '';
        if (!expectedMaintPass) {
          return res.status(503).json({
            ok: false,
            error: 'MAINTENANCE_PASSWORD belum dikonfigurasi di server.',
          });
        }
        if (!confirmPassword || !timingSafeEqualStr(confirmPassword, expectedMaintPass)) {
          return res.status(403).json({
            ok: false,
            error: 'Password Maintenance tidak cocok. Konfirmasi ulang untuk menjalankan aksi ini.',
          });
        }

        if (action === 'deploy_vercel') {
          const result = await triggerVercelDeployHook();
          return res.status(result.ok ? 200 : result.statusCode || 500).json(result);
        }

        if (!isVpsRuntime()) {
          return res.status(400).json({
            ok: false,
            error: 'Aksi ini hanya bisa dijalankan saat request sedang dilayani VPS (saat ini berjalan di Vercel fallback).',
          });
        }

        if (action === 'deploy_vps') {
          const result = await executeVpsDeploy();
          if (result.ok) {
            res.status(200).json(result);
            scheduleVpsRestart();
            return;
          }
          return res.status(500).json(result);
        }

        if (action === 'sync_env_from_vercel') {
          const totpCode = typeof req.body?.totpCode === 'string' ? req.body.totpCode.trim() : '';
          const result = await syncEnvFromVercelToVps(confirmPassword, totpCode);
          if (result.ok) {
            res.status(200).json(result);
            if (result.restarting) {
              scheduleVpsRestart();
            }
            return;
          }
          return res.status(result.statusCode || 500).json(result);
        }
      }

      if (action === 'export_env') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.setHeader('Pragma', 'no-cache');

        const rl = await checkDistributedRateLimit(req, {
          bucket: 'env_backup_export',
          limit: 5,
          windowMs: 15 * 60 * 1000,
        });
        if (!rl.allowed) {
          return res.status(429).json({
            ok: false,
            error: 'Terlalu banyak percobaan export ENV. Coba lagi dalam 15 menit.',
          });
        }

        const expectedMaintPass = (process.env.MAINTENANCE_PASSWORD || '').trim();
        const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword.trim() : '';
        if (!expectedMaintPass) {
          return res.status(503).json({
            ok: false,
            error: 'MAINTENANCE_PASSWORD belum dikonfigurasi di server.',
          });
        }
        if (!confirmPassword || !timingSafeEqualStr(confirmPassword, expectedMaintPass)) {
          return res.status(403).json({
            ok: false,
            error: 'Password Maintenance tidak cocok. Konfirmasi ulang untuk mengunduh backup ENV.',
          });
        }

        const allowedFormats = new Set(['dotenv', 'docker_yaml', 'pm2_cjs', 'json']);
        const rawFormat = String(req.body?.format || 'dotenv');
        const format = allowedFormats.has(rawFormat) ? rawFormat : 'dotenv';
        const includeEmpty = Boolean(req.body?.includeEmpty);

        const exported = buildEnvExportPayload(format, includeEmpty);
        res.setHeader('Content-Type', exported.contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
        res.setHeader('X-Export-Filename', exported.filename);
        return res.status(200).send(exported.body);
      }

      if (action === 'send_telegram') {
        const backupObj = await exportAllCollections();
        const sent = await sendBackupToTelegram(backupObj, 'Panel Maintenance');
        return res.status(sent.ok ? 200 : 500).json(sent);
      }

      if (action === 'restore') {
        if (!backup || typeof backup !== 'object' || !backup.collections || typeof backup.collections !== 'object') {
          return res.status(400).json({
            ok: false,
            error: 'Format file backup tidak valid (properti collections tidak ditemukan).',
          });
        }

        const restoredCounts = {};
        for (const colName of COLLECTIONS) {
          const docsMap = backup.collections[colName];
          if (!docsMap || typeof docsMap !== 'object' || Array.isArray(docsMap)) {
            restoredCounts[colName] = 0;
            continue;
          }
          const entries = Object.entries(docsMap).slice(0, 500);
          let count = 0;
          for (const [docId, docData] of entries) {
            if (!SAFE_DOC_ID_RE.test(docId) || FORBIDDEN_KEYS.has(docId)) continue;
            if (!docData || typeof docData !== 'object' || Array.isArray(docData)) continue;
            const cleanDoc = {};
            for (const [k, v] of Object.entries(docData)) {
              if (!FORBIDDEN_KEYS.has(k)) cleanDoc[k] = v;
            }
            await setDoc(doc(db, colName, docId), cleanDoc, { merge: true });
            count++;
          }
          restoredCounts[colName] = count;
        }

        return res.status(200).json({
          ok: true,
          restoredCounts,
          message: 'Restore database selesai (merge aman).',
        });
      }

      return res.status(400).json({ ok: false, error: 'Action tidak dikenal.' });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    console.error('[system-backup error]', err);
    return res.status(500).json({ ok: false, error: 'Backup/Restore gagal diproses.' });
  }
}
