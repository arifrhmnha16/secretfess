import type { SubmissionType } from '../types';

export interface SavedTicketItem {
  code: string;
  type: SubmissionType;
  preview: string;
  savedAt: number;
  expiresAt: number;
}

const STORAGE_KEY = 'secretfess_ticket_history_v1';
export const TICKET_RETENTION_DAYS = 7;
export const TICKET_TTL_MS = TICKET_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const MAX_STORED_TICKETS = 20;

function normalizeCode(raw: string): string {
  return String(raw || '').trim().toUpperCase().replace(/^#/, '');
}

function writeRaw(items: SavedTicketItem[]): void {
  try {
    if (items.length === 0) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // ignore private browsing / storage quota errors
  }
}

/** Reads local device ticket history and automatically purges any entry older than 7 days. */
export function getTicketHistory(now = Date.now()): SavedTicketItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      localStorage.removeItem(STORAGE_KEY);
      return [];
    }

    const valid: SavedTicketItem[] = [];
    let pruned = false;

    for (const item of parsed) {
      if (!item || typeof item !== 'object') {
        pruned = true;
        continue;
      }
      const code = normalizeCode(item.code);
      const savedAt = Number(item.savedAt);
      const expiresAt = Number(item.expiresAt) || (savedAt + TICKET_TTL_MS);
      const isExpired =
        !code ||
        !Number.isFinite(savedAt) ||
        now >= expiresAt ||
        now - savedAt >= TICKET_TTL_MS;

      if (isExpired) {
        pruned = true;
        continue;
      }

      valid.push({
        code,
        type: item.type === 'songfess' ? 'songfess' : 'menfess',
        preview: String(item.preview || '').trim().slice(0, 64),
        savedAt,
        expiresAt
      });
    }

    valid.sort((a, b) => b.savedAt - a.savedAt);
    const bounded = valid.slice(0, MAX_STORED_TICKETS);

    if (pruned || bounded.length !== parsed.length) {
      writeRaw(bounded);
    }

    return bounded;
  } catch {
    return [];
  }
}

/** Saves a ticket locally on this device with a strict 7-day expiry. */
export function saveTicketToHistory(input: {
  code: string;
  type: SubmissionType;
  preview?: string;
}): SavedTicketItem[] {
  const code = normalizeCode(input.code);
  if (!code) return getTicketHistory();

  const now = Date.now();
  const current = getTicketHistory(now).filter((item) => item.code !== code);
  const entry: SavedTicketItem = {
    code,
    type: input.type === 'songfess' ? 'songfess' : 'menfess',
    preview: String(input.preview || '').replace(/\s+/g, ' ').trim().slice(0, 64),
    savedAt: now,
    expiresAt: now + TICKET_TTL_MS
  };

  const next = [entry, ...current].slice(0, MAX_STORED_TICKETS);
  writeRaw(next);
  return next;
}

export function removeTicketFromHistory(code: string): SavedTicketItem[] {
  const target = normalizeCode(code);
  const next = getTicketHistory().filter((item) => item.code !== target);
  writeRaw(next);
  return next;
}

export function clearTicketHistory(): void {
  writeRaw([]);
}

export function formatTicketRemaining(expiresAt: number, now = Date.now()): string {
  const diffMs = Math.max(0, expiresAt - now);
  const hours = Math.ceil(diffMs / (60 * 60 * 1000));
  if (hours < 24) {
    return hours <= 1 ? 'Sisa <1 jam' : `Sisa ${hours} jam`;
  }
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  return `Sisa ${Math.min(TICKET_RETENTION_DAYS, days)} hari`;
}
