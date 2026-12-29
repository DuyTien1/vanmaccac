import type { Novel } from '../types/xianxia';
import { STORAGE_NOVELS_KEY } from './workspaceBackup';

const IDB_DB_NAME = 'vanmaccac_workspace_db';
const IDB_STORE_NAME = 'workspace_kv';
const IDB_NOVELS_KEY = 'novels_v2';
const IDB_VERSION = 1;

// Keep localStorage mirror only when payload fits comfortably under the ~5MB quota
const SAFE_LOCALSTORAGE_MIRROR_CHAR_LIMIT = 1_500_000;

let memoryLatestNovels: Novel[] | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function isIndexedDBAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openWorkspaceDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDBAvailable()) {
      reject(new Error('IndexedDB không khả dụng trong môi trường này.'));
      return;
    }

    const request = window.indexedDB.open(IDB_DB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        db.createObjectStore(IDB_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Không mở được IndexedDB.'));
  });
}

async function readIdbKey<T>(key: string): Promise<T | null> {
  const db = await openWorkspaceDB();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Không đọc được IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

async function writeIdbKey<T>(key: string, value: T): Promise<void> {
  const db = await openWorkspaceDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = store.put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error('Không ghi được IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

function readLegacyLocalStorageNovels(): Novel[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_NOVELS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Novel[]) : null;
  } catch {
    return null;
  }
}

function tryMirrorNovelsToLocalStorage(novels: Novel[]): void {
  try {
    const serialized = JSON.stringify(novels);
    if (serialized.length <= SAFE_LOCALSTORAGE_MIRROR_CHAR_LIMIT) {
      localStorage.setItem(STORAGE_NOVELS_KEY, serialized);
    } else {
      // Remove stale truncated mirror if library now lives beyond localStorage capacity
      localStorage.removeItem(STORAGE_NOVELS_KEY);
    }
  } catch {
    // QuotaExceededError is expected for very large novels; IndexedDB holds full data
  }
}

export function loadLegacyNovelsSync(fallback: Novel[]): Novel[] {
  const legacy = readLegacyLocalStorageNovels();
  return legacy ?? fallback;
}

export async function loadNovelsFromIndexedDB(fallback: Novel[]): Promise<{
  novels: Novel[];
  source: 'indexeddb' | 'localstorage' | 'fallback';
}> {
  if (isIndexedDBAvailable()) {
    try {
      const fromIdb = await readIdbKey<Novel[]>(IDB_NOVELS_KEY);
      if (Array.isArray(fromIdb)) {
        memoryLatestNovels = fromIdb;
        return { novels: fromIdb, source: 'indexeddb' };
      }
    } catch {
      // Fall through to legacy localStorage migration
    }
  }

  const fromLegacy = readLegacyLocalStorageNovels();
  if (Array.isArray(fromLegacy)) {
    memoryLatestNovels = fromLegacy;
    // Migrate legacy data into IndexedDB immediately
    if (isIndexedDBAvailable()) {
      void writeIdbKey(IDB_NOVELS_KEY, fromLegacy).catch(() => {});
    }
    return { novels: fromLegacy, source: 'localstorage' };
  }

  memoryLatestNovels = fallback;
  return { novels: fallback, source: 'fallback' };
}

export function persistNovelsToLocalStore(novels: Novel[]): Promise<void> {
  memoryLatestNovels = novels;
  tryMirrorNovelsToLocalStorage(novels);

  if (!isIndexedDBAvailable()) {
    return Promise.resolve();
  }

  writeQueue = writeQueue
    .catch(() => {})
    .then(() => writeIdbKey(IDB_NOVELS_KEY, novels))
    .catch(() => {});

  return writeQueue;
}

export function setMemoryLatestNovels(novels: Novel[]): void {
  memoryLatestNovels = novels;
}

export function flushLatestNovelsNow(): void {
  if (!memoryLatestNovels) return;
  tryMirrorNovelsToLocalStorage(memoryLatestNovels);
  if (isIndexedDBAvailable()) {
    void writeIdbKey(IDB_NOVELS_KEY, memoryLatestNovels).catch(() => {});
  }
}

const STORAGE_NOVELS_META_CACHE_KEY = 'vanmaccac_novels_meta_cache_v1';

interface CachedNovelMeta {
  id: string;
  title: string;
  chineseTitle: string;
  author: string;
  realmTag: string;
  synopsis: string;
  coverImage?: string;
  coverWidth?: number;
  coverHeight?: number;
  novelSlug?: string;
  sourceUrl?: string;
  isPublished?: boolean;
  updatedAt: number;
  chapterCount: number;
  translatedCount: number;
  rawCount?: number;
  latestChapterNumber?: number;
}

export function saveNovelsCatalogCache(novels: Novel[]): void {
  try {
    if (!Array.isArray(novels) || novels.length === 0) return;
    const metas: CachedNovelMeta[] = novels.slice(0, 100).map((n) => {
      const safeCover =
        n.coverImage && !n.coverImage.startsWith('data:') && n.coverImage.length <= 2048
          ? n.coverImage
          : undefined;
      const chapters = Array.isArray(n.chapters) ? n.chapters : [];
      const hasList = chapters.length > 0;
      const translatedCount = hasList
        ? chapters.reduce(
            (acc, c) =>
              acc +
              (c.hasTranslated === true || (c.translatedText && c.translatedText.trim().length > 0)
                ? 1
                : 0),
            0
          )
        : n.translatedCount ?? 0;
      const rawCount = hasList
        ? chapters.reduce(
            (acc, c) =>
              acc + (c.hasRaw === true || (c.rawText && c.rawText.trim().length > 0) ? 1 : 0),
            0
          )
        : n.rawCount ?? 0;
      const latestChapterNumber = hasList
        ? chapters.reduce((m, c) => Math.max(m, Number(c.number) || 0), 0)
        : n.latestChapterNumber ?? 0;
      return {
        id: n.id,
        title: n.title,
        chineseTitle: n.chineseTitle || '',
        author: n.author || '',
        realmTag: n.realmTag || 'Tiên Hiệp',
        synopsis: (n.synopsis || '').slice(0, 500),
        ...(safeCover ? { coverImage: safeCover } : {}),
        ...(typeof n.coverWidth === 'number' ? { coverWidth: n.coverWidth } : {}),
        ...(typeof n.coverHeight === 'number' ? { coverHeight: n.coverHeight } : {}),
        ...(n.novelSlug ? { novelSlug: n.novelSlug } : {}),
        ...(n.sourceUrl ? { sourceUrl: n.sourceUrl } : {}),
        ...(typeof n.isPublished === 'boolean' ? { isPublished: n.isPublished } : {}),
        updatedAt: n.updatedAt || Date.now(),
        chapterCount: hasList ? chapters.length : n.chapterCount ?? 0,
        translatedCount,
        rawCount,
        latestChapterNumber,
      };
    });
    localStorage.setItem(STORAGE_NOVELS_META_CACHE_KEY, JSON.stringify(metas));
  } catch {
    // ignore storage quota errors
  }
}

export function loadNovelsCatalogCache(): Novel[] {
  try {
    const raw = localStorage.getItem(STORAGE_NOVELS_META_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as CachedNovelMeta[])
      .filter((m) => m && typeof m.id === 'string' && typeof m.title === 'string')
      .map((m) => ({
        id: m.id,
        title: m.title,
        chineseTitle: m.chineseTitle || '',
        author: m.author || '',
        realmTag: m.realmTag || 'Tiên Hiệp',
        synopsis: m.synopsis || '',
        ...(m.coverImage ? { coverImage: m.coverImage } : {}),
        ...(typeof m.coverWidth === 'number' ? { coverWidth: m.coverWidth } : {}),
        ...(typeof m.coverHeight === 'number' ? { coverHeight: m.coverHeight } : {}),
        ...(m.novelSlug ? { novelSlug: m.novelSlug } : {}),
        ...(m.sourceUrl ? { sourceUrl: m.sourceUrl } : {}),
        ...(typeof m.isPublished === 'boolean' ? { isPublished: m.isPublished } : {}),
        chapters: [],
        chapterCount: Number(m.chapterCount) || 0,
        translatedCount: Number(m.translatedCount) || 0,
        rawCount: Number(m.rawCount) || 0,
        latestChapterNumber: Number(m.latestChapterNumber) || 0,
        tocLoaded: false,
        chaptersHydrated: false,
        updatedAt: m.updatedAt || Date.now(),
        syncStatus: 'synced' as const,
        lastSyncedAt: m.updatedAt || Date.now(),
      }));
  } catch {
    return [];
  }
}
