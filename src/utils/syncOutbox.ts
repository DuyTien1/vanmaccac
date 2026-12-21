export type OutboxFieldScope = 'translated' | 'raw' | 'both';

export interface OutboxChapterEntry {
  key: string; // `${novelId}::${chapterId}`
  novelId: string;
  chapterId: string;
  novelTitle?: string;
  novelSlug?: string;
  number: number;
  title: string;
  translatedText?: string;
  rawText?: string;
  rawChapterId?: number;
  sourceUrl?: string;
  fields: OutboxFieldScope;
  updatedAt: number;
  baseUpdatedAt?: number;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
  createdAt: number;
}

export interface OutboxSnapshot {
  pendingCount: number;
  dueCount: number;
  failedCount: number;
  isFlushing: boolean;
  lastFlushedAt: number | null;
  lastError: string | null;
  entries: OutboxChapterEntry[];
}

export interface FlushResult {
  syncedCount: number;
  conflictCount: number;
  failedCount: number;
  remainingCount: number;
  error?: string;
}

const OUTBOX_DB_NAME = 'vanmaccac_sync_outbox_v1';
const OUTBOX_DB_VERSION = 1;
const STORE_CHAPTERS = 'pending_chapters';
const MAX_BATCH_PER_NOVEL = 10;
const RETRY_DELAYS_MS = [5_000, 15_000, 45_000, 120_000, 300_000];

const NON_WHITESPACE_RE = /\S/;

function isIdbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function makeKey(novelId: string, chapterId: string): string {
  return `${novelId}::${chapterId}`;
}

function computeRetryDelay(attempts: number): number {
  const idx = Math.max(0, Math.min(RETRY_DELAYS_MS.length - 1, attempts - 1));
  return RETRY_DELAYS_MS[idx];
}

function openOutboxDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIdbAvailable()) {
      reject(new Error('IndexedDB không khả dụng.'));
      return;
    }
    const req = window.indexedDB.open(OUTBOX_DB_NAME, OUTBOX_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CHAPTERS)) {
        const store = db.createObjectStore(STORE_CHAPTERS, { keyPath: 'key' });
        store.createIndex('by_novel', 'novelId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không thể mở hàng đợi Outbox.'));
  });
}

// In-memory mirror for fast snapshot reads & listener notifications without UI thrash
const memoryEntries = new Map<string, OutboxChapterEntry>();
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
let flushing = false;
let lastFlushedAt: number | null = null;
let lastGlobalError: string | null = null;
const listeners = new Set<(snapshot: OutboxSnapshot) => void>();

function buildSnapshot(): OutboxSnapshot {
  const now = Date.now();
  const entries = Array.from(memoryEntries.values()).sort((a, b) => a.updatedAt - b.updatedAt);
  let dueCount = 0;
  let failedCount = 0;
  for (const e of entries) {
    if (e.attempts > 0 && e.lastError) failedCount++;
    if (e.nextRetryAt <= now) dueCount++;
  }
  return {
    pendingCount: entries.length,
    dueCount,
    failedCount,
    isFlushing: flushing,
    lastFlushedAt,
    lastError: lastGlobalError,
    entries,
  };
}

function emitSnapshot(): void {
  if (listeners.size === 0) return;
  const snap = buildSnapshot();
  listeners.forEach((cb) => {
    try {
      cb(snap);
    } catch {
      // ignore subscriber errors
    }
  });
}

export function getOutboxSnapshot(): OutboxSnapshot {
  return buildSnapshot();
}

export function subscribeOutbox(listener: (snapshot: OutboxSnapshot) => void): () => void {
  listeners.add(listener);
  listener(buildSnapshot());
  return () => {
    listeners.delete(listener);
  };
}

async function idbPutEntries(entries: OutboxChapterEntry[]): Promise<void> {
  if (!isIdbAvailable() || entries.length === 0) return;
  const db = await openOutboxDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
      const store = tx.objectStore(STORE_CHAPTERS);
      for (const entry of entries) {
        store.put(entry);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Lỗi ghi Outbox.'));
    });
  } finally {
    db.close();
  }
}

async function idbDeleteKeys(keys: string[]): Promise<void> {
  if (!isIdbAvailable() || keys.length === 0) return;
  const db = await openOutboxDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
      const store = tx.objectStore(STORE_CHAPTERS);
      for (const k of keys) {
        store.delete(k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Lỗi xóa mục Outbox.'));
    });
  } finally {
    db.close();
  }
}

export async function hydrateOutbox(): Promise<OutboxSnapshot> {
  if (hydrated) return buildSnapshot();
  if (hydratePromise) {
    await hydratePromise;
    return buildSnapshot();
  }

  hydratePromise = (async () => {
    if (!isIdbAvailable()) {
      hydrated = true;
      return;
    }
    try {
      const db = await openOutboxDb();
      try {
        const rows = await new Promise<OutboxChapterEntry[]>((resolve, reject) => {
          const tx = db.transaction(STORE_CHAPTERS, 'readonly');
          const req = tx.objectStore(STORE_CHAPTERS).getAll();
          req.onsuccess = () => resolve((req.result as OutboxChapterEntry[]) || []);
          req.onerror = () => reject(req.error);
        });
        for (const row of rows) {
          if (row?.key && row.novelId && row.chapterId && !memoryEntries.has(row.key)) {
            memoryEntries.set(row.key, row);
          }
        }
      } finally {
        db.close();
      }
    } catch {
      // Keep memory-only fallback if IDB is blocked
    } finally {
      hydrated = true;
      emitSnapshot();
    }
  })();

  await hydratePromise;
  return buildSnapshot();
}

export interface EnqueueChapterInput {
  novelId: string;
  novelTitle?: string;
  novelSlug?: string;
  chapterId: string;
  number: number;
  title: string;
  field: 'translated' | 'raw';
  text: string;
  rawChapterId?: number;
  sourceUrl?: string;
  updatedAt: number;
  baseUpdatedAt?: number;
}

export async function enqueueOutboxChapters(items: EnqueueChapterInput[]): Promise<void> {
  if (items.length === 0) return;
  const now = Date.now();
  const toPersist: OutboxChapterEntry[] = [];

  for (const item of items) {
    // Protect against accidentally overwriting non-empty cloud translations with empty text
    if (item.field === 'translated' && !NON_WHITESPACE_RE.test(item.text || '')) {
      continue;
    }
    const key = makeKey(item.novelId, item.chapterId);
    const existing = memoryEntries.get(key);

    const nextFields: OutboxFieldScope = !existing
      ? item.field
      : existing.fields === item.field
      ? item.field
      : 'both';

    const merged: OutboxChapterEntry = {
      key,
      novelId: item.novelId,
      chapterId: item.chapterId,
      novelTitle: item.novelTitle ?? existing?.novelTitle,
      novelSlug: item.novelSlug ?? existing?.novelSlug,
      number: item.number,
      title: item.title,
      translatedText:
        item.field === 'translated' ? item.text : existing?.translatedText,
      rawText: item.field === 'raw' ? item.text : existing?.rawText,
      rawChapterId:
        typeof item.rawChapterId === 'number' ? item.rawChapterId : existing?.rawChapterId,
      sourceUrl: item.sourceUrl ?? existing?.sourceUrl,
      fields: nextFields,
      updatedAt: item.updatedAt || now,
      baseUpdatedAt: existing?.baseUpdatedAt ?? item.baseUpdatedAt,
      attempts: 0,
      nextRetryAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt ?? now,
    };

    memoryEntries.set(key, merged);
    toPersist.push(merged);
  }

  if (toPersist.length === 0) return;
  emitSnapshot();
  await idbPutEntries(toPersist).catch(() => {});
}

export async function removeOutboxEntriesForNovel(novelId: string): Promise<void> {
  const keys: string[] = [];
  memoryEntries.forEach((entry, key) => {
    if (entry.novelId === novelId) {
      keys.push(key);
    }
  });
  for (const k of keys) {
    memoryEntries.delete(k);
  }
  if (keys.length > 0) {
    emitSnapshot();
    await idbDeleteKeys(keys).catch(() => {});
  }
}

export async function removeOutboxEntry(novelId: string, chapterId: string): Promise<void> {
  const key = makeKey(novelId, chapterId);
  if (!memoryEntries.has(key)) return;
  memoryEntries.delete(key);
  emitSnapshot();
  await idbDeleteKeys([key]).catch(() => {});
}

export async function resetOutboxRetryTimers(novelId?: string): Promise<void> {
  const now = Date.now();
  const updated: OutboxChapterEntry[] = [];
  memoryEntries.forEach((entry) => {
    if (novelId && entry.novelId !== novelId) return;
    if (entry.nextRetryAt > now || entry.lastError) {
      const next: OutboxChapterEntry = {
        ...entry,
        nextRetryAt: now,
        lastError: undefined,
      };
      memoryEntries.set(entry.key, next);
      updated.push(next);
    }
  });
  if (updated.length > 0) {
    lastGlobalError = null;
    emitSnapshot();
    await idbPutEntries(updated).catch(() => {});
  }
}

export interface OutboxFlushHandlerResult {
  syncedChapterIds: string[];
  conflictChapterIds?: string[];
}

export async function flushOutbox(
  uploader: (novelId: string, batch: OutboxChapterEntry[]) => Promise<OutboxFlushHandlerResult>,
  options?: { novelId?: string; forceAll?: boolean }
): Promise<FlushResult> {
  if (flushing) {
    return {
      syncedCount: 0,
      conflictCount: 0,
      failedCount: 0,
      remainingCount: memoryEntries.size,
    };
  }

  await hydrateOutbox();

  const now = Date.now();
  const candidates: OutboxChapterEntry[] = [];
  memoryEntries.forEach((entry) => {
    if (options?.novelId && entry.novelId !== options.novelId) return;
    if (!options?.forceAll && entry.nextRetryAt > now) return;
    candidates.push(entry);
  });

  if (candidates.length === 0) {
    return {
      syncedCount: 0,
      conflictCount: 0,
      failedCount: 0,
      remainingCount: memoryEntries.size,
    };
  }

  // Group candidates by novel so each DB request targets one novel cleanly
  const byNovel = new Map<string, OutboxChapterEntry[]>();
  for (const item of candidates) {
    const list = byNovel.get(item.novelId) || [];
    list.push(item);
    byNovel.set(item.novelId, list);
  }

  flushing = true;
  emitSnapshot();

  let syncedCount = 0;
  let conflictCount = 0;
  let failedCount = 0;
  let lastError: string | undefined;

  try {
    for (const [novelId, novelItems] of byNovel.entries()) {
      // Sort oldest-first so edits flush in order
      novelItems.sort((a, b) => a.updatedAt - b.updatedAt);

      for (let i = 0; i < novelItems.length; i += MAX_BATCH_PER_NOVEL) {
        const batch = novelItems.slice(i, i + MAX_BATCH_PER_NOVEL);
        try {
          const res = await uploader(novelId, batch);
          const syncedSet = new Set(res.syncedChapterIds);
          const conflictSet = new Set(res.conflictChapterIds || []);
          const keysToDelete: string[] = [];
          const conflictsToUpdate: OutboxChapterEntry[] = [];

          for (const entry of batch) {
            const current = memoryEntries.get(entry.key);
            if (syncedSet.has(entry.chapterId)) {
              // Only delete if no newer edit happened while this request was in flight
              if (current && current.updatedAt <= entry.updatedAt) {
                memoryEntries.delete(entry.key);
                keysToDelete.push(entry.key);
              }
              syncedCount++;
            } else if (conflictSet.has(entry.chapterId)) {
              conflictCount++;
              const next: OutboxChapterEntry = {
                ...(current || entry),
                attempts: (current?.attempts ?? entry.attempts) + 1,
                nextRetryAt: Date.now() + 60_000,
                lastError:
                  'Phát hiện phiên bản mới hơn trên database (xung đột 2 tab/thiết bị). Hãy tải lại hoặc đồng bộ ghi đè thủ công.',
              };
              memoryEntries.set(entry.key, next);
              conflictsToUpdate.push(next);
            }
          }

          if (keysToDelete.length > 0) {
            await idbDeleteKeys(keysToDelete).catch(() => {});
          }
          if (conflictsToUpdate.length > 0) {
            await idbPutEntries(conflictsToUpdate).catch(() => {});
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Lỗi kết nối Supabase.';
          lastError = msg;
          lastGlobalError = msg;
          failedCount += batch.length;
          const retryUpdates: OutboxChapterEntry[] = [];
          for (const entry of batch) {
            const current = memoryEntries.get(entry.key);
            const nextAttempts = (current?.attempts ?? entry.attempts) + 1;
            const nextEntry: OutboxChapterEntry = {
              ...(current || entry),
              attempts: nextAttempts,
              nextRetryAt: Date.now() + computeRetryDelay(nextAttempts),
              lastError: msg,
            };
            memoryEntries.set(entry.key, nextEntry);
            retryUpdates.push(nextEntry);
          }
          await idbPutEntries(retryUpdates).catch(() => {});
        }
      }
    }

    if (syncedCount > 0 && failedCount === 0 && conflictCount === 0) {
      lastFlushedAt = Date.now();
      lastGlobalError = null;
    } else if (syncedCount > 0) {
      lastFlushedAt = Date.now();
    }

    return {
      syncedCount,
      conflictCount,
      failedCount,
      remainingCount: memoryEntries.size,
      ...(lastError ? { error: lastError } : {}),
    };
  } finally {
    flushing = false;
    emitSnapshot();
  }
}
