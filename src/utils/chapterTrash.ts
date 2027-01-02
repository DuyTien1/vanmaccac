import type { Chapter } from '../types/xianxia';

const TRASH_STORAGE_KEY = 'vanmaccac_chapter_trash_v1';
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface TrashedChapterEntry {
  id: string;
  novelId: string;
  novelTitle: string;
  chapter: Chapter;
  deletedAt: number;
  expiresAt: number;
}

function pruneExpired(entries: TrashedChapterEntry[]): TrashedChapterEntry[] {
  const now = Date.now();
  return entries.filter((e) => e && e.expiresAt > now && e.chapter?.id);
}

export function listTrashedChapters(): TrashedChapterEntry[] {
  try {
    const raw = localStorage.getItem(TRASH_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = pruneExpired(parsed as TrashedChapterEntry[]);
    if (valid.length !== parsed.length) {
      localStorage.setItem(TRASH_STORAGE_KEY, JSON.stringify(valid));
    }
    return valid.sort((a, b) => b.deletedAt - a.deletedAt);
  } catch {
    return [];
  }
}

export function moveChaptersToTrash(
  novelId: string,
  novelTitle: string,
  chapters: Chapter[]
): void {
  if (!chapters.length) return;
  try {
    const now = Date.now();
    const existing = listTrashedChapters();
    const nextMap = new Map<string, TrashedChapterEntry>();
    for (const item of existing) {
      nextMap.set(`${item.novelId}::${item.chapter.id}`, item);
    }
    for (const ch of chapters) {
      const key = `${novelId}::${ch.id}`;
      nextMap.set(key, {
        id: key,
        novelId,
        novelTitle,
        chapter: { ...ch, deletedAt: now },
        deletedAt: now,
        expiresAt: now + RETENTION_MS,
      });
    }
    const merged = Array.from(nextMap.values())
      .sort((a, b) => b.deletedAt - a.deletedAt)
      .slice(0, 120);
    localStorage.setItem(TRASH_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Best effort if localStorage quota is full
  }
}

export function removeTrashEntry(entryId: string): TrashedChapterEntry | null {
  try {
    const list = listTrashedChapters();
    const found = list.find((e) => e.id === entryId) || null;
    const next = list.filter((e) => e.id !== entryId);
    localStorage.setItem(TRASH_STORAGE_KEY, JSON.stringify(next));
    return found;
  } catch {
    return null;
  }
}

export function clearAllTrash(): void {
  try {
    localStorage.removeItem(TRASH_STORAGE_KEY);
  } catch {
    // ignore
  }
}
