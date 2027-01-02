import type { Chapter, Novel, NovelReadingProgress } from '../types/xianxia';

const DB_NAME = 'vanmaccac_offline_novels_v1';
const DB_VERSION = 2;
const STORE_NOVELS = 'novels';
const STORE_META = 'meta';
const STORE_CHAPTERS = 'chapters';

export interface OfflineNovelMeta {
  novelId: string;
  title: string;
  chapterCount: number;
  translatedCount: number;
  sizeBytes: number;
  savedAt: number;
}

export interface OfflineChapterRecord {
  key: string;
  novelId: string;
  chapterId: string;
  number: number;
  title: string;
  chapter: Chapter;
  sizeBytes: number;
  savedAt: number;
}

export interface OfflineStorageEstimate {
  usageBytes: number;
  quotaBytes: number;
  supported: boolean;
}

function isIndexedDbAvailable(): boolean {
  return typeof window !== 'undefined' && 'indexedDB' in window;
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('Trình duyệt không hỗ trợ lưu trữ ngoại tuyến (IndexedDB).'));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NOVELS)) {
        db.createObjectStore(STORE_NOVELS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'novelId' });
      }
      if (!db.objectStoreNames.contains(STORE_CHAPTERS)) {
        const chStore = db.createObjectStore(STORE_CHAPTERS, { keyPath: 'key' });
        chStore.createIndex('by_novel', 'novelId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error('Không thể mở bộ nhớ ngoại tuyến trên thiết bị.'));
  });
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function getOfflineStorageEstimate(): Promise<OfflineStorageEstimate> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      return {
        usageBytes: est.usage ?? 0,
        quotaBytes: est.quota ?? 0,
        supported: true,
      };
    }
  } catch {
    // ignore estimate errors
  }
  return { usageBytes: 0, quotaBytes: 0, supported: false };
}

export async function saveNovelOffline(novel: Novel): Promise<OfflineNovelMeta> {
  const serialized = JSON.stringify(novel);
  const sizeBytes = new Blob([serialized]).size;
  const meta: OfflineNovelMeta = {
    novelId: novel.id,
    title: novel.title,
    chapterCount: novel.chapters.length,
    translatedCount: novel.chapters.filter((c) => c.translatedText.trim().length > 0).length,
    sizeBytes,
    savedAt: Date.now(),
  };

  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NOVELS, STORE_META, STORE_CHAPTERS], 'readwrite');
    tx.objectStore(STORE_NOVELS).put(novel);
    tx.objectStore(STORE_META).put(meta);
    const chStore = tx.objectStore(STORE_CHAPTERS);
    const now = Date.now();
    for (const ch of novel.chapters) {
      if (!ch.translatedText.trim() && !ch.rawText.trim()) continue;
      const chBytes = new Blob([JSON.stringify(ch)]).size;
      const rec: OfflineChapterRecord = {
        key: `${novel.id}::${ch.id}`,
        novelId: novel.id,
        chapterId: ch.id,
        number: ch.number,
        title: ch.title,
        chapter: ch,
        sizeBytes: chBytes,
        savedAt: now,
      };
      chStore.put(rec);
    }
    tx.oncomplete = () => {
      db.close();
      resolve(meta);
    };
    tx.onerror = () => {
      const err = tx.error;
      db.close();
      reject(err || new Error('Không thể lưu truyện ngoại tuyến.'));
    };
  });
}

export async function saveChapterRangeOffline(
  novel: Pick<Novel, 'id' | 'title'>,
  chapters: Chapter[],
  onProgress?: (done: number, total: number) => void
): Promise<{ savedCount: number; sizeBytes: number }> {
  const validChapters = chapters.filter(
    (ch) => ch && (ch.translatedText.trim().length > 0 || ch.rawText.trim().length > 0)
  );
  if (validChapters.length === 0) return { savedCount: 0, sizeBytes: 0 };

  const db = await openOfflineDb();
  const now = Date.now();
  let totalBytes = 0;

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_CHAPTERS, STORE_META], 'readwrite');
    const chStore = tx.objectStore(STORE_CHAPTERS);
    validChapters.forEach((ch, idx) => {
      const chBytes = new Blob([JSON.stringify(ch)]).size;
      totalBytes += chBytes;
      const rec: OfflineChapterRecord = {
        key: `${novel.id}::${ch.id}`,
        novelId: novel.id,
        chapterId: ch.id,
        number: ch.number,
        title: ch.title,
        chapter: ch,
        sizeBytes: chBytes,
        savedAt: now,
      };
      chStore.put(rec);
      onProgress?.(idx + 1, validChapters.length);
    });

    const metaReq = tx.objectStore(STORE_META).get(novel.id);
    metaReq.onsuccess = () => {
      const prev = metaReq.result as OfflineNovelMeta | undefined;
      const nextMeta: OfflineNovelMeta = {
        novelId: novel.id,
        title: novel.title,
        chapterCount: Math.max(prev?.chapterCount ?? 0, validChapters.length),
        translatedCount: Math.max(
          prev?.translatedCount ?? 0,
          validChapters.filter((c) => c.translatedText.trim().length > 0).length
        ),
        sizeBytes: Math.max(prev?.sizeBytes ?? 0, totalBytes),
        savedAt: now,
      };
      tx.objectStore(STORE_META).put(nextMeta);
    };

    tx.oncomplete = () => {
      db.close();
      resolve({ savedCount: validChapters.length, sizeBytes: totalBytes });
    };
    tx.onerror = () => {
      const err = tx.error;
      db.close();
      reject(err || new Error('Không thể lưu dải chương ngoại tuyến.'));
    };
  });
}

export async function getOfflineChapter(
  novelId: string,
  chapterId: string
): Promise<Chapter | null> {
  if (!isIndexedDbAvailable() || !novelId || !chapterId) return null;
  try {
    const db = await openOfflineDb();
    return await new Promise<Chapter | null>((resolve) => {
      const tx = db.transaction(STORE_CHAPTERS, 'readonly');
      const req = tx.objectStore(STORE_CHAPTERS).get(`${novelId}::${chapterId}`);
      req.onsuccess = () => {
        const rec = req.result as OfflineChapterRecord | undefined;
        db.close();
        resolve(rec?.chapter ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

export async function getOfflineChapterStats(
  novelId: string
): Promise<{ count: number; sizeBytes: number; chapterIds: string[] }> {
  if (!isIndexedDbAvailable() || !novelId) return { count: 0, sizeBytes: 0, chapterIds: [] };
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_CHAPTERS, 'readonly');
      const idx = tx.objectStore(STORE_CHAPTERS).index('by_novel');
      const req = idx.getAll(novelId);
      req.onsuccess = () => {
        const rows = (req.result as OfflineChapterRecord[]) || [];
        const sizeBytes = rows.reduce((acc, r) => acc + (r.sizeBytes || 0), 0);
        const chapterIds = rows.map((r) => r.chapterId);
        db.close();
        resolve({ count: rows.length, sizeBytes, chapterIds });
      };
      req.onerror = () => {
        db.close();
        resolve({ count: 0, sizeBytes: 0, chapterIds: [] });
      };
    });
  } catch {
    return { count: 0, sizeBytes: 0, chapterIds: [] };
  }
}

export async function removeNovelOffline(novelId: string): Promise<void> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NOVELS, STORE_META, STORE_CHAPTERS], 'readwrite');
    tx.objectStore(STORE_NOVELS).delete(novelId);
    tx.objectStore(STORE_META).delete(novelId);
    const chStore = tx.objectStore(STORE_CHAPTERS);
    const idx = chStore.index('by_novel');
    const req = idx.getAllKeys(novelId);
    req.onsuccess = () => {
      const keys = (req.result as IDBValidKey[]) || [];
      for (const k of keys) chStore.delete(k);
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      const err = tx.error;
      db.close();
      reject(err || new Error('Không thể xóa bản lưu ngoại tuyến.'));
    };
  });
}

export async function getOfflineNovelMetaMap(): Promise<Record<string, OfflineNovelMeta>> {
  if (!isIndexedDbAvailable()) return {};
  const db = await openOfflineDb();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).getAll();
    req.onsuccess = () => {
      const map: Record<string, OfflineNovelMeta> = {};
      const rows = (req.result as OfflineNovelMeta[]) || [];
      for (const row of rows) {
        if (row?.novelId) map[row.novelId] = row;
      }
      db.close();
      resolve(map);
    };
    req.onerror = () => {
      db.close();
      resolve({});
    };
  });
}

export async function loadAllOfflineNovels(): Promise<Novel[]> {
  if (!isIndexedDbAvailable()) return [];
  const db = await openOfflineDb();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NOVELS, 'readonly');
    const req = tx.objectStore(STORE_NOVELS).getAll();
    req.onsuccess = () => {
      const rows = (req.result as Novel[]) || [];
      db.close();
      resolve(rows);
    };
    req.onerror = () => {
      db.close();
      resolve([]);
    };
  });
}

/**
 * Reconciles offline reading progress with cloud progress on reconnect:
 * keeps the newest timestamp and unions readChapterIds & bookmarks safely.
 */
export function reconcileOfflineProgress(
  local: NovelReadingProgress | undefined,
  remote: NovelReadingProgress | undefined
): NovelReadingProgress | undefined {
  if (!local) return remote;
  if (!remote) return local;
  const pickLocal = (local.updatedAt || 0) >= (remote.updatedAt || 0);
  const readSet = new Set<string>([
    ...(Array.isArray(local.readChapterIds) ? local.readChapterIds : []),
    ...(Array.isArray(remote.readChapterIds) ? remote.readChapterIds : []),
  ]);
  const bmMap = new Map<string, NovelReadingProgress['bookmarks'][number]>();
  for (const b of [...(remote.bookmarks || []), ...(local.bookmarks || [])]) {
    if (b?.id) bmMap.set(b.id, b);
  }
  return {
    ...(pickLocal ? local : remote),
    readChapterIds: Array.from(readSet),
    bookmarks: Array.from(bmMap.values()),
    scrollByChapter: {
      ...(remote.scrollByChapter || {}),
      ...(local.scrollByChapter || {}),
    },
    updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0),
  };
}
