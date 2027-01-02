import type { Chapter, ChapterWorkflowStatus, Novel } from '../types/xianxia';

const HANZI_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;

export interface NovelMetrics {
  novelId: string;
  totalChapters: number;
  totalRaw: number;
  totalTranslated: number;
  pending: number;
  reviewed: number;
  emptyCount: number;
  trashedCount: number;
  rawOnlyCount: number;
  translatedMissingRawCount: number;
  pct: number;
  updatedAt: number;
  hasLoadedChapters: boolean;
}

export interface LibraryMetrics {
  novelCount: number;
  totalChapters: number;
  totalRaw: number;
  totalTranslated: number;
  pending: number;
  reviewed: number;
  emptyCount: number;
  trashedCount: number;
  pct: number;
  updatedAt: number;
}

export type IntegrityIssueKind =
  | 'duplicate_number'
  | 'missing_number'
  | 'raw_untranslated'
  | 'translated_missing_raw'
  | 'hanzi_in_title'
  | 'hanzi_in_synopsis'
  | 'empty_chapter';

export interface IntegrityIssueItem {
  id: string;
  kind: IntegrityIssueKind;
  severity: 'high' | 'medium' | 'low';
  novelId: string;
  novelTitle: string;
  chapterId?: string;
  chapterNumber?: number;
  message: string;
}

export function isChapterDeleted(ch: Chapter): boolean {
  return typeof ch.deletedAt === 'number' && ch.deletedAt > 0;
}

export function getActiveChapters(chapters: Chapter[]): Chapter[] {
  return chapters.filter((ch) => !isChapterDeleted(ch));
}

export function getTrashedChapters(chapters: Chapter[]): Chapter[] {
  return chapters
    .filter((ch) => isChapterDeleted(ch))
    .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
}

export function chapterHasRaw(ch: Chapter): boolean {
  if (typeof ch.hasRaw === 'boolean') return ch.hasRaw || ch.rawText.trim().length > 0;
  return ch.rawText.trim().length > 0;
}

export function chapterHasTranslated(ch: Chapter): boolean {
  if (typeof ch.hasTranslated === 'boolean') {
    return ch.hasTranslated || ch.translatedText.trim().length > 0;
  }
  return ch.translatedText.trim().length > 0;
}

export function getEffectiveChapterStatus(ch: Chapter): ChapterWorkflowStatus {
  if (
    ch.status === 'approved' ||
    ch.status === 'reviewed' ||
    ch.status === 'translated' ||
    ch.status === 'raw'
  ) {
    return ch.status;
  }
  return chapterHasTranslated(ch) ? 'translated' : 'raw';
}

export function isStatusAtLeastTranslated(status: ChapterWorkflowStatus): boolean {
  return status === 'translated' || status === 'reviewed' || status === 'approved';
}

/**
 * Canonical single-source-of-truth metrics calculation for a single novel.
 * Matches server definitions in api/_stats.ts:
 *  - totalRaw: chapters with Chinese raw text
 *  - totalTranslated: chapters with translated text & workflow status >= 'translated'
 *  - pending: max(0, totalRaw - totalTranslated)
 *  - reviewed: chapters with status === 'approved'
 */
export function computeNovelMetrics(novel: Novel): NovelMetrics {
  const hasLoadedChapters = novel.chapters.length > 0;
  if (!hasLoadedChapters) {
    const totalChapters = Math.max(0, novel.chapterCount ?? 0);
    const totalTranslated = Math.min(totalChapters, Math.max(0, novel.translatedCount ?? 0));
    const totalRaw = Math.min(totalChapters, Math.max(totalTranslated, novel.rawCount ?? totalChapters));
    const pending = Math.max(0, totalRaw - totalTranslated);
    const emptyCount = Math.max(0, totalChapters - Math.max(totalRaw, totalTranslated));
    const pct =
      totalRaw > 0
        ? Math.min(100, Math.round((totalTranslated / totalRaw) * 100))
        : totalChapters > 0
        ? Math.min(100, Math.round((totalTranslated / totalChapters) * 100))
        : 0;
    return {
      novelId: novel.id,
      totalChapters,
      totalRaw,
      totalTranslated,
      pending,
      reviewed: 0,
      emptyCount,
      trashedCount: 0,
      rawOnlyCount: pending,
      translatedMissingRawCount: 0,
      pct,
      updatedAt: novel.updatedAt || Date.now(),
      hasLoadedChapters: false,
    };
  }

  let totalRaw = 0;
  let totalTranslated = 0;
  let reviewed = 0;
  let emptyCount = 0;
  let rawOnlyCount = 0;
  let translatedMissingRawCount = 0;
  let trashedCount = 0;
  let latestUpdate = novel.updatedAt || 0;

  for (const ch of novel.chapters) {
    if (ch.updatedAt && ch.updatedAt > latestUpdate) latestUpdate = ch.updatedAt;
    if (isChapterDeleted(ch)) {
      trashedCount += 1;
      continue;
    }
    const hasRaw = chapterHasRaw(ch);
    const hasTrans = chapterHasTranslated(ch);
    const status = getEffectiveChapterStatus(ch);

    if (hasRaw) totalRaw += 1;
    if (hasTrans && isStatusAtLeastTranslated(status)) {
      totalTranslated += 1;
      if (!hasRaw) translatedMissingRawCount += 1;
      if (status === 'approved') reviewed += 1;
    } else if (hasRaw) {
      rawOnlyCount += 1;
    } else {
      emptyCount += 1;
    }
  }

  const activeTotal = novel.chapters.length - trashedCount;
  const pending = Math.max(0, totalRaw - Math.min(totalRaw, totalTranslated - translatedMissingRawCount));
  const denom = totalRaw > 0 ? totalRaw : activeTotal;
  const pct = denom > 0 ? Math.min(100, Math.round((totalTranslated / denom) * 100)) : 0;

  return {
    novelId: novel.id,
    totalChapters: activeTotal,
    totalRaw,
    totalTranslated,
    pending,
    reviewed,
    emptyCount,
    trashedCount,
    rawOnlyCount,
    translatedMissingRawCount,
    pct,
    updatedAt: latestUpdate || Date.now(),
    hasLoadedChapters: true,
  };
}

export function computeLibraryMetrics(novels: Novel[]): LibraryMetrics {
  let totalChapters = 0;
  let totalRaw = 0;
  let totalTranslated = 0;
  let pending = 0;
  let reviewed = 0;
  let emptyCount = 0;
  let trashedCount = 0;
  let updatedAt = 0;

  for (const novel of novels) {
    const m = computeNovelMetrics(novel);
    totalChapters += m.totalChapters;
    totalRaw += m.totalRaw;
    totalTranslated += m.totalTranslated;
    pending += m.pending;
    reviewed += m.reviewed;
    emptyCount += m.emptyCount;
    trashedCount += m.trashedCount;
    if (m.updatedAt > updatedAt) updatedAt = m.updatedAt;
  }

  const denom = totalRaw > 0 ? totalRaw : totalChapters;
  const pct = denom > 0 ? Math.min(100, Math.round((totalTranslated / denom) * 100)) : 0;

  return {
    novelCount: novels.length,
    totalChapters,
    totalRaw,
    totalTranslated,
    pending,
    reviewed,
    emptyCount,
    trashedCount,
    pct,
    updatedAt: updatedAt || Date.now(),
  };
}

/**
 * Full data-integrity audit across all loaded novels.
 * Detects duplicates, gaps, raw-only, translated-missing-raw, Hanzi in metadata, and empty chapters.
 */
export function scanLibraryIntegrity(novels: Novel[], maxPerKind = 120): IntegrityIssueItem[] {
  const issues: IntegrityIssueItem[] = [];
  const counts = new Map<IntegrityIssueKind, number>();
  const push = (item: IntegrityIssueItem) => {
    const c = counts.get(item.kind) || 0;
    if (c >= maxPerKind) return;
    counts.set(item.kind, c + 1);
    issues.push(item);
  };

  for (const novel of novels) {
    if (HANZI_RE.test(novel.title || '')) {
      push({
        id: `${novel.id}:title_hanzi`,
        kind: 'hanzi_in_title',
        severity: 'high',
        novelId: novel.id,
        novelTitle: novel.title,
        message: `Tên truyện còn ký tự Hán: "${novel.title}"`,
      });
    }
    if (HANZI_RE.test(novel.synopsis || '')) {
      push({
        id: `${novel.id}:synopsis_hanzi`,
        kind: 'hanzi_in_synopsis',
        severity: 'medium',
        novelId: novel.id,
        novelTitle: novel.title,
        message: `Phần giới thiệu của "${novel.title}" còn chứa ký tự Hán chưa dịch.`,
      });
    }

    const active = getActiveChapters(novel.chapters);
    if (active.length === 0) continue;

    const seenNumbers = new Map<number, Chapter[]>();
    for (const ch of active) {
      const numKey = Math.floor(ch.number);
      const list = seenNumbers.get(numKey) || [];
      list.push(ch);
      seenNumbers.set(numKey, list);

      const hasRaw = chapterHasRaw(ch);
      const hasTrans = chapterHasTranslated(ch);

      if (!hasRaw && !hasTrans) {
        push({
          id: `${novel.id}:${ch.id}:empty`,
          kind: 'empty_chapter',
          severity: 'high',
          novelId: novel.id,
          novelTitle: novel.title,
          chapterId: ch.id,
          chapterNumber: ch.number,
          message: `Chương ${ch.number} rỗng cả bản gốc lẫn bản dịch.`,
        });
      } else if (hasRaw && !hasTrans) {
        push({
          id: `${novel.id}:${ch.id}:raw_untrans`,
          kind: 'raw_untranslated',
          severity: 'low',
          novelId: novel.id,
          novelTitle: novel.title,
          chapterId: ch.id,
          chapterNumber: ch.number,
          message: `Chương ${ch.number} có raw nhưng chưa có bản dịch.`,
        });
      } else if (!hasRaw && hasTrans) {
        push({
          id: `${novel.id}:${ch.id}:trans_no_raw`,
          kind: 'translated_missing_raw',
          severity: 'medium',
          novelId: novel.id,
          novelTitle: novel.title,
          chapterId: ch.id,
          chapterNumber: ch.number,
          message: `Chương ${ch.number} đã có bản dịch nhưng thiếu bản gốc Hán.`,
        });
      }

      if (HANZI_RE.test(ch.title || '')) {
        push({
          id: `${novel.id}:${ch.id}:title_hanzi`,
          kind: 'hanzi_in_title',
          severity: 'medium',
          novelId: novel.id,
          novelTitle: novel.title,
          chapterId: ch.id,
          chapterNumber: ch.number,
          message: `Tiêu đề chương ${ch.number} còn Hán tự: "${ch.title.slice(0, 60)}"`,
        });
      }
    }

    for (const [num, group] of seenNumbers.entries()) {
      if (group.length > 1) {
        push({
          id: `${novel.id}:dup:${num}`,
          kind: 'duplicate_number',
          severity: 'high',
          novelId: novel.id,
          novelTitle: novel.title,
          chapterId: group[0].id,
          chapterNumber: num,
          message: `Số chương ${num} bị trùng ${group.length} lần (${group.map((g) => g.title || g.id).slice(0, 3).join(', ')}).`,
        });
      }
    }

    const sortedNums = Array.from(seenNumbers.keys()).sort((a, b) => a - b);
    if (sortedNums.length > 1) {
      const start = Math.max(1, sortedNums[0]);
      const end = sortedNums[sortedNums.length - 1];
      const numSet = new Set(sortedNums);
      let gapReported = 0;
      for (let n = start; n <= end && gapReported < 20; n++) {
        if (!numSet.has(n)) {
          gapReported += 1;
          push({
            id: `${novel.id}:miss:${n}`,
            kind: 'missing_number',
            severity: 'medium',
            novelId: novel.id,
            novelTitle: novel.title,
            chapterNumber: n,
            message: `Thiếu chương số ${n} (giữa khoảng ${start}–${end}).`,
          });
        }
      }
    }
  }

  const sevRank = { high: 0, medium: 1, low: 2 };
  return issues.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);
}

export interface BackupDiffSummary {
  addedNovels: number;
  updatedNovels: number;
  addedChapters: number;
  overwrittenChapters: number;
  keptChapters: number;
  previewTitles: string[];
}

export function computeBackupDiff(currentNovels: Novel[], backupNovels: Novel[]): BackupDiffSummary {
  const currentMap = new Map(currentNovels.map((n) => [n.id, n]));
  let addedNovels = 0;
  let updatedNovels = 0;
  let addedChapters = 0;
  let overwrittenChapters = 0;
  let keptChapters = 0;
  const previewTitles: string[] = [];

  for (const bNovel of backupNovels) {
    const existing = currentMap.get(bNovel.id);
    if (!existing) {
      addedNovels += 1;
      addedChapters += bNovel.chapters.length;
      if (previewTitles.length < 6) previewTitles.push(`+ ${bNovel.title} (${bNovel.chapters.length} ch)`);
      continue;
    }

    const existingChMap = new Map(existing.chapters.map((c) => [c.id, c]));
    let nAdded = 0;
    let nOverwritten = 0;

    for (const bCh of bNovel.chapters) {
      const eCh = existingChMap.get(bCh.id);
      if (!eCh) {
        nAdded += 1;
      } else if (
        eCh.translatedText !== bCh.translatedText ||
        eCh.rawText !== bCh.rawText ||
        eCh.title !== bCh.title
      ) {
        nOverwritten += 1;
      } else {
        keptChapters += 1;
      }
    }

    if (nAdded > 0 || nOverwritten > 0) {
      updatedNovels += 1;
      addedChapters += nAdded;
      overwrittenChapters += nOverwritten;
      if (previewTitles.length < 6) {
        previewTitles.push(`~ ${bNovel.title} (+${nAdded} mới, ${nOverwritten} ghi đè)`);
      }
    }
  }

  return {
    addedNovels,
    updatedNovels,
    addedChapters,
    overwrittenChapters,
    keptChapters,
    previewTitles,
  };
}

export function formatSyncTime(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts)) return 'Chưa có';
  try {
    return new Date(ts).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}
