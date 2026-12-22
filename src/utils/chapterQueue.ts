import type { Chapter } from '../types/xianxia';

export type ChapterSortMode =
  | 'default'
  | 'number_asc'
  | 'number_desc'
  | 'title_asc'
  | 'title_desc'
  | 'status_untranslated'
  | 'leftover_desc'
  | 'raw_desc'
  | 'raw_asc'
  | 'updated_desc';

export type ChapterFilterStatus =
  | 'all'
  | 'untranslated'
  | 'has_leftover'
  | 'clean'
  | 'selected'
  | 'no_raw';

export interface ChapterQueueMetric {
  leftoverCount: number;
  hasTrans: boolean;
}

export const CHAPTER_SORT_OPTIONS: Array<{ id: ChapterSortMode; label: string }> = [
  { id: 'default', label: 'Thứ tự gốc trong truyện' },
  { id: 'number_asc', label: 'Số chương: Nhỏ → Lớn' },
  { id: 'number_desc', label: 'Số chương: Lớn → Nhỏ' },
  { id: 'title_asc', label: 'Tên chương: A → Z' },
  { id: 'title_desc', label: 'Tên chương: Z → A' },
  { id: 'status_untranslated', label: 'Ưu tiên: Chưa dịch lên đầu' },
  { id: 'leftover_desc', label: 'Ưu tiên: Nhiều Hán tự sót nhất' },
  { id: 'raw_desc', label: 'Độ dài Raw: Dài → Ngắn' },
  { id: 'raw_asc', label: 'Độ dài Raw: Ngắn → Dài' },
  { id: 'updated_desc', label: 'Mới cập nhật gần nhất' },
];

export const CHAPTER_FILTER_OPTIONS: Array<{ id: ChapterFilterStatus; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'untranslated', label: 'Chưa dịch' },
  { id: 'has_leftover', label: 'Còn Hán tự sót' },
  { id: 'clean', label: 'Thuần Việt (0 sót)' },
  { id: 'selected', label: 'Đang chọn' },
  { id: 'no_raw', label: 'Thiếu Raw' },
];

export function resolveEffectiveChapterNumber(ch: Chapter, fallbackIndex = 0): number {
  if (typeof ch.number === 'number' && Number.isFinite(ch.number) && ch.number > 0) {
    return ch.number;
  }
  const match = ch.title.match(/(?:chương|chuong|ch|第)\s*(\d+)/i);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallbackIndex + 1;
}

function stripDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function sortChaptersForQueue(
  chapters: Chapter[],
  mode: ChapterSortMode,
  metrics: Map<string, ChapterQueueMetric>
): Chapter[] {
  if (mode === 'default') return [...chapters];

  const indexed = chapters.map((ch, idx) => ({
    ch,
    idx,
    num: resolveEffectiveChapterNumber(ch, idx),
    metric: metrics.get(ch.id) || { leftoverCount: 0, hasTrans: ch.translatedText.trim().length > 0 },
    hasRaw: ch.rawText.trim().length > 0,
    rawLen: ch.rawText.trim().length,
  }));

  const compareTitle = (a: Chapter, b: Chapter) =>
    a.title.localeCompare(b.title, 'vi', { numeric: true, sensitivity: 'base' });

  const statusPriority = (item: (typeof indexed)[number]): number => {
    if (item.hasRaw && !item.metric.hasTrans) return 0; // Untranslated with raw
    if (item.metric.hasTrans && item.metric.leftoverCount > 0) return 1; // Translated with leftover
    if (item.metric.hasTrans) return 2; // Clean translated
    return 3; // No raw
  };

  indexed.sort((a, b) => {
    switch (mode) {
      case 'number_asc':
        if (a.num !== b.num) return a.num - b.num;
        return a.idx - b.idx;
      case 'number_desc':
        if (a.num !== b.num) return b.num - a.num;
        return b.idx - a.idx;
      case 'title_asc': {
        const cmp = compareTitle(a.ch, b.ch);
        return cmp !== 0 ? cmp : a.num - b.num;
      }
      case 'title_desc': {
        const cmp = compareTitle(b.ch, a.ch);
        return cmp !== 0 ? cmp : b.num - a.num;
      }
      case 'status_untranslated': {
        const pDiff = statusPriority(a) - statusPriority(b);
        if (pDiff !== 0) return pDiff;
        if (a.num !== b.num) return a.num - b.num;
        return a.idx - b.idx;
      }
      case 'leftover_desc': {
        if (b.metric.leftoverCount !== a.metric.leftoverCount) {
          return b.metric.leftoverCount - a.metric.leftoverCount;
        }
        const pDiff = statusPriority(a) - statusPriority(b);
        if (pDiff !== 0) return pDiff;
        return a.num - b.num;
      }
      case 'raw_desc':
        if (b.rawLen !== a.rawLen) return b.rawLen - a.rawLen;
        return a.num - b.num;
      case 'raw_asc': {
        if (a.rawLen === 0 && b.rawLen > 0) return 1;
        if (b.rawLen === 0 && a.rawLen > 0) return -1;
        if (a.rawLen !== b.rawLen) return a.rawLen - b.rawLen;
        return a.num - b.num;
      }
      case 'updated_desc':
        if ((b.ch.updatedAt || 0) !== (a.ch.updatedAt || 0)) {
          return (b.ch.updatedAt || 0) - (a.ch.updatedAt || 0);
        }
        return a.num - b.num;
      default:
        return a.idx - b.idx;
    }
  });

  return indexed.map((item) => item.ch);
}

export function filterChaptersForQueue(
  chapters: Chapter[],
  status: ChapterFilterStatus,
  searchQuery: string,
  selectedIds: Set<string>,
  metrics: Map<string, ChapterQueueMetric>
): Chapter[] {
  const normalizedQuery = stripDiacritics(searchQuery.trim());

  return chapters.filter((ch, idx) => {
    const hasRaw = ch.rawText.trim().length > 0;
    const metric = metrics.get(ch.id) || {
      leftoverCount: 0,
      hasTrans: ch.translatedText.trim().length > 0,
    };

    if (status === 'untranslated' && (!hasRaw || metric.hasTrans)) return false;
    if (status === 'has_leftover' && (!metric.hasTrans || metric.leftoverCount === 0)) return false;
    if (status === 'clean' && (!metric.hasTrans || metric.leftoverCount > 0)) return false;
    if (status === 'selected' && !selectedIds.has(ch.id)) return false;
    if (status === 'no_raw' && hasRaw) return false;

    if (normalizedQuery) {
      const titleNorm = stripDiacritics(ch.title);
      const numStr = String(resolveEffectiveChapterNumber(ch, idx));
      if (!titleNorm.includes(normalizedQuery) && !numStr.includes(normalizedQuery)) {
        return false;
      }
    }

    return true;
  });
}

export interface ParsedRangeResult {
  valid: boolean;
  intervals: Array<[number, number]>;
  error?: string;
}

/**
 * Parses flexible chapter range expressions such as:
 * "1-50", "50-10", "1-10, 15, 22..30, 80-", "-25", "chương 5 đến 18"
 */
export function parseChapterRangeExpression(
  rawExpression: string,
  maxChapterNumber: number
): ParsedRangeResult {
  const trimmed = rawExpression.trim();
  if (!trimmed) {
    return { valid: false, intervals: [], error: 'Nhập khoảng số chương (VD: 1-50, 68, 80-).' };
  }

  // Normalize Vietnamese connectors and unicode dashes into standard '-'
  const normalized = trimmed
    .replace(/đến|toi|tới|to|->|=>|[–—~]/gi, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/(?:chương|chuong|ch\.?|c(?=\d))/gi, '')
    .replace(/[;]+/g, ',');

  const tokens = normalized
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return { valid: false, intervals: [], error: 'Không nhận diện được khoảng chương hợp lệ.' };
  }

  const intervals: Array<[number, number]> = [];
  const safeMax = Math.max(1, maxChapterNumber);

  for (const token of tokens) {
    // Allow space-separated single numbers too if no dash is inside
    if (!token.includes('-')) {
      const subParts = token.split(/\s+/).filter(Boolean);
      for (const part of subParts) {
        if (!/^\d+$/.test(part)) {
          return {
            valid: false,
            intervals: [],
            error: `Cú pháp chưa hợp lệ ở "${part}". Dùng dạng 1-50, 62, 80-.`,
          };
        }
        const n = Number.parseInt(part, 10);
        if (n > 0) intervals.push([n, n]);
      }
      continue;
    }

    const rangeMatch = token.match(/^(\d*)\s*-\s*(\d*)$/);
    if (!rangeMatch) {
      return {
        valid: false,
        intervals: [],
        error: `Khoảng "${token}" chưa đúng định dạng (VD: 1-50 hoặc 80-).`,
      };
    }

    const [, leftRaw, rightRaw] = rangeMatch;
    if (!leftRaw && !rightRaw) {
      return { valid: false, intervals: [], error: 'Cần nhập ít nhất một đầu số cho khoảng "-".' };
    }

    const start = leftRaw ? Number.parseInt(leftRaw, 10) : 1;
    const end = rightRaw ? Number.parseInt(rightRaw, 10) : safeMax;

    if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= 0) {
      return { valid: false, intervals: [], error: `Số chương phải lớn hơn 0 ở "${token}".` };
    }

    intervals.push(start <= end ? [start, end] : [end, start]);
  }

  return { valid: intervals.length > 0, intervals };
}

export function matchChaptersByRange(
  chapters: Chapter[],
  rawExpression: string,
  options?: { onlyWithRaw?: boolean; onlyUntranslated?: boolean }
): {
  valid: boolean;
  matchedIds: string[];
  matchedChapters: Chapter[];
  error?: string;
} {
  const maxNum = chapters.reduce(
    (max, ch, idx) => Math.max(max, resolveEffectiveChapterNumber(ch, idx)),
    1
  );
  const parsed = parseChapterRangeExpression(rawExpression, maxNum);
  if (!parsed.valid) {
    return { valid: false, matchedIds: [], matchedChapters: [], error: parsed.error };
  }

  const matchedChapters: Chapter[] = [];
  chapters.forEach((ch, idx) => {
    const num = resolveEffectiveChapterNumber(ch, idx);
    const inRange = parsed.intervals.some(([lo, hi]) => num >= lo && num <= hi);
    if (!inRange) return;
    if (options?.onlyWithRaw && !ch.rawText.trim()) return;
    if (options?.onlyUntranslated && ch.translatedText.trim()) return;
    matchedChapters.push(ch);
  });

  return {
    valid: true,
    matchedIds: matchedChapters.map((c) => c.id),
    matchedChapters,
  };
}

/**
 * Resolves the chronologically preceding chapter in story order (sorted by chapter number asc)
 * so continuity context stays accurate even when the queue runs in descending or custom sort order.
 */
export function findChronologicalPredecessorContext(
  allChapters: Chapter[],
  currentChapterId: string,
  translatedMap: Map<string, string>,
  contextChars: number
): string {
  if (contextChars <= 0 || allChapters.length <= 1) return '';
  const ordered = allChapters
    .map((ch, idx) => ({ ch, idx, num: resolveEffectiveChapterNumber(ch, idx) }))
    .sort((a, b) => (a.num !== b.num ? a.num - b.num : a.idx - b.idx));

  const pos = ordered.findIndex((item) => item.ch.id === currentChapterId);
  if (pos <= 0) return '';

  const prevChapter = ordered[pos - 1].ch;
  const text = (translatedMap.get(prevChapter.id) ?? prevChapter.translatedText).trim();
  if (!text) return '';
  return text.slice(-contextChars);
}

/**
 * Returns the trailing excerpt of the chronologically preceding chapter's raw Chinese text
 * (instant, zero-wait fallback when that chapter is still being translated in parallel).
 */
export function findChronologicalPredecessorRawTail(
  allChapters: Chapter[],
  currentChapterId: string,
  contextChars: number
): string {
  if (contextChars <= 0 || allChapters.length <= 1) return '';
  const ordered = allChapters
    .map((ch, idx) => ({ ch, idx, num: resolveEffectiveChapterNumber(ch, idx) }))
    .sort((a, b) => (a.num !== b.num ? a.num - b.num : a.idx - b.idx));

  const pos = ordered.findIndex((item) => item.ch.id === currentChapterId);
  if (pos <= 0) return '';

  const prevChapter = ordered[pos - 1].ch;
  const raw = prevChapter.rawText.trim();
  if (!raw) return '';
  return raw.slice(-contextChars);
}
