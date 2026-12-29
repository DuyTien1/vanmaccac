import type { NovelReadingProgress } from '../types/xianxia';

const READER_ID_STORAGE_KEY = 'vanmaccac_reader_id_v1';
const READER_ID_COOKIE = 'vmc_reader_id';
const SYNC_CODE_STORAGE_KEY = 'vanmaccac_reader_sync_code_v1';
const SYNC_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SYNC_CODE_RE = /^VMC-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

function randomUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${name}=`;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length)) || null;
    }
  }
  return null;
}

function writeCookie(name: string, value: string, maxAgeDays = 365): void {
  if (typeof document === 'undefined') return;
  try {
    const maxAge = maxAgeDays * 86400;
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Lax`;
  } catch {
    // ignore cookie errors
  }
}

/**
 * Unique per-browser anonymous reader ID (persisted in localStorage + 1-year cookie backup).
 * Ensures every guest device stays strictly isolated from DEFAULT_WORKSPACE_USER_ID.
 */
export function getOrCreateReaderId(): string {
  if (typeof window === 'undefined') return '';
  let existing: string | null = null;
  try {
    existing = window.localStorage.getItem(READER_ID_STORAGE_KEY);
  } catch {
    existing = null;
  }
  if (!existing) {
    existing = readCookie(READER_ID_COOKIE);
  }
  if (existing && /^[a-f0-9-]{16,64}$/i.test(existing)) {
    try {
      window.localStorage.setItem(READER_ID_STORAGE_KEY, existing);
    } catch {
      // ignore storage errors
    }
    writeCookie(READER_ID_COOKIE, existing);
    return existing;
  }
  const fresh = randomUuidV4();
  try {
    window.localStorage.setItem(READER_ID_STORAGE_KEY, fresh);
  } catch {
    // ignore storage errors
  }
  writeCookie(READER_ID_COOKIE, fresh);
  return fresh;
}

export function generateSyncCode(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 8; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let body = '';
  for (let i = 0; i < 8; i++) {
    body += SYNC_CODE_ALPHABET[bytes[i] % SYNC_CODE_ALPHABET.length];
  }
  return `VMC-${body.slice(0, 4)}-${body.slice(4, 8)}`;
}

export function normalizeSyncCode(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  let body = cleaned;
  if (body.startsWith('VMC')) {
    body = body.slice(3);
  }
  if (body.length !== 8) return null;
  const formatted = `VMC-${body.slice(0, 4)}-${body.slice(4, 8)}`;
  return SYNC_CODE_RE.test(formatted) ? formatted : null;
}

export function getSavedSyncCode(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SYNC_CODE_STORAGE_KEY);
    return raw ? normalizeSyncCode(raw) : null;
  } catch {
    return null;
  }
}

export function saveSyncCode(code: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!code) {
      window.localStorage.removeItem(SYNC_CODE_STORAGE_KEY);
      return;
    }
    const normalized = normalizeSyncCode(code);
    if (normalized) {
      window.localStorage.setItem(SYNC_CODE_STORAGE_KEY, normalized);
    }
  } catch {
    // ignore storage errors
  }
}

export function buildSyncShareUrl(syncCode: string): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.searchParams.set('sync', syncCode);
  return url.toString();
}

export async function pullGuestSyncProgress(
  syncCode: string
): Promise<Record<string, NovelReadingProgress>> {
  const normalized = normalizeSyncCode(syncCode);
  if (!normalized) {
    throw new Error('Mã đồng bộ không hợp lệ (định dạng: VMC-XXXX-XXXX).');
  }
  const res = await fetch('/api/reader/progress', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'pull',
      syncCode: normalized,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    progressMap?: Record<string, NovelReadingProgress>;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Không thể tải tiến độ đọc từ mã đồng bộ.');
  }
  return data.progressMap && typeof data.progressMap === 'object' ? data.progressMap : {};
}

export async function pushGuestSyncProgressBatch(
  syncCode: string,
  progressMap: Record<string, NovelReadingProgress>
): Promise<number> {
  const normalized = normalizeSyncCode(syncCode);
  if (!normalized) {
    throw new Error('Mã đồng bộ không hợp lệ (định dạng: VMC-XXXX-XXXX).');
  }
  const items = Object.entries(progressMap)
    .filter(([novelId, prog]) => Boolean(novelId) && prog && typeof prog === 'object')
    .map(([novelId, progress]) => ({
      novelId,
      progress: {
        ...progress,
        novelId,
        updatedAt: Number(progress.updatedAt) || Date.now(),
      },
    }));

  if (items.length === 0) return 0;

  let savedTotal = 0;
  for (let i = 0; i < items.length; i += 50) {
    const chunk = items.slice(i, i + 50);
    const res = await fetch('/api/reader/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'push',
        syncCode: normalized,
        items: chunk,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      saved?: number;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Không thể lưu tiến độ đọc lên mã đồng bộ.');
    }
    savedTotal += Number(data.saved) || chunk.length;
  }
  return savedTotal;
}

export async function pushSingleGuestSyncProgress(
  syncCode: string,
  novelId: string,
  progress: NovelReadingProgress
): Promise<void> {
  if (!novelId) return;
  await pushGuestSyncProgressBatch(syncCode, { [novelId]: progress });
}
