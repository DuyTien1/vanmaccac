import type { ChapterDeleteMode, GlossaryEntry, NovelMediaItem } from '../types/xianxia';

export type OutboxFieldScope = 'translated' | 'raw' | 'both';

export interface OutboxConflictMeta {
  cloudUpdatedAt: number;
  cloudLen: number;
  localLen: number;
  cloudTitle: string;
}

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
  conflictMeta?: OutboxConflictMeta;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
  createdAt: number;
}

export type OutboxOpType =
  | 'update_novel_title'
  | 'update_chapter_titles'
  | 'sync_glossary'
  | 'delete_glossary'
  | 'sync_novel_media'
  | 'delete_chapters'
  | 'delete_novel';

export interface OutboxOpPayloadMap {
  update_novel_title: {
    novelId: string;
    title: string;
    chineseTitle?: string;
  };
  update_chapter_titles: {
    novelId: string;
    titles: Record<string, string>;
  };
  sync_glossary: {
    entry: GlossaryEntry;
  };
  delete_glossary: {
    entryId: string;
  };
  sync_novel_media: {
    novelId: string;
    novelTitle: string;
    coverImage?: string;
    coverWidth?: number;
    coverHeight?: number;
    media: NovelMediaItem[];
  };
  delete_chapters: {
    novelId: string;
    mode: ChapterDeleteMode;
    chapterIds: string[];
  };
  delete_novel: {
    novelId: string;
  };
}

export interface OutboxOpEntry<T extends OutboxOpType = OutboxOpType> {
  key: string;
  type: T;
  novelId?: string;
  priority: 0 | 1 | 2; // 0 = high (deletes/glossary), 1 = normal (titles/media), 2 = bulk
  payload: OutboxOpPayloadMap[T];
  updatedAt: number;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
  createdAt: number;
}

export interface OutboxSnapshot {
  pendingCount: number;
  pendingChapterCount: number;
  pendingOpCount: number;
  dueCount: number;
  failedCount: number;
  conflictCount: number;
  isFlushing: boolean;
  flushTotal: number;
  flushCompleted: number;
  lastFlushedAt: number | null;
  lastError: string | null;
  entries: OutboxChapterEntry[];
  ops: OutboxOpEntry[];
}

export interface FlushResult {
  syncedCount: number;
  conflictCount: number;
  failedCount: number;
  remainingCount: number;
  createdNovelIds?: string[];
  error?: string;
}

export interface OutboxOpExecutors {
  updateNovelTitle: (payload: OutboxOpPayloadMap['update_novel_title']) => Promise<void>;
  updateChapterTitles: (payload: OutboxOpPayloadMap['update_chapter_titles']) => Promise<void>;
  syncGlossaryBatch: (entries: GlossaryEntry[]) => Promise<void>;
  deleteGlossaryEntry: (entryId: string) => Promise<void>;
  syncNovelMedia: (payload: OutboxOpPayloadMap['sync_novel_media']) => Promise<void>;
  deleteChapters: (payload: OutboxOpPayloadMap['delete_chapters']) => Promise<void>;
  deleteNovel: (novelId: string) => Promise<void>;
}

export interface PendingDeleteUndoMeta {
  novelId: string;
  mode: ChapterDeleteMode;
  chapterIds: string[];
  commitAt: number;
  syncToCloud: boolean;
}

const OUTBOX_DB_NAME = 'vanmaccac_sync_outbox_v1';
const OUTBOX_DB_VERSION = 2;
const STORE_CHAPTERS = 'pending_chapters';
const STORE_OPS = 'pending_ops';
const PENDING_DELETE_META_KEY = 'vanmaccac_pending_delete_meta_v1';

const MAX_BATCH_PER_NOVEL = 20;
const MAX_GLOSSARY_BATCH = 40;
const IDB_PUT_CHUNK_SIZE = 50;
const RETRY_DELAYS_MS = [3_000, 8_000, 20_000, 60_000, 180_000];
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

function yieldToMain(ms = 0): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve();
      return;
    }
    window.setTimeout(resolve, ms);
  });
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
        const chStore = db.createObjectStore(STORE_CHAPTERS, { keyPath: 'key' });
        chStore.createIndex('by_novel', 'novelId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_OPS)) {
        const opStore = db.createObjectStore(STORE_OPS, { keyPath: 'key' });
        opStore.createIndex('by_priority', 'priority', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không thể mở hàng đợi Outbox.'));
  });
}

// In-memory mirrors for instant snapshot reads & smooth coalescing without UI thrash
const memoryEntries = new Map<string, OutboxChapterEntry>();
const memoryOps = new Map<string, OutboxOpEntry>();
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
let flushing = false;
let flushQueuedWhileBusy = false;
let flushTotal = 0;
let flushCompleted = 0;
let lastFlushedAt: number | null = null;
let lastGlobalError: string | null = null;
let autoFlushTimerId: number | null = null;
let autoFlushCallback: (() => void) | null = null;
const listeners = new Set<(snapshot: OutboxSnapshot) => void>();

export function setOutboxAutoFlushHandler(handler: (() => void) | null): void {
  autoFlushCallback = handler;
  if (!handler && autoFlushTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(autoFlushTimerId);
    autoFlushTimerId = null;
  }
}

export function scheduleOutboxFlush(delayMs = 800): void {
  if (typeof window === 'undefined' || !autoFlushCallback) return;
  if (autoFlushTimerId !== null) {
    window.clearTimeout(autoFlushTimerId);
  }
  autoFlushTimerId = window.setTimeout(() => {
    autoFlushTimerId = null;
    if (autoFlushCallback) {
      autoFlushCallback();
    }
  }, Math.max(0, delayMs));
}

export function isConflictError(msg?: string): boolean {
  if (!msg) return false;
  return msg.toLowerCase().includes('xung đột');
}

function isEntryConflicted(entry: OutboxChapterEntry): boolean {
  return Boolean(entry.conflictMeta) || (entry.attempts > 0 && isConflictError(entry.lastError));
}

function refreshGlobalErrorFromMemory(): void {
  let firstErr: string | null = null;
  memoryEntries.forEach((e) => {
    if (!firstErr && e.attempts > 0 && e.lastError) {
      firstErr = e.lastError;
    }
  });
  if (!firstErr) {
    memoryOps.forEach((op) => {
      if (!firstErr && op.attempts > 0 && op.lastError) {
        firstErr = op.lastError;
      }
    });
  }
  lastGlobalError = firstErr;
}

function buildSnapshot(): OutboxSnapshot {
  const now = Date.now();
  const entries = Array.from(memoryEntries.values()).sort((a, b) => a.updatedAt - b.updatedAt);
  const ops = Array.from(memoryOps.values()).sort(
    (a, b) => a.priority - b.priority || a.updatedAt - b.updatedAt
  );
  let dueCount = 0;
  let failedCount = 0;
  let conflictCount = 0;

  for (const e of entries) {
    if (isEntryConflicted(e)) conflictCount++;
    else if (e.attempts > 0 && e.lastError) failedCount++;
    if (e.nextRetryAt <= now) dueCount++;
  }
  for (const op of ops) {
    if (op.attempts > 0 && op.lastError) failedCount++;
    if (op.nextRetryAt <= now) dueCount++;
  }

  return {
    pendingCount: entries.length + ops.length,
    pendingChapterCount: entries.length,
    pendingOpCount: ops.length,
    dueCount,
    failedCount,
    conflictCount,
    isFlushing: flushing,
    flushTotal,
    flushCompleted,
    lastFlushedAt,
    lastError: lastGlobalError,
    entries,
    ops,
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

async function idbPutStoreBatch<T>(storeName: string, items: T[]): Promise<void> {
  if (!isIdbAvailable() || items.length === 0) return;
  for (let i = 0; i < items.length; i += IDB_PUT_CHUNK_SIZE) {
    const chunk = items.slice(i, i + IDB_PUT_CHUNK_SIZE);
    const db = await openOutboxDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        for (const item of chunk) {
          store.put(item);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Lỗi ghi Outbox.'));
      });
    } finally {
      db.close();
    }
    if (i + IDB_PUT_CHUNK_SIZE < items.length) {
      await yieldToMain(0);
    }
  }
}

async function idbDeleteStoreKeys(storeName: string, keys: string[]): Promise<void> {
  if (!isIdbAvailable() || keys.length === 0) return;
  const db = await openOutboxDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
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

// Durable lightweight pending-delete Undo metadata so closing tab during 20s Undo never drops DB deletes
export function savePendingDeleteUndoMeta(meta: PendingDeleteUndoMeta | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!meta || meta.chapterIds.length === 0) {
      window.localStorage.removeItem(PENDING_DELETE_META_KEY);
      return;
    }
    window.localStorage.setItem(PENDING_DELETE_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage errors
  }
}

export function loadPendingDeleteUndoMeta(): PendingDeleteUndoMeta | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PENDING_DELETE_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingDeleteUndoMeta>;
    if (
      !parsed ||
      typeof parsed.novelId !== 'string' ||
      !Array.isArray(parsed.chapterIds) ||
      parsed.chapterIds.length === 0 ||
      (parsed.mode !== 'chapter' && parsed.mode !== 'raw' && parsed.mode !== 'translated')
    ) {
      return null;
    }
    return {
      novelId: parsed.novelId,
      mode: parsed.mode,
      chapterIds: parsed.chapterIds.filter((id): id is string => typeof id === 'string' && Boolean(id)),
      commitAt: typeof parsed.commitAt === 'number' ? parsed.commitAt : Date.now(),
      syncToCloud: Boolean(parsed.syncToCloud),
    };
  } catch {
    return null;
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
        const chapterRows = await new Promise<OutboxChapterEntry[]>((resolve, reject) => {
          const tx = db.transaction(STORE_CHAPTERS, 'readonly');
          const req = tx.objectStore(STORE_CHAPTERS).getAll();
          req.onsuccess = () => resolve((req.result as OutboxChapterEntry[]) || []);
          req.onerror = () => reject(req.error);
        });
        for (const row of chapterRows) {
          if (row?.key && row.novelId && row.chapterId && !memoryEntries.has(row.key)) {
            memoryEntries.set(row.key, row);
          }
        }

        if (db.objectStoreNames.contains(STORE_OPS)) {
          const opRows = await new Promise<OutboxOpEntry[]>((resolve, reject) => {
            const tx = db.transaction(STORE_OPS, 'readonly');
            const req = tx.objectStore(STORE_OPS).getAll();
            req.onsuccess = () => resolve((req.result as OutboxOpEntry[]) || []);
            req.onerror = () => reject(req.error);
          });
          for (const op of opRows) {
            if (op?.key && op.type && !memoryOps.has(op.key)) {
              memoryOps.set(op.key, op);
            }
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
  field: 'translated' | 'raw' | 'both';
  text?: string;
  translatedText?: string;
  rawText?: string;
  rawChapterId?: number;
  sourceUrl?: string;
  updatedAt: number;
  baseUpdatedAt?: number;
}

export async function enqueueOutboxChapters(
  items: EnqueueChapterInput[],
  options?: { autoFlush?: boolean; delayMs?: number }
): Promise<void> {
  if (items.length === 0) return;
  const now = Date.now();
  const toPersist: OutboxChapterEntry[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const incomingTrans =
      item.field === 'translated'
        ? item.text ?? item.translatedText ?? ''
        : item.field === 'both'
        ? item.translatedText ?? ''
        : undefined;
    const incomingRaw =
      item.field === 'raw'
        ? item.text ?? item.rawText ?? ''
        : item.field === 'both'
        ? item.rawText ?? ''
        : undefined;

    // Protect against accidentally overwriting non-empty cloud translations with empty text
    if (item.field === 'translated' && !NON_WHITESPACE_RE.test(incomingTrans || '')) {
      continue;
    }

    const key = makeKey(item.novelId, item.chapterId);
    const existing = memoryEntries.get(key);

    // Coalesce identical consecutive writes so rapid loops don't cause redundant uploads
    if (existing) {
      const sameTrans =
        incomingTrans === undefined || existing.translatedText === incomingTrans;
      const sameRaw = incomingRaw === undefined || existing.rawText === incomingRaw;
      const sameTitle = !item.title || existing.title === item.title;
      if (sameTrans && sameRaw && sameTitle) {
        continue;
      }
    }

    let nextFields: OutboxFieldScope;
    if (item.field === 'both') {
      nextFields = 'both';
    } else if (!existing) {
      nextFields = item.field;
    } else if (existing.fields === item.field) {
      nextFields = item.field;
    } else {
      nextFields = 'both';
    }

    const merged: OutboxChapterEntry = {
      key,
      novelId: item.novelId,
      chapterId: item.chapterId,
      novelTitle: item.novelTitle ?? existing?.novelTitle,
      novelSlug: item.novelSlug ?? existing?.novelSlug,
      number: item.number,
      title: item.title,
      translatedText:
        incomingTrans !== undefined ? incomingTrans : existing?.translatedText,
      rawText: incomingRaw !== undefined ? incomingRaw : existing?.rawText,
      rawChapterId:
        typeof item.rawChapterId === 'number' ? item.rawChapterId : existing?.rawChapterId,
      sourceUrl: item.sourceUrl ?? existing?.sourceUrl,
      fields: nextFields,
      updatedAt: item.updatedAt || now,
      baseUpdatedAt:
        existing && !isEntryConflicted(existing)
          ? existing.baseUpdatedAt ?? item.baseUpdatedAt
          : item.baseUpdatedAt ?? existing?.baseUpdatedAt,
      conflictMeta: undefined,
      attempts: 0,
      nextRetryAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt ?? now,
    };

    memoryEntries.set(key, merged);
    toPersist.push(merged);

    if ((i + 1) % 250 === 0) {
      await yieldToMain(0);
    }
  }

  if (toPersist.length === 0) return;
  emitSnapshot();
  await idbPutStoreBatch(STORE_CHAPTERS, toPersist).catch(() => {});

  if (options?.autoFlush !== false) {
    const defaultDelay = toPersist.length >= 10 ? 1000 : 650;
    scheduleOutboxFlush(options?.delayMs ?? defaultDelay);
  }
}

export async function enqueueOutboxOp<T extends OutboxOpType>(
  type: T,
  payload: OutboxOpPayloadMap[T],
  options?: { autoFlush?: boolean; delayMs?: number }
): Promise<void> {
  const now = Date.now();
  const toPut: OutboxOpEntry[] = [];
  const opKeysToDelete: string[] = [];
  const chapterKeysToDelete: string[] = [];

  if (type === 'update_novel_title') {
    const p = payload as OutboxOpPayloadMap['update_novel_title'];
    if (!p.novelId || !p.title.trim()) return;
    const key = `title::${p.novelId}`;
    const existing = memoryOps.get(key);
    const entry: OutboxOpEntry<'update_novel_title'> = {
      key,
      type: 'update_novel_title',
      novelId: p.novelId,
      priority: 1,
      payload: {
        novelId: p.novelId,
        title: p.title.trim(),
        ...(p.chineseTitle !== undefined ? { chineseTitle: p.chineseTitle.trim() } : {}),
      },
      updatedAt: now,
      attempts: 0,
      nextRetryAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt ?? now,
    };
    memoryOps.set(key, entry);
    toPut.push(entry);
  } else if (type === 'update_chapter_titles') {
    const p = payload as OutboxOpPayloadMap['update_chapter_titles'];
    const incomingEntries = Object.entries(p.titles || {}).filter(
      ([id, t]) => id.trim() && t.trim()
    );
    if (!p.novelId || incomingEntries.length === 0) return;
    const key = `chtitles::${p.novelId}`;
    const existing = memoryOps.get(key) as OutboxOpEntry<'update_chapter_titles'> | undefined;
    const mergedTitles: Record<string, string> = { ...(existing?.payload.titles || {}) };
    for (const [id, t] of incomingEntries) {
      mergedTitles[id.trim()] = t.trim();
    }
    const entry: OutboxOpEntry<'update_chapter_titles'> = {
      key,
      type: 'update_chapter_titles',
      novelId: p.novelId,
      priority: 1,
      payload: { novelId: p.novelId, titles: mergedTitles },
      updatedAt: now,
      attempts: 0,
      nextRetryAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt ?? now,
    };
    memoryOps.set(key, entry);
    toPut.push(entry);
  } else if (type === 'sync_glossary') {
    const p = payload as OutboxOpPayloadMap['sync_glossary'];
    if (!p.entry?.id || !p.entry.hanzi.trim() || !p.entry.vietnamese.trim()) return;
    const delKey = `glossary_del::${p.entry.id}`;
    if (memoryOps.has(delKey)) {
      memoryOps.delete(delKey);
      opKeysToDelete.push(delKey);
    }
    const key = `glossary_up::${p.entry.id}`;
    const existing = memoryOps.get(key);
    const entry: OutboxOpEntry<'sync_glossary'> = {
      key,
      type: 'sync_glossary',
      priority: 0,
      payload: { entry: p.entry },
      updatedAt: now,
      attempts: 0,
      nextRetryAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt ?? now,
    };
    memoryOps.set(key, entry);
    toPut.push(entry);
  } else if (type === 'delete_glossary') {
    const p = payload as OutboxOpPayloadMap['delete_glossary'];
    if (!p.entryId) return;
    const upKey = `glossary_up::${p.entryId}`;
    if (memoryOps.has(upKey)) {
      memoryOps.delete(upKey);
      opKeysToDelete.push(upKey);
    }
    const key = `glossary_del::${p.entryId}`;
    const existing = memoryOps.get(key);
    const entry: OutboxOpEntry<'delete_glossary'> = {
      key,
      type: 'delete_glossary',
      priority: 0,
      payload: { entryId: p.entryId },
      updatedAt: now,
      attempts: 0,
      nextRetryAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt ?? now,
    };
    memoryOps.set(key, entry);
    toPut.push(entry);
  } else if (type === 'sync_novel_media') {
    const p = payload as OutboxOpPayloadMap['sync_novel_media'];
    if (!p.novelId) return;
    const key = `media::${p.novelId}`;
    const existing = memoryOps.get(key);
    const entry: OutboxOpEntry<'sync_novel_media'> = {
      key,
      type: 'sync_novel_media',
      novelId: p.novelId,
      priority: 1,
      payload: p,
      updatedAt: now,
      attempts: 0,
      nextRetryAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt ?? now,
    };
    memoryOps.set(key, entry);
    toPut.push(entry);
  } else if (type === 'delete_chapters') {
    const p = payload as OutboxOpPayloadMap['delete_chapters'];
    const cleanIds = Array.from(new Set(p.chapterIds.map((id) => id.trim()).filter(Boolean)));
    if (!p.novelId || cleanIds.length === 0) return;

    // Remove pending chapter edits for deleted chapters/fields
    if (p.mode === 'chapter') {
      const chTitleOpKey = `chtitles::${p.novelId}`;
      const chTitleOp = memoryOps.get(chTitleOpKey) as
        | OutboxOpEntry<'update_chapter_titles'>
        | undefined;
      let chTitleChanged = false;
      for (const cid of cleanIds) {
        const ck = makeKey(p.novelId, cid);
        if (memoryEntries.has(ck)) {
          memoryEntries.delete(ck);
          chapterKeysToDelete.push(ck);
        }
        if (chTitleOp && cid in chTitleOp.payload.titles) {
          delete chTitleOp.payload.titles[cid];
          chTitleChanged = true;
        }
      }
      if (chTitleOp && chTitleChanged) {
        if (Object.keys(chTitleOp.payload.titles).length === 0) {
          memoryOps.delete(chTitleOpKey);
          opKeysToDelete.push(chTitleOpKey);
        } else {
          toPut.push(chTitleOp);
        }
      }
    }

    const key = `del_ch::${p.novelId}::${p.mode}`;
    const existing = memoryOps.get(key) as OutboxOpEntry<'delete_chapters'> | undefined;
    const mergedIds = Array.from(new Set([...(existing?.payload.chapterIds || []), ...cleanIds]));
    const entry: OutboxOpEntry<'delete_chapters'> = {
      key,
      type: 'delete_chapters',
      novelId: p.novelId,
      priority: 0,
      payload: { novelId: p.novelId, mode: p.mode, chapterIds: mergedIds },
      updatedAt: now,
      attempts: 0,
      nextRetryAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt ?? now,
    };
    memoryOps.set(key, entry);
    toPut.push(entry);
  } else if (type === 'delete_novel') {
    const p = payload as OutboxOpPayloadMap['delete_novel'];
    if (!p.novelId) return;
    // Cancel all queued chapters & ops targeting this novel
    memoryEntries.forEach((e, k) => {
      if (e.novelId === p.novelId) {
        memoryEntries.delete(k);
        chapterKeysToDelete.push(k);
      }
    });
    memoryOps.forEach((op, k) => {
      if (op.novelId === p.novelId && op.type !== 'delete_novel') {
        memoryOps.delete(k);
        opKeysToDelete.push(k);
      }
    });
    const key = `del_nv::${p.novelId}`;
    const existing = memoryOps.get(key);
    const entry: OutboxOpEntry<'delete_novel'> = {
      key,
      type: 'delete_novel',
      novelId: p.novelId,
      priority: 0,
      payload: { novelId: p.novelId },
      updatedAt: now,
      attempts: 0,
      nextRetryAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt ?? now,
    };
    memoryOps.set(key, entry);
    toPut.push(entry);
  }

  emitSnapshot();

  if (chapterKeysToDelete.length > 0) {
    await idbDeleteStoreKeys(STORE_CHAPTERS, chapterKeysToDelete).catch(() => {});
  }
  if (opKeysToDelete.length > 0) {
    await idbDeleteStoreKeys(STORE_OPS, opKeysToDelete).catch(() => {});
  }
  if (toPut.length > 0) {
    await idbPutStoreBatch(STORE_OPS, toPut).catch(() => {});
  }

  if (options?.autoFlush !== false) {
    scheduleOutboxFlush(options?.delayMs ?? 550);
  }
}

export async function enqueueGlossaryBatchOp(
  entries: GlossaryEntry[],
  options?: { autoFlush?: boolean; delayMs?: number }
): Promise<void> {
  if (entries.length === 0) return;
  const now = Date.now();
  const toPut: OutboxOpEntry[] = [];
  const delKeys: string[] = [];
  for (const g of entries) {
    if (!g?.id || !g.hanzi.trim() || !g.vietnamese.trim()) continue;
    const dk = `glossary_del::${g.id}`;
    if (memoryOps.has(dk)) {
      memoryOps.delete(dk);
      delKeys.push(dk);
    }
    const key = `glossary_up::${g.id}`;
    const existing = memoryOps.get(key);
    const op: OutboxOpEntry<'sync_glossary'> = {
      key,
      type: 'sync_glossary',
      priority: 0,
      payload: { entry: g },
      updatedAt: now,
      attempts: 0,
      nextRetryAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt ?? now,
    };
    memoryOps.set(key, op);
    toPut.push(op);
  }
  if (toPut.length === 0) return;
  emitSnapshot();
  if (delKeys.length > 0) {
    await idbDeleteStoreKeys(STORE_OPS, delKeys).catch(() => {});
  }
  await idbPutStoreBatch(STORE_OPS, toPut).catch(() => {});
  if (options?.autoFlush !== false) {
    scheduleOutboxFlush(options?.delayMs ?? 600);
  }
}

export async function removeOutboxEntriesForNovel(novelId: string): Promise<void> {
  const chKeys: string[] = [];
  memoryEntries.forEach((entry, key) => {
    if (entry.novelId === novelId) {
      chKeys.push(key);
    }
  });
  for (const k of chKeys) {
    memoryEntries.delete(k);
  }
  const opKeys: string[] = [];
  memoryOps.forEach((op, key) => {
    if (op.novelId === novelId && op.type !== 'delete_novel') {
      opKeys.push(key);
    }
  });
  for (const k of opKeys) {
    memoryOps.delete(k);
  }
  if (chKeys.length > 0 || opKeys.length > 0) {
    emitSnapshot();
    if (chKeys.length > 0) await idbDeleteStoreKeys(STORE_CHAPTERS, chKeys).catch(() => {});
    if (opKeys.length > 0) await idbDeleteStoreKeys(STORE_OPS, opKeys).catch(() => {});
  }
}

export async function removeOutboxEntry(novelId: string, chapterId: string): Promise<void> {
  const key = makeKey(novelId, chapterId);
  if (!memoryEntries.has(key)) return;
  memoryEntries.delete(key);
  refreshGlobalErrorFromMemory();
  emitSnapshot();
  await idbDeleteStoreKeys(STORE_CHAPTERS, [key]).catch(() => {});
}

export async function removeOutboxChaptersForIds(
  novelId: string,
  chapterIds: string[],
  maxUpdatedAt?: number
): Promise<number> {
  if (!novelId || chapterIds.length === 0) return 0;
  const keysToDelete: string[] = [];
  for (const chapterId of chapterIds) {
    const key = makeKey(novelId, chapterId);
    const entry = memoryEntries.get(key);
    if (!entry) continue;
    if (typeof maxUpdatedAt === 'number' && entry.updatedAt > maxUpdatedAt) continue;
    memoryEntries.delete(key);
    keysToDelete.push(key);
  }
  if (keysToDelete.length > 0) {
    refreshGlobalErrorFromMemory();
    emitSnapshot();
    await idbDeleteStoreKeys(STORE_CHAPTERS, keysToDelete).catch(() => {});
  }
  return keysToDelete.length;
}

export async function clearOutboxChapters(options?: {
  novelId?: string;
  onlyConflicts?: boolean;
  maxUpdatedAt?: number;
}): Promise<number> {
  const keysToDelete: string[] = [];
  memoryEntries.forEach((entry, key) => {
    if (options?.novelId && entry.novelId !== options.novelId) return;
    if (options?.onlyConflicts && !isEntryConflicted(entry)) return;
    if (typeof options?.maxUpdatedAt === 'number' && entry.updatedAt > options.maxUpdatedAt) {
      return;
    }
    keysToDelete.push(key);
  });
  for (const key of keysToDelete) {
    memoryEntries.delete(key);
  }
  if (keysToDelete.length > 0) {
    refreshGlobalErrorFromMemory();
    emitSnapshot();
    await idbDeleteStoreKeys(STORE_CHAPTERS, keysToDelete).catch(() => {});
  }
  return keysToDelete.length;
}

export async function clearAllOutbox(maxUpdatedAt?: number): Promise<number> {
  const chKeys: string[] = [];
  memoryEntries.forEach((entry, key) => {
    if (typeof maxUpdatedAt === 'number' && entry.updatedAt > maxUpdatedAt) return;
    chKeys.push(key);
  });
  for (const key of chKeys) {
    memoryEntries.delete(key);
  }
  const opKeys: string[] = [];
  memoryOps.forEach((op, key) => {
    if (typeof maxUpdatedAt === 'number' && op.updatedAt > maxUpdatedAt) return;
    opKeys.push(key);
  });
  for (const key of opKeys) {
    memoryOps.delete(key);
  }
  if (chKeys.length > 0 || opKeys.length > 0) {
    refreshGlobalErrorFromMemory();
    emitSnapshot();
    if (chKeys.length > 0) await idbDeleteStoreKeys(STORE_CHAPTERS, chKeys).catch(() => {});
    if (opKeys.length > 0) await idbDeleteStoreKeys(STORE_OPS, opKeys).catch(() => {});
  }
  return chKeys.length + opKeys.length;
}

export async function resetOutboxRetryTimers(novelId?: string): Promise<void> {
  const now = Date.now();
  const updatedChapters: OutboxChapterEntry[] = [];
  memoryEntries.forEach((entry) => {
    if (novelId && entry.novelId !== novelId) return;
    if (entry.nextRetryAt > now || entry.lastError || entry.conflictMeta) {
      const next: OutboxChapterEntry = {
        ...entry,
        nextRetryAt: now,
        lastError: undefined,
        conflictMeta: undefined,
      };
      memoryEntries.set(entry.key, next);
      updatedChapters.push(next);
    }
  });

  const updatedOps: OutboxOpEntry[] = [];
  memoryOps.forEach((op) => {
    if (novelId && op.novelId !== novelId) return;
    if (op.nextRetryAt > now || op.lastError) {
      const next: OutboxOpEntry = {
        ...op,
        nextRetryAt: now,
        lastError: undefined,
      };
      memoryOps.set(op.key, next);
      updatedOps.push(next);
    }
  });

  if (updatedChapters.length > 0 || updatedOps.length > 0) {
    lastGlobalError = null;
    emitSnapshot();
    if (updatedChapters.length > 0) {
      await idbPutStoreBatch(STORE_CHAPTERS, updatedChapters).catch(() => {});
    }
    if (updatedOps.length > 0) {
      await idbPutStoreBatch(STORE_OPS, updatedOps).catch(() => {});
    }
  }
}

export interface OutboxFlushHandlerResult {
  syncedChapterIds: string[];
  conflictChapterIds?: string[];
  conflictDetails?: Record<string, OutboxConflictMeta>;
  novelCreated?: boolean;
}

export async function flushOutbox(
  uploader: (novelId: string, batch: OutboxChapterEntry[]) => Promise<OutboxFlushHandlerResult>,
  options?: {
    novelId?: string;
    forceAll?: boolean;
    forceOverwrite?: boolean;
    skipConflicts?: boolean;
    opExecutors?: OutboxOpExecutors;
  }
): Promise<FlushResult> {
  if (flushing) {
    flushQueuedWhileBusy = true;
    return {
      syncedCount: 0,
      conflictCount: 0,
      failedCount: 0,
      remainingCount: memoryEntries.size + memoryOps.size,
    };
  }

  await hydrateOutbox();

  const now = Date.now();
  const candidateOps: OutboxOpEntry[] = [];
  if (options?.opExecutors) {
    memoryOps.forEach((op) => {
      if (options?.novelId && op.novelId && op.novelId !== options.novelId) return;
      if (!options?.forceAll && op.nextRetryAt > now) return;
      candidateOps.push(op);
    });
  }
  candidateOps.sort((a, b) => a.priority - b.priority || a.updatedAt - b.updatedAt);

  const candidateChapters: OutboxChapterEntry[] = [];
  memoryEntries.forEach((entry) => {
    if (options?.novelId && entry.novelId !== options.novelId) return;
    if (options?.skipConflicts && isEntryConflicted(entry)) return;
    if (!options?.forceAll && !options?.forceOverwrite && entry.nextRetryAt > now) return;
    candidateChapters.push(entry);
  });

  if (candidateOps.length === 0 && candidateChapters.length === 0) {
    return {
      syncedCount: 0,
      conflictCount: 0,
      failedCount: 0,
      remainingCount: memoryEntries.size + memoryOps.size,
    };
  }

  flushing = true;
  flushQueuedWhileBusy = false;
  flushTotal = candidateOps.length + candidateChapters.length;
  flushCompleted = 0;
  emitSnapshot();

  let syncedCount = 0;
  let conflictCount = 0;
  let failedCount = 0;
  let lastError: string | undefined;
  const createdNovelIds = new Set<string>();

  const markOpFailed = async (opsToFail: OutboxOpEntry[], msg: string) => {
    lastError = msg;
    lastGlobalError = msg;
    failedCount += opsToFail.length;
    const retryUpdates: OutboxOpEntry[] = [];
    for (const op of opsToFail) {
      const current = memoryOps.get(op.key);
      if (!current) continue;
      const nextAttempts = current.attempts + 1;
      const nextOp: OutboxOpEntry = {
        ...current,
        attempts: nextAttempts,
        nextRetryAt: Date.now() + computeRetryDelay(nextAttempts),
        lastError: msg,
      };
      memoryOps.set(op.key, nextOp);
      retryUpdates.push(nextOp);
    }
    if (retryUpdates.length > 0) {
      await idbPutStoreBatch(STORE_OPS, retryUpdates).catch(() => {});
    }
  };

  try {
    // 1. Flush high & normal priority metadata/glossary/delete operations first
    if (options?.opExecutors && candidateOps.length > 0) {
      const exec = options.opExecutors;
      const glossaryBatch: OutboxOpEntry<'sync_glossary'>[] = [];
      const singleOps: OutboxOpEntry[] = [];

      for (const op of candidateOps) {
        if (op.type === 'sync_glossary') {
          glossaryBatch.push(op as OutboxOpEntry<'sync_glossary'>);
        } else {
          singleOps.push(op);
        }
      }

      // Single prioritized ops (deletes, titles, media)
      for (const op of singleOps) {
        const snapshot = memoryOps.get(op.key);
        if (!snapshot) {
          flushCompleted++;
          continue;
        }
        try {
          if (snapshot.type === 'delete_novel') {
            await exec.deleteNovel((snapshot.payload as OutboxOpPayloadMap['delete_novel']).novelId);
          } else if (snapshot.type === 'delete_chapters') {
            await exec.deleteChapters(
              snapshot.payload as OutboxOpPayloadMap['delete_chapters']
            );
          } else if (snapshot.type === 'delete_glossary') {
            await exec.deleteGlossaryEntry(
              (snapshot.payload as OutboxOpPayloadMap['delete_glossary']).entryId
            );
          } else if (snapshot.type === 'update_novel_title') {
            await exec.updateNovelTitle(
              snapshot.payload as OutboxOpPayloadMap['update_novel_title']
            );
          } else if (snapshot.type === 'update_chapter_titles') {
            await exec.updateChapterTitles(
              snapshot.payload as OutboxOpPayloadMap['update_chapter_titles']
            );
          } else if (snapshot.type === 'sync_novel_media') {
            await exec.syncNovelMedia(
              snapshot.payload as OutboxOpPayloadMap['sync_novel_media']
            );
          }

          const latest = memoryOps.get(snapshot.key);
          if (latest && latest.updatedAt <= snapshot.updatedAt) {
            memoryOps.delete(snapshot.key);
            await idbDeleteStoreKeys(STORE_OPS, [snapshot.key]).catch(() => {});
          }
          syncedCount++;
          flushCompleted++;
          emitSnapshot();
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Lỗi đồng bộ thao tác lên Supabase.';
          await markOpFailed([snapshot], msg);
          flushCompleted++;
          emitSnapshot();
        }
        await yieldToMain(0);
      }

      // Batched glossary upserts
      for (let i = 0; i < glossaryBatch.length; i += MAX_GLOSSARY_BATCH) {
        const batch = glossaryBatch.slice(i, i + MAX_GLOSSARY_BATCH);
        try {
          await exec.syncGlossaryBatch(batch.map((b) => b.payload.entry));
          const keysToDelete: string[] = [];
          for (const op of batch) {
            const latest = memoryOps.get(op.key);
            if (latest && latest.updatedAt <= op.updatedAt) {
              memoryOps.delete(op.key);
              keysToDelete.push(op.key);
            }
            syncedCount++;
          }
          if (keysToDelete.length > 0) {
            await idbDeleteStoreKeys(STORE_OPS, keysToDelete).catch(() => {});
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Lỗi đồng bộ từ điển.';
          await markOpFailed(batch, msg);
        }
        flushCompleted += batch.length;
        emitSnapshot();
        if (i + MAX_GLOSSARY_BATCH < glossaryBatch.length) {
          await yieldToMain(12);
        }
      }
    }

    // 2. Flush chapter deltas grouped by novel in smooth yielded chunks
    const byNovel = new Map<string, OutboxChapterEntry[]>();
    for (const item of candidateChapters) {
      // Skip if chapter was canceled by a delete_novel or delete_chapters op during phase 1
      if (!memoryEntries.has(item.key)) {
        flushCompleted++;
        continue;
      }
      const list = byNovel.get(item.novelId) || [];
      list.push(item);
      byNovel.set(item.novelId, list);
    }

    for (const [novelId, novelItems] of byNovel.entries()) {
      novelItems.sort((a, b) => a.updatedAt - b.updatedAt);

      for (let i = 0; i < novelItems.length; i += MAX_BATCH_PER_NOVEL) {
        const batch = novelItems.slice(i, i + MAX_BATCH_PER_NOVEL);
        try {
          const res = await uploader(novelId, batch);
          if (res.novelCreated) {
            createdNovelIds.add(novelId);
          }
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
              const detail = res.conflictDetails?.[entry.chapterId];
              const diffSummary = detail
                ? ` (máy: ${detail.localLen} ký tự · DB: ${detail.cloudLen} ký tự)`
                : '';
              const next: OutboxChapterEntry = {
                ...(current || entry),
                conflictMeta: detail,
                attempts: (current?.attempts ?? entry.attempts) + 1,
                nextRetryAt: Date.now() + 60_000,
                lastError: `Bản trên DB mới hơn và khác nội dung${diffSummary} — phát hiện xung đột phiên bản.`,
              };
              memoryEntries.set(entry.key, next);
              conflictsToUpdate.push(next);
            }
          }

          if (keysToDelete.length > 0) {
            await idbDeleteStoreKeys(STORE_CHAPTERS, keysToDelete).catch(() => {});
          }
          if (conflictsToUpdate.length > 0) {
            await idbPutStoreBatch(STORE_CHAPTERS, conflictsToUpdate).catch(() => {});
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Lỗi kết nối Supabase.';
          lastError = msg;
          lastGlobalError = msg;
          failedCount += batch.length;
          const retryUpdates: OutboxChapterEntry[] = [];
          for (const entry of batch) {
            const current = memoryEntries.get(entry.key);
            if (!current) continue;
            const nextAttempts = current.attempts + 1;
            const nextEntry: OutboxChapterEntry = {
              ...current,
              attempts: nextAttempts,
              nextRetryAt: Date.now() + computeRetryDelay(nextAttempts),
              lastError: msg,
            };
            memoryEntries.set(entry.key, nextEntry);
            retryUpdates.push(nextEntry);
          }
          if (retryUpdates.length > 0) {
            await idbPutStoreBatch(STORE_CHAPTERS, retryUpdates).catch(() => {});
          }
        }

        flushCompleted += batch.length;
        emitSnapshot();

        // Yield briefly between batches so reading/scrolling/typing stays smooth at 60fps
        if (i + MAX_BATCH_PER_NOVEL < novelItems.length) {
          await yieldToMain(16);
        }
      }
    }

    refreshGlobalErrorFromMemory();
    if (syncedCount > 0 && failedCount === 0 && conflictCount === 0) {
      lastFlushedAt = Date.now();
    } else if (syncedCount > 0) {
      lastFlushedAt = Date.now();
    }

    return {
      syncedCount,
      conflictCount,
      failedCount,
      remainingCount: memoryEntries.size + memoryOps.size,
      ...(createdNovelIds.size > 0 ? { createdNovelIds: Array.from(createdNovelIds) } : {}),
      ...(lastError ? { error: lastError } : {}),
    };
  } finally {
    flushing = false;
    flushTotal = 0;
    flushCompleted = 0;
    emitSnapshot();

    // If new edits arrived while flushing, immediately schedule a follow-up flush
    if (flushQueuedWhileBusy && (memoryEntries.size > 0 || memoryOps.size > 0)) {
      flushQueuedWhileBusy = false;
      scheduleOutboxFlush(450);
    }
  }
}
