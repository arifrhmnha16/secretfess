const DEFAULT_INSTAGRAM_URL = 'https://instagram.com/se.cretfess';

export function isValidInstagramUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'instagram.com' || host === 'www.instagram.com' || host === 'instagr.am';
  } catch {
    return false;
  }
}

export function getSafeInstagramUrl(rawUrl?: string | null, fallback = DEFAULT_INSTAGRAM_URL): string {
  if (isValidInstagramUrl(rawUrl)) {
    return String(rawUrl).trim();
  }
  return fallback;
}
