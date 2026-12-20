export interface BulkEditSnapshot {
  id: string;
  novelId: string;
  novelTitle: string;
  target: 'translated' | 'raw';
  label: string;
  createdAt: number;
  chapterCount: number;
  /** Previous text mapped by chapterId — only stores chapters actually touched */
  previousTexts: Record<string, string>;
}

const STORAGE_KEY = 'vanmaccac_edit_snapshots_v1';
const MAX_SNAPSHOTS = 12;
const MAX_TOTAL_BYTES = 2_400_000; // ~2.4 MB cap so localStorage never stalls

let memoryFallback: BulkEditSnapshot[] | null = null;

function readAll(): BulkEditSnapshot[] {
  if (memoryFallback) return memoryFallback;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as BulkEditSnapshot[]) : [];
  } catch {
    return [];
  }
}

function writeAll(list: BulkEditSnapshot[]): void {
  const trimmed = list.slice(0, MAX_SNAPSHOTS);
  try {
    let serialized = JSON.stringify(trimmed);
    // Drop oldest snapshots progressively if payload exceeds budget
    let working = trimmed;
    while (serialized.length > MAX_TOTAL_BYTES && working.length > 1) {
      working = working.slice(0, -1);
      serialized = JSON.stringify(working);
    }
    if (serialized.length > MAX_TOTAL_BYTES) {
      // Single snapshot too large for localStorage — keep in memory only
      memoryFallback = working;
      return;
    }
    localStorage.setItem(STORAGE_KEY, serialized);
    memoryFallback = null;
  } catch {
    memoryFallback = trimmed;
  }
}

export function listSnapshotsForNovel(novelId?: string): BulkEditSnapshot[] {
  const all = readAll();
  if (!novelId) return all;
  return all.filter((s) => s.novelId === novelId);
}

export function saveBulkEditSnapshot(params: {
  novelId: string;
  novelTitle: string;
  target: 'translated' | 'raw';
  label: string;
  previousTexts: Record<string, string>;
}): BulkEditSnapshot | null {
  const ids = Object.keys(params.previousTexts);
  if (ids.length === 0) return null;

  const snap: BulkEditSnapshot = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    novelId: params.novelId,
    novelTitle: params.novelTitle,
    target: params.target,
    label: params.label,
    createdAt: Date.now(),
    chapterCount: ids.length,
    previousTexts: params.previousTexts,
  };

  const next = [snap, ...readAll()].slice(0, MAX_SNAPSHOTS);
  writeAll(next);
  return snap;
}

export function deleteSnapshotById(snapshotId: string): void {
  const next = readAll().filter((s) => s.id !== snapshotId);
  writeAll(next);
}

export function clearSnapshotsForNovel(novelId: string): void {
  const next = readAll().filter((s) => s.novelId !== novelId);
  writeAll(next);
}

export function formatSnapshotTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return '';
  }
}
