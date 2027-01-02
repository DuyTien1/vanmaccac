import type { Novel } from '../types/xianxia';
import { computeNovelMetrics } from './novelMetrics';

const STORAGE_FOLLOWED_KEY = 'vanmaccac_followed_novels_v1';
const STORAGE_SEEN_COUNTS_KEY = 'vanmaccac_followed_seen_counts_v1';
const STORAGE_NOTIFICATIONS_KEY = 'vanmaccac_notifications_v1';
const STORAGE_READING_HISTORY_KEY = 'vanmaccac_reading_history_v1';
const STORAGE_READING_TIME_KEY = 'vanmaccac_reading_time_v1';

const MAX_HISTORY_ENTRIES = 80;
const MAX_NOTIFICATIONS = 60;

export interface ReaderNotification {
  id: string;
  novelId: string;
  novelTitle: string;
  message: string;
  addedCount: number;
  latestTranslatedCount: number;
  read: boolean;
  createdAt: number;
}

export interface ReadingHistoryEntry {
  id: string;
  novelId: string;
  novelTitle: string;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  visitedAt: number;
}

export interface ReadingTimeStore {
  totalSeconds: number;
  byDate: Record<string, number>;
  byNovel: Record<string, number>;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function todayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getFollowedNovelIds(): string[] {
  const arr = readJson<unknown>(STORAGE_FOLLOWED_KEY, []);
  return Array.isArray(arr) ? arr.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
}

export function isNovelFollowed(novelId: string): boolean {
  if (!novelId) return false;
  return getFollowedNovelIds().includes(novelId);
}

export function toggleFollowNovel(novelId: string, currentTranslatedCount = 0): boolean {
  if (!novelId) return false;
  const current = new Set(getFollowedNovelIds());
  let nextFollowed = false;
  const seenMap = readJson<Record<string, number>>(STORAGE_SEEN_COUNTS_KEY, {});
  if (current.has(novelId)) {
    current.delete(novelId);
    delete seenMap[novelId];
    nextFollowed = false;
  } else {
    current.add(novelId);
    seenMap[novelId] = Math.max(0, currentTranslatedCount);
    nextFollowed = true;
  }
  writeJson(STORAGE_FOLLOWED_KEY, Array.from(current));
  writeJson(STORAGE_SEEN_COUNTS_KEY, seenMap);
  return nextFollowed;
}

export function getNotifications(): ReaderNotification[] {
  const list = readJson<unknown>(STORAGE_NOTIFICATIONS_KEY, []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is ReaderNotification => Boolean(item && typeof item === 'object' && 'id' in item))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function syncNewChapterNotifications(novels: Novel[]): ReaderNotification[] {
  const followed = getFollowedNovelIds();
  if (followed.length === 0 || novels.length === 0) return getNotifications();

  const followedSet = new Set(followed);
  const seenMap = readJson<Record<string, number>>(STORAGE_SEEN_COUNTS_KEY, {});
  const existing = getNotifications();
  const next = [...existing];
  let changed = false;
  let seenChanged = false;

  for (const novel of novels) {
    if (!followedSet.has(novel.id)) continue;
    const metrics = computeNovelMetrics(novel);
    const currentCount = metrics.totalTranslated;
    const prevSeen = seenMap[novel.id];

    if (typeof prevSeen !== 'number') {
      seenMap[novel.id] = currentCount;
      seenChanged = true;
      continue;
    }

    if (currentCount > prevSeen) {
      const addedCount = currentCount - prevSeen;
      seenMap[novel.id] = currentCount;
      seenChanged = true;
      next.unshift({
        id: `notif-${novel.id}-${currentCount}-${Date.now()}`,
        novelId: novel.id,
        novelTitle: novel.title,
        message: `Có ${addedCount} chương mới dịch (tổng ${currentCount} chương).`,
        addedCount,
        latestTranslatedCount: currentCount,
        read: false,
        createdAt: Date.now(),
      });
      changed = true;
    }
  }

  if (seenChanged) writeJson(STORAGE_SEEN_COUNTS_KEY, seenMap);
  if (changed) {
    const trimmed = next.slice(0, MAX_NOTIFICATIONS);
    writeJson(STORAGE_NOTIFICATIONS_KEY, trimmed);
    return trimmed;
  }
  return existing;
}

export function markNotificationRead(id: string): ReaderNotification[] {
  const updated = getNotifications().map((n) => (n.id === id ? { ...n, read: true } : n));
  writeJson(STORAGE_NOTIFICATIONS_KEY, updated);
  return updated;
}

export function markAllNotificationsRead(): ReaderNotification[] {
  const updated = getNotifications().map((n) => (n.read ? n : { ...n, read: true }));
  writeJson(STORAGE_NOTIFICATIONS_KEY, updated);
  return updated;
}

export function clearNotifications(): void {
  writeJson(STORAGE_NOTIFICATIONS_KEY, []);
}

export function getReadingHistory(): ReadingHistoryEntry[] {
  const list = readJson<unknown>(STORAGE_READING_HISTORY_KEY, []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is ReadingHistoryEntry => Boolean(item && typeof item === 'object' && 'chapterId' in item))
    .sort((a, b) => b.visitedAt - a.visitedAt);
}

export function recordReadingHistoryEntry(entry: Omit<ReadingHistoryEntry, 'id' | 'visitedAt'>): void {
  if (!entry.novelId || !entry.chapterId) return;
  const current = getReadingHistory();
  // Avoid duplicating the exact same chapter back-to-back within 10 minutes
  const top = current[0];
  const now = Date.now();
  if (top && top.novelId === entry.novelId && top.chapterId === entry.chapterId) {
    const refreshed: ReadingHistoryEntry = { ...top, ...entry, visitedAt: now };
    writeJson(STORAGE_READING_HISTORY_KEY, [refreshed, ...current.slice(1)].slice(0, MAX_HISTORY_ENTRIES));
    return;
  }
  const nextEntry: ReadingHistoryEntry = {
    ...entry,
    id: `rh-${entry.novelId}-${entry.chapterId}-${now}`,
    visitedAt: now,
  };
  writeJson(
    STORAGE_READING_HISTORY_KEY,
    [nextEntry, ...current.filter((e) => !(e.novelId === entry.novelId && e.chapterId === entry.chapterId))].slice(
      0,
      MAX_HISTORY_ENTRIES
    )
  );
}

export function clearReadingHistory(): void {
  writeJson(STORAGE_READING_HISTORY_KEY, []);
}

export function addReadingSeconds(novelId: string, seconds: number): void {
  const sec = Math.max(0, Math.min(300, Math.round(seconds)));
  if (!novelId || sec <= 0) return;
  const store = readJson<ReadingTimeStore>(STORAGE_READING_TIME_KEY, {
    totalSeconds: 0,
    byDate: {},
    byNovel: {},
  });
  const day = todayKey();
  store.totalSeconds = (Number(store.totalSeconds) || 0) + sec;
  store.byDate = store.byDate && typeof store.byDate === 'object' ? store.byDate : {};
  store.byNovel = store.byNovel && typeof store.byNovel === 'object' ? store.byNovel : {};
  store.byDate[day] = (Number(store.byDate[day]) || 0) + sec;
  store.byNovel[novelId] = (Number(store.byNovel[novelId]) || 0) + sec;
  writeJson(STORAGE_READING_TIME_KEY, store);
}

export function getReadingTimeSummary(): {
  todayMinutes: number;
  totalMinutes: number;
  weekMinutes: number;
  byNovel: Record<string, number>;
} {
  const store = readJson<ReadingTimeStore>(STORAGE_READING_TIME_KEY, {
    totalSeconds: 0,
    byDate: {},
    byNovel: {},
  });
  const day = todayKey();
  const todaySeconds = Number(store.byDate?.[day]) || 0;
  let weekSeconds = 0;
  const now = new Date();
  for (let i = 0; i < 7; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    weekSeconds += Number(store.byDate?.[k]) || 0;
  }
  return {
    todayMinutes: Math.round(todaySeconds / 60),
    weekMinutes: Math.round(weekSeconds / 60),
    totalMinutes: Math.round((Number(store.totalSeconds) || 0) / 60),
    byNovel: store.byNovel || {},
  };
}

export function formatReadingDuration(totalMinutes: number): string {
  if (totalMinutes <= 0) return '0 phút';
  if (totalMinutes < 60) return `${totalMinutes} phút`;
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hrs} giờ ${mins} phút` : `${hrs} giờ`;
}
