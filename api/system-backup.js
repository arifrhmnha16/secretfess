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
