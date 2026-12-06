import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { 
  getFirestore, 
  collection, 
  getDocs, 
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query, 
  where, 
  orderBy,
  limit,
  type Firestore 
} from 'firebase/firestore';
import type { Submission } from '../types';

export interface LiveSessionStatus {
  isOpen: boolean;
  isMenfessOpen?: boolean;
  showMenfessToFrom?: boolean;
  sessionNumber: number;
  title: string;
  operatingHours: string;
  quotaTotal: number;
  quotaUsed: number;
  quotaRemaining: number;
  announcement?: string;
}

const MOCK_STORAGE_KEY = 'himasefess_submissions_cache';
const SESSION_STORAGE_KEY = 'himasefess_session_config';

function getStoredSubmissions(): Submission[] {
  try {
    const raw = localStorage.getItem(MOCK_STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function saveStoredSubmissions(subs: Submission[]) {
  try {
    localStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(subs));
  } catch (e) {
    console.warn('Failed to save to local cache:', e);
  }
}

// Check Firebase configuration from Vite environment variables
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
};

const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && 
  firebaseConfig.projectId && 
  !firebaseConfig.apiKey.includes('your_')
);

let app: FirebaseApp | null = null;
let db: Firestore | null = null;

if (isFirebaseConfigured) {
  try {
    app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
    db = getFirestore(app);
  } catch (err) {
    console.warn('Failed to initialize Firebase SDK, using local cache:', err);
  }
}

/**
 * Service to store and retrieve submissions with real Firestore & local cache.
 */
export const submissionService = {
  isLiveFirebase(): boolean {
    return Boolean(db);
  },

  getFirebaseProjectId(): string {
    return firebaseConfig.projectId || 'Local Mode';
  },

  async createSubmission(data: Omit<Submission, 'id' | 'createdAt' | 'status'>): Promise<Submission> {
    const cleanCode = data.trackingCode.trim().toUpperCase().replace(/^#/, '');
    // Strict sender anonymity guarantee: never store real alias when isAnonymous is true
    const safeSenderAlias = data.isAnonymous ? 'Anonim' : (data.senderAlias?.trim() || 'Anonim');
    const newSubmission: Submission = {
      ...data,
      senderAlias: safeSenderAlias,
      trackingCode: cleanCode,
      id: cleanCode,
      status: 'PENDING',
      statusNote: 'Pesanmu sudah masuk antrean dan lagi dicek admin.',
      createdAt: new Date().toISOString()
    };

    if (db) {
      try {
        // Gunakan cleanCode sebagai Doc ID agar 100% identik dengan server backup di api/notify-telegram.js (anti duplikat!)
        await setDoc(doc(db, 'submissions', cleanCode), newSubmission, { merge: true });
      } catch (err) {
        console.error('Firestore setDoc error, saving to local cache:', err);
      }
    }

    const current = getStoredSubmissions().filter((s) => s.trackingCode !== cleanCode);
    current.unshift(newSubmission);
    saveStoredSubmissions(current);

    return newSubmission;
  },

  async getSubmissionByCode(trackingCode: string): Promise<Submission | null> {
    const cleanCode = trackingCode.trim().toUpperCase().replace(/^#/, '');
    if (!/^[A-Z0-9-]{4,24}$/.test(cleanCode)) return null;

    if (db) {
      try {
        // Direct document lookup by canonical ID first (faster + supports locking down collection list rules)
        const directSnap = await getDoc(doc(db, 'submissions', cleanCode));
        if (directSnap.exists()) {
          return { ...(directSnap.data() as Submission), id: directSnap.id };
        }
        const q = query(
          collection(db, 'submissions'), 
          where('trackingCode', '==', cleanCode)
        );
        const querySnapshot = await getDocs(q);
        if (!querySnapshot.empty) {
          const docSnap = querySnapshot.docs[0];
          return { ...(docSnap.data() as Submission), id: docSnap.id };
        }
      } catch (err) {
        console.warn('Firestore query error:', err);
      }
    }

    const localList = getStoredSubmissions();
    const foundLocal = localList.find(s => s.trackingCode.toUpperCase().replace(/^#/, '') === cleanCode);
    return foundLocal || null;
  },

  async getAllSubmissions(): Promise<Submission[]> {
    if (db) {
      try {
        let q;
        try {
          q = query(collection(db, 'submissions'), orderBy('createdAt', 'desc'));
        } catch {
          q = query(collection(db, 'submissions'));
        }
        const querySnapshot = await getDocs(q);
        const byCode = new Map<string, Submission>();
        querySnapshot.forEach((docSnap) => {
          const item = { ...(docSnap.data() as Submission), id: docSnap.id };
          const key = (item.trackingCode || docSnap.id).trim().toUpperCase().replace(/^#/, '');
          const existing = byCode.get(key);
          // Prefer canonical doc where id === trackingCode, or newer status
          if (!existing || docSnap.id === key) {
            byCode.set(key, item);
          }
        });
        const list = Array.from(byCode.values());
        
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        saveStoredSubmissions(list);
        return list;
      } catch (err) {
        console.warn('Firestore getAllSubmissions error:', err);
      }
    }

    return getStoredSubmissions();
  },

  async updateSubmissionStatus(
    id: string, 
    status: Submission['status'], 
    statusNote?: string, 
    instagramPostUrl?: string
  ): Promise<boolean> {
    const now = new Date().toISOString();
    const updateData: Partial<Submission> = {
      status,
      reviewedAt: now
    };
    if (statusNote !== undefined) updateData.statusNote = statusNote;
    if (instagramPostUrl !== undefined) updateData.instagramPostUrl = instagramPostUrl;

    if (db) {
      try {
        const docRef = doc(db, 'submissions', id);
        await updateDoc(docRef, updateData);
      } catch (err) {
        console.warn('Firestore updateDoc error:', err);
      }
    }

    const current = getStoredSubmissions();
    const idx = current.findIndex(s => s.id === id);
    if (idx !== -1) {
      current[idx] = { ...current[idx], ...updateData };
      saveStoredSubmissions(current);
    }

    return true;
  },

  async deleteSubmission(id: string): Promise<boolean> {
    if (db) {
      try {
        const docRef = doc(db, 'submissions', id);
        await deleteDoc(docRef);
      } catch (err) {
        console.warn('Firestore deleteDoc error:', err);
      }
    }

    const current = getStoredSubmissions();
    const filtered = current.filter(s => s.id !== id);
    saveStoredSubmissions(filtered);
    return true;
  },

  async getPostedSubmissions(maxItems = 40): Promise<Submission[]> {
    if (db) {
      try {
        const q = query(
          collection(db, 'submissions'),
          where('status', '==', 'POSTED'),
          limit(maxItems)
        );
        const querySnapshot = await getDocs(q);
        const items: Submission[] = [];
        querySnapshot.forEach((docSnap) => {
          items.push({ ...(docSnap.data() as Submission), id: docSnap.id });
        });
        return items.sort(
          (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        );
      } catch (err) {
        console.warn('Firestore getPostedSubmissions error:', err);
      }
    }

    const list = getStoredSubmissions();
    return list
      .filter((s) => s.status === 'POSTED')
      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
      .slice(0, maxItems);
  },

  async getRecentHighlights(): Promise<Submission[]> {
    if (db) {
      try {
        const q = query(
          collection(db, 'submissions'),
          where('status', 'in', ['POSTED', 'READY']),
          limit(6)
        );
        const querySnapshot = await getDocs(q);
        const items: Submission[] = [];
        querySnapshot.forEach((docSnap) => {
          items.push({ ...(docSnap.data() as Submission), id: docSnap.id });
        });
        if (items.length > 0) return items;
      } catch (err) {
        console.warn('Firestore highlights error:', err);
      }
    }

    const list = getStoredSubmissions();
    return list.filter(s => s.status === 'POSTED' || s.status === 'READY').slice(0, 6);
  },

  clearLocalCache(): void {
    try {
      localStorage.removeItem(MOCK_STORAGE_KEY);
    } catch {
      // ignore
    }
  },

  async getSessionStatus(): Promise<LiveSessionStatus> {
    const defaultConfig: LiveSessionStatus = {
      isOpen: true,
      isMenfessOpen: true,
      showMenfessToFrom: true,
      sessionNumber: 1,
      title: 'Sesi Malam Ini',
      operatingHours: '18:00 – 23:00 WIB',
      quotaTotal: 50,
      quotaUsed: 0,
      quotaRemaining: 50,
      announcement: 'Pengurus HIMASE mengkurasi maksimal 50 kiriman terbaik untuk di-generate menjadi kartu Instagram eksklusif.'
    };

    let base = { ...defaultConfig };
    try {
      const localRaw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (localRaw) {
        base = { ...base, ...JSON.parse(localRaw) };
      }
    } catch {
      // ignore
    }

    if (base.sessionNumber === 12) {
      base.sessionNumber = 1;
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...base, sessionNumber: 1 }));
      } catch {
        // ignore
      }
    }

    let actualUsed = 0;
    if (db) {
      try {
        const sessionRef = doc(db, 'config', 'session');
        const sessionSnap = await getDoc(sessionRef);
        if (sessionSnap.exists()) {
          const remoteData = sessionSnap.data();
          if (remoteData.sessionNumber === 12) {
            remoteData.sessionNumber = 1;
            setDoc(sessionRef, { sessionNumber: 1 }, { merge: true }).catch(() => {});
          }
          base = { ...base, ...remoteData };
        } else {
          setDoc(sessionRef, { sessionNumber: 1 }, { merge: true }).catch(() => {});
        }

        // Count ONLY unique songfess submissions by trackingCode (prevents double-counting old duplicate docs)
        try {
          const songfessQuery = query(
            collection(db, 'submissions'),
            where('type', '==', 'songfess')
          );
          const subsSnap = await getDocs(songfessQuery);
          const uniqueCodes = new Set<string>();
          subsSnap.forEach((d) => {
            const code = String(d.data()?.trackingCode || d.id).trim().toUpperCase();
            uniqueCodes.add(code);
          });
          actualUsed = uniqueCodes.size;
        } catch (queryErr) {
          console.warn('Firestore songfess query error, falling back to client filter:', queryErr);
          const allSubs = await getDocs(collection(db, 'submissions'));
          const uniqueCodes = new Set<string>();
          allSubs.docs.forEach((d) => {
            const data = d.data();
            if (data.type === 'songfess' || Boolean(data.songData)) {
              uniqueCodes.add(String(data.trackingCode || d.id).trim().toUpperCase());
            }
          });
          actualUsed = uniqueCodes.size;
        }
      } catch (err) {
        console.warn('Firestore session status error:', err);
        actualUsed = getStoredSubmissions().filter(s => s.type === 'songfess' || Boolean(s.songData)).length;
      }
    } else {
      actualUsed = getStoredSubmissions().filter(s => s.type === 'songfess' || Boolean(s.songData)).length;
    }

    const quotaTotal = Number(base.quotaTotal) || 50;
    const quotaUsed = actualUsed;
    const quotaRemaining = Math.max(0, quotaTotal - quotaUsed);

    return {
      ...base,
      quotaTotal,
      quotaUsed,
      quotaRemaining
    };
  },

  async updateSessionConfig(config: Partial<LiveSessionStatus>): Promise<boolean> {
    try {
      const existingRaw = localStorage.getItem(SESSION_STORAGE_KEY);
      const existing = existingRaw ? JSON.parse(existingRaw) : {};
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...existing, ...config }));
    } catch {
      // ignore
    }

    if (db) {
      try {
        const sessionRef = doc(db, 'config', 'session');
        await setDoc(sessionRef, config, { merge: true });
        return true;
      } catch (err) {
        console.warn('Firestore updateSessionConfig error:', err);
        return false;
      }
    }
    return true;
  },

  generateTrackingCode(): string {
    // Cryptographically secure 6-char code (~1.07 billion combinations) to prevent tracking-code enumeration
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(6);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    let suffix = '';
    for (let i = 0; i < bytes.length; i++) {
      suffix += alphabet[bytes[i] % alphabet.length];
    }
    return `SF-2026-${suffix}`;
  }
};
