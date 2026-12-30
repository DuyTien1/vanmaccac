const REV_DB_NAME = 'vanmaccac_chapter_revisions_v1';
const REV_STORE_NAME = 'revisions';
const REV_DB_VERSION = 1;
const MAX_REVISIONS_PER_CHAPTER = 5;

export type ChapterRevisionReason = 'ai_translate' | 'ai_repair' | 'manual_edit' | 'bulk_replace' | 'restore';

export interface ChapterRevisionRecord {
  id: string;
  chapterKey: string;
  novelId: string;
  chapterId: string;
  title: string;
  translatedText: string;
  reason: ChapterRevisionReason;
  createdAt: number;
}

let revDbPromise: Promise<IDBDatabase> | null = null;

function isIdbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function makeChapterKey(novelId: string, chapterId: string): string {
  return `${novelId}::${chapterId}`;
}

function openRevisionDb(): Promise<IDBDatabase> {
  if (revDbPromise) return revDbPromise;
  revDbPromise = new Promise((resolve, reject) => {
    if (!isIdbAvailable()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(REV_DB_NAME, REV_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(REV_STORE_NAME)) {
        const store = db.createObjectStore(REV_STORE_NAME, { keyPath: 'id' });
        store.createIndex('by_chapter', 'chapterKey', { unique: false });
        store.createIndex('by_created', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        revDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      revDbPromise = null;
      reject(req.error ?? new Error('Failed to open revision DB'));
    };
  });
  return revDbPromise;
}

export async function saveChapterRevisionSnapshot(params: {
  novelId: string;
  chapterId: string;
  title: string;
  translatedText: string;
  reason: ChapterRevisionReason;
}): Promise<void> {
  const cleanText = params.translatedText?.trim() || '';
  if (!isIdbAvailable() || !params.novelId || !params.chapterId || !cleanText) return;
  try {
    const db = await openRevisionDb();
    const chapterKey = makeChapterKey(params.novelId, params.chapterId);

    // Avoid storing duplicate consecutive snapshot with identical text
    const existing = await listChapterRevisions(params.novelId, params.chapterId);
    if (existing[0] && existing[0].translatedText === params.translatedText) {
      return;
    }

    const record: ChapterRevisionRecord = {
      id: `${chapterKey}::${Date.now()}::${Math.random().toString(36).slice(2, 6)}`,
      chapterKey,
      novelId: params.novelId,
      chapterId: params.chapterId,
      title: params.title || '',
      translatedText: params.translatedText,
      reason: params.reason,
      createdAt: Date.now(),
    };

    await new Promise<void>((resolve) => {
      const tx = db.transaction(REV_STORE_NAME, 'readwrite');
      const store = tx.objectStore(REV_STORE_NAME);
      store.put(record);
      const stale = [record, ...existing].slice(MAX_REVISIONS_PER_CHAPTER);
      for (const old of stale) {
        store.delete(old.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Snapshot storage is best-effort and must never block editing/translation
  }
}

export async function listChapterRevisions(
  novelId: string,
  chapterId: string
): Promise<ChapterRevisionRecord[]> {
  if (!isIdbAvailable() || !novelId || !chapterId) return [];
  try {
    const db = await openRevisionDb();
    const chapterKey = makeChapterKey(novelId, chapterId);
    return await new Promise<ChapterRevisionRecord[]>((resolve) => {
      const tx = db.transaction(REV_STORE_NAME, 'readonly');
      const idx = tx.objectStore(REV_STORE_NAME).index('by_chapter');
      const req = idx.getAll(chapterKey);
      req.onsuccess = () => {
        const items = ((req.result as ChapterRevisionRecord[]) || []).sort(
          (a, b) => b.createdAt - a.createdAt
        );
        resolve(items);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export function formatRevisionReason(reason: ChapterRevisionReason): string {
  switch (reason) {
    case 'ai_translate':
      return 'Trước khi AI dịch lại';
    case 'ai_repair':
      return 'Trước khi AI sửa đoạn';
    case 'bulk_replace':
      return 'Trước khi thay thế hàng loạt';
    case 'restore':
      return 'Trước khi khôi phục bản cũ';
    case 'manual_edit':
    default:
      return 'Bản lưu thủ công';
  }
}
