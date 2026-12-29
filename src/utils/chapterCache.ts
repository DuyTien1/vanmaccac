import type { Chapter } from '../types/xianxia';

const CACHE_DB_NAME = 'vanmaccac_chapter_cache_v1';
const CACHE_STORE_NAME = 'chapters';
const CACHE_DB_VERSION = 1;
const MAX_CACHED_CHAPTERS = 800;

export interface CachedChapterRecord {
  key: string;
  novelId: string;
  chapterId: string;
  number: number;
  title: string;
  rawText: string;
  translatedText: string;
  rawLoaded: boolean;
  translatedLoaded: boolean;
  hasRaw: boolean;
  hasTranslated: boolean;
  rawChapterId?: number;
  sourceUrl?: string;
  updatedAt: number;
  cachedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function isIdbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function makeKey(novelId: string, chapterId: string): string {
  return `${novelId}::${chapterId}`;
}

function openCacheDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!isIdbAvailable()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CACHE_STORE_NAME)) {
        const store = db.createObjectStore(CACHE_STORE_NAME, { keyPath: 'key' });
        store.createIndex('by_novel', 'novelId', { unique: false });
        store.createIndex('by_cached_at', 'cachedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open chapter cache DB'));
    };
  });
  return dbPromise;
}

export async function getCachedChapter(
  novelId: string,
  chapterId: string
): Promise<CachedChapterRecord | null> {
  if (!isIdbAvailable() || !novelId || !chapterId) return null;
  try {
    const db = await openCacheDb();
    return await new Promise<CachedChapterRecord | null>((resolve) => {
      const tx = db.transaction(CACHE_STORE_NAME, 'readonly');
      const req = tx.objectStore(CACHE_STORE_NAME).get(makeKey(novelId, chapterId));
      req.onsuccess = () => resolve((req.result as CachedChapterRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function putCachedChapters(
  novelId: string,
  chapters: Chapter[]
): Promise<void> {
  if (!isIdbAvailable() || !novelId || chapters.length === 0) return;
  try {
    const db = await openCacheDb();
    const now = Date.now();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(CACHE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(CACHE_STORE_NAME);
      for (const ch of chapters) {
        if (!ch?.id) continue;
        const hasRawText = Boolean(ch.rawText && ch.rawText.trim().length > 0);
        const hasTransText = Boolean(ch.translatedText && ch.translatedText.trim().length > 0);
        const rawLoaded = ch.rawLoaded ?? hasRawText;
        const translatedLoaded = ch.translatedLoaded ?? hasTransText;
        if (!rawLoaded && !translatedLoaded) continue;
        const record: CachedChapterRecord = {
          key: makeKey(novelId, ch.id),
          novelId,
          chapterId: ch.id,
          number: ch.number,
          title: ch.title || '',
          rawText: ch.rawText || '',
          translatedText: ch.translatedText || '',
          rawLoaded,
          translatedLoaded,
          hasRaw: ch.hasRaw ?? hasRawText,
          hasTranslated: ch.hasTranslated ?? hasTransText,
          ...(typeof ch.rawChapterId === 'number' ? { rawChapterId: ch.rawChapterId } : {}),
          ...(ch.sourceUrl ? { sourceUrl: ch.sourceUrl } : {}),
          updatedAt: ch.updatedAt || now,
          cachedAt: now,
        };
        store.put(record);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });

    // Opportunistically prune oldest entries if cache grows beyond limit
    void pruneOldestCachedChapters(db);
  } catch {
    // Cache is best-effort
  }
}

export async function putCachedChapter(
  novelId: string,
  chapter: Chapter
): Promise<void> {
  await putCachedChapters(novelId, [chapter]);
}

async function pruneOldestCachedChapters(db: IDBDatabase): Promise<void> {
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(CACHE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(CACHE_STORE_NAME);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = countReq.result - MAX_CACHED_CHAPTERS;
        if (excess <= 0) {
          resolve();
          return;
        }
        let deleted = 0;
        const idx = store.index('by_cached_at');
        const cursorReq = idx.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || deleted >= excess) {
            resolve();
            return;
          }
          cursor.delete();
          deleted += 1;
          cursor.continue();
        };
        cursorReq.onerror = () => resolve();
      };
      countReq.onerror = () => resolve();
    });
  } catch {
    // ignore pruning errors
  }
}
