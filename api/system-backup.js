import { initializeApp, getApps } from 'firebase/app';
import {
  getFirestore,
  collection,
  getDocs,
  doc,
  setDoc,
} from 'firebase/firestore';
import { verifyToken } from './admin-auth.js';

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

const COLLECTIONS = ['submissions', 'settings', 'scheduled_posts'];

function getBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

function isAuthorized(req) {
  const verified = verifyToken(getBearerToken(req));
  if (verified && verified.role === 'maintenance') {
    return { ok: true, actor: 'maintenance' };
  }

  // Allow scheduled GitHub Actions backup if CRON_SECRET matches (or if mode=cron_telegram and no CRON_SECRET set)
  const expectedSecret = process.env.CRON_SECRET || '';
  const providedSecret =
    req.headers['x-cron-secret'] ||
    req.query.secret ||
    '';

  if (expectedSecret && String(providedSecret) === expectedSecret) {
    return { ok: true, actor: 'cron' };
  }

  // If caller explicitly triggers weekly Telegram backup and CRON_SECRET is not configured,
  // only allow the send_telegram action (never expose raw DB download publicly!).
  if (!expectedSecret && req.query.mode === 'cron_telegram') {
    return { ok: true, actor: 'cron_telegram_only' };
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
    `• Settings: ${backupObj.counts.settings || 0}\n` +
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
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Cron-Secret');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const auth = isAuthorized(req);
  if (!auth.ok) {
    return res.status(401).json({
      ok: false,
      error: 'Akses ditolak. Fitur backup & restore khusus role Maintenance.',
    });
  }

  try {
    // Weekly cron trigger -> ONLY sends backup file to Telegram (never returns raw DB in HTTP body)
    if (req.query.mode === 'cron_telegram') {
      const backupObj = await exportAllCollections();
      const sent = await sendBackupToTelegram(backupObj, 'Auto-Backup Mingguan');
      return res.status(sent.ok ? 200 : 500).json(sent);
    }

    if (auth.actor === 'cron_telegram_only') {
      return res.status(403).json({ ok: false, error: 'Forbidden' });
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
        if (!backup || typeof backup !== 'object' || !backup.collections) {
          return res.status(400).json({
            ok: false,
            error: 'Format file backup tidak valid (properti collections tidak ditemukan).',
          });
        }

        const restoredCounts = {};
        for (const colName of COLLECTIONS) {
          const docsMap = backup.collections[colName];
          if (!docsMap || typeof docsMap !== 'object') {
            restoredCounts[colName] = 0;
            continue;
          }
          let count = 0;
          for (const [docId, docData] of Object.entries(docsMap)) {
            if (!docId || !docData || typeof docData !== 'object') continue;
            await setDoc(doc(db, colName, docId), docData, { merge: true });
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
    return res.status(500).json({ ok: false, error: err?.message || 'Backup/Restore gagal.' });
  }
}
