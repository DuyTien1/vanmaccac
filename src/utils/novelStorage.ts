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

export function flushLatestNovelsNow(): void {
  if (!memoryLatestNovels) return;
  tryMirrorNovelsToLocalStorage(memoryLatestNovels);
  if (isIndexedDBAvailable()) {
    void writeIdbKey(IDB_NOVELS_KEY, memoryLatestNovels).catch(() => {});
  }
}
