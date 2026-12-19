import type { Novel } from '../types/xianxia';

const DB_NAME = 'vanmaccac_offline_novels_v1';
const DB_VERSION = 1;
const STORE_NOVELS = 'novels';
const STORE_META = 'meta';

export interface OfflineNovelMeta {
  novelId: string;
  title: string;
  chapterCount: number;
  translatedCount: number;
  sizeBytes: number;
  savedAt: number;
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
    const tx = db.transaction([STORE_NOVELS, STORE_META], 'readwrite');
    tx.objectStore(STORE_NOVELS).put(novel);
    tx.objectStore(STORE_META).put(meta);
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

export async function removeNovelOffline(novelId: string): Promise<void> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NOVELS, STORE_META], 'readwrite');
    tx.objectStore(STORE_NOVELS).delete(novelId);
    tx.objectStore(STORE_META).delete(novelId);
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
