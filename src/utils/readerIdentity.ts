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

export interface ProgressPushOptions {
  keepalive?: boolean;
}

const ACTIVE_PROGRESS_STORAGE_KEY = 'vanmaccac_reading_progress_v1';
const PROGRESS_OWNER_STORAGE_KEY = 'vanmaccac_progress_owner_v1';
const GUEST_PROGRESS_BACKUP_KEY = 'vanmaccac_progress_guest_backup_v1';
const DIRTY_PROGRESS_QUEUE_KEY = 'vanmaccac_dirty_progress_v1';

function readProgressRecord(key: string): Record<string, NovelReadingProgress> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, NovelReadingProgress>)
      : {};
  } catch {
    return {};
  }
}

function writeProgressRecord(key: string, map: Record<string, NovelReadingProgress>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function readActiveProgressMap(): Record<string, NovelReadingProgress> {
  return readProgressRecord(ACTIVE_PROGRESS_STORAGE_KEY);
}

export function writeActiveProgressMap(map: Record<string, NovelReadingProgress>): void {
  writeProgressRecord(ACTIVE_PROGRESS_STORAGE_KEY, map);
}

export function readGuestBackupProgressMap(): Record<string, NovelReadingProgress> {
  return readProgressRecord(GUEST_PROGRESS_BACKUP_KEY);
}

export function writeGuestBackupProgressMap(map: Record<string, NovelReadingProgress>): void {
  writeProgressRecord(GUEST_PROGRESS_BACKUP_KEY, map);
}

export function getSavedProgressOwner(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(PROGRESS_OWNER_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function setSavedProgressOwner(ownerKey: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!ownerKey) {
      window.localStorage.removeItem(PROGRESS_OWNER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(PROGRESS_OWNER_STORAGE_KEY, ownerKey);
    }
  } catch {
    // ignore storage errors
  }
}

export function readDirtyProgressIds(ownerKey: string): string[] {
  if (typeof window === 'undefined' || !ownerKey) return [];
  try {
    const raw = window.localStorage.getItem(DIRTY_PROGRESS_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const list = parsed?.[ownerKey];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && Boolean(x)) : [];
  } catch {
    return [];
  }
}

export function markDirtyProgressId(ownerKey: string, novelId: string): void {
  if (typeof window === 'undefined' || !ownerKey || !novelId) return;
  try {
    const raw = window.localStorage.getItem(DIRTY_PROGRESS_QUEUE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    const existing = Array.isArray(parsed[ownerKey]) ? parsed[ownerKey] : [];
    if (!existing.includes(novelId)) {
      parsed[ownerKey] = [...existing, novelId].slice(-100);
      window.localStorage.setItem(DIRTY_PROGRESS_QUEUE_KEY, JSON.stringify(parsed));
    }
  } catch {
    // ignore storage errors
  }
}

export function clearDirtyProgressIds(ownerKey: string, novelIds: string[]): void {
  if (typeof window === 'undefined' || !ownerKey || novelIds.length === 0) return;
  try {
    const raw = window.localStorage.getItem(DIRTY_PROGRESS_QUEUE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, string[]>;
    const existing = Array.isArray(parsed[ownerKey]) ? parsed[ownerKey] : [];
    const removeSet = new Set(novelIds);
    const next = existing.filter((id) => !removeSet.has(id));
    if (next.length > 0) {
      parsed[ownerKey] = next;
    } else {
      delete parsed[ownerKey];
    }
    window.localStorage.setItem(DIRTY_PROGRESS_QUEUE_KEY, JSON.stringify(parsed));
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
  progressMap: Record<string, NovelReadingProgress>,
  options?: ProgressPushOptions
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
    const bodyStr = JSON.stringify({
      action: 'push',
      syncCode: normalized,
      items: chunk,
    });
    const useKeepalive = Boolean(options?.keepalive && bodyStr.length < 60_000);
    const res = await fetch('/api/reader/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: useKeepalive,
      body: bodyStr,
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
  progress: NovelReadingProgress,
  options?: ProgressPushOptions
): Promise<void> {
  if (!novelId) return;
  await pushGuestSyncProgressBatch(syncCode, { [novelId]: progress }, options);
}

export async function pullAdminAccountProgress(
  token: string
): Promise<Record<string, NovelReadingProgress>> {
  if (!token) return {};
  const res = await fetch('/api/reader/progress', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Admin-Token': token,
    },
    body: JSON.stringify({
      action: 'account_pull',
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    progressMap?: Record<string, NovelReadingProgress>;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Không thể tải tiến độ đọc của tài khoản.');
  }
  return data.progressMap && typeof data.progressMap === 'object' ? data.progressMap : {};
}

export async function pushAdminAccountProgressBatch(
  token: string,
  progressMap: Record<string, NovelReadingProgress>,
  options?: ProgressPushOptions
): Promise<number> {
  if (!token) return 0;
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
    const bodyStr = JSON.stringify({
      action: 'account_push',
      items: chunk,
    });
    const useKeepalive = Boolean(options?.keepalive && bodyStr.length < 60_000);
    const res = await fetch('/api/reader/progress', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Admin-Token': token,
      },
      keepalive: useKeepalive,
      body: bodyStr,
    });
    const data = (await res.json().catch(() => ({}))) as {
      saved?: number;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Không thể lưu tiến độ đọc của tài khoản.');
    }
    savedTotal += Number(data.saved) || chunk.length;
  }
  return savedTotal;
}

export async function pushSingleAdminAccountProgress(
  token: string,
  novelId: string,
  progress: NovelReadingProgress,
  options?: ProgressPushOptions
): Promise<void> {
  if (!token || !novelId) return;
  await pushAdminAccountProgressBatch(token, { [novelId]: progress }, options);
}
