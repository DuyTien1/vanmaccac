import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Replace,
  Search,
  X,
} from 'lucide-react';
import type { Chapter, Novel } from '../types/xianxia';
import { saveBulkEditSnapshot } from '../utils/snapshotStore';
import { saveChapterRevisionSnapshot } from '../utils/chapterRevisions';

export interface FindReplaceTheme {
  pageBg: string;
  surfaceBg: string;
  border: string;
  heading: string;
  text: string;
  muted: string;
  accent: string;
  accentText: string;
}

interface FindReplaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  novel: Novel;
  activeChapter: Chapter;
  initialQuery?: string;
  initialTarget?: 'translated' | 'raw';
  theme: FindReplaceTheme;
  isHydratingNovel?: boolean;
  hydratingNovelProgress?: { loaded: number; total: number } | null;
  onEnsureFullNovelLoaded?: (novelId: string) => Promise<Chapter[]>;
  onJumpToChapter: (chapterId: string, query: string, target: 'translated' | 'raw') => void;
  onUpdateSingleChapter: (novelId: string, chapterId: string, target: 'translated' | 'raw', nextText: string) => void;
  onBatchUpdateChapters: (
    novelId: string,
    target: 'translated' | 'raw',
    updates: Record<string, string>,
    baseChapters?: Chapter[]
  ) => void;
  onNotify: (message: string, durationMs?: number) => void;
}

function escapeRegExpLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;
const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/;

function buildSearchRegex(
  needle: string,
  caseSensitive: boolean,
  wholeWord: boolean
): RegExp | null {
  if (!needle) return null;
  const escaped = escapeRegExpLiteral(needle);
  const firstChar = needle[0] || '';
  const lastChar = needle[needle.length - 1] || '';
  const applyStart =
    wholeWord && WORD_CHAR_RE.test(firstChar) && !CJK_CHAR_RE.test(firstChar);
  const applyEnd =
    wholeWord && WORD_CHAR_RE.test(lastChar) && !CJK_CHAR_RE.test(lastChar);

  if (applyStart || applyEnd) {
    const prefix = applyStart ? '(?<![\\p{L}\\p{N}_])' : '';
    const suffix = applyEnd ? '(?![\\p{L}\\p{N}_])' : '';
    try {
      return new RegExp(`${prefix}${escaped}${suffix}`, caseSensitive ? 'gu' : 'giu');
    } catch {
      return new RegExp(escaped, caseSensitive ? 'g' : 'gi');
    }
  }
  return new RegExp(escaped, caseSensitive ? 'g' : 'gi');
}

function replaceWithRegex(
  text: string,
  needle: string,
  replacement: string,
  caseSensitive: boolean,
  wholeWord: boolean
): { nextText: string; count: number } {
  const re = buildSearchRegex(needle, caseSensitive, wholeWord);
  if (!text || !re) return { nextText: text, count: 0 };
  let count = 0;
  const nextText = text.replace(re, () => {
    count += 1;
    return replacement;
  });
  return { nextText, count };
}

function buildSnippet(
  text: string,
  needle: string,
  caseSensitive: boolean,
  wholeWord: boolean
): { before: string; match: string; after: string } | null {
  const re = buildSearchRegex(needle, caseSensitive, wholeWord);
  if (!text || !re) return null;
  const m = re.exec(text);
  if (!m) return null;
  const start = m.index;
  const match = m[0];
  const end = start + match.length;
  const ctx = 38;
  const sliceStart = Math.max(0, start - ctx);
  const sliceEnd = Math.min(text.length, end + ctx);
  const before = (sliceStart > 0 ? '…' : '') + text.slice(sliceStart, start).replace(/\s+/g, ' ');
  const after = text.slice(end, sliceEnd).replace(/\s+/g, ' ') + (sliceEnd < text.length ? '…' : '');
  return { before, match, after };
}

interface MatchPreviewItem {
  chapter: Chapter;
  count: number;
  snippet: { before: string; match: string; after: string } | null;
}

export const FindReplaceModal: React.FC<FindReplaceModalProps> = ({
  isOpen,
  onClose,
  novel,
  activeChapter,
  initialQuery = '',
  initialTarget = 'translated',
  theme,
  isHydratingNovel = false,
  hydratingNovelProgress = null,
  onEnsureFullNovelLoaded,
  onJumpToChapter,
  onUpdateSingleChapter,
  onBatchUpdateChapters,
  onNotify,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [replacement, setReplacement] = useState('');
  const [target, setTarget] = useState<'translated' | 'raw'>(initialTarget);
  const [caseSensitive, setCaseSensitive] = useState(true);
  const [wholeWord, setWholeWord] = useState(false);
  const [confirmNovel, setConfirmNovel] = useState(false);
  const [diffAcknowledged, setDiffAcknowledged] = useState(false);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());

  const [fullChapters, setFullChapters] = useState<Chapter[] | null>(null);
  const [hydrationState, setHydrationState] = useState<
    'idle' | 'loading' | 'ready' | 'partial' | 'error'
  >('idle');
  const [hydrationError, setHydrationError] = useState<string | null>(null);
  const [isApplying, setIsApplying] = useState(false);

  const fromInputRef = useRef<HTMLInputElement>(null);
  const toInputRef = useRef<HTMLInputElement>(null);
  const loadSeqRef = useRef(0);

  const expectedTotal = Math.max(novel.chapterCount ?? 0, novel.chapters.length);

  const runHydration = async (forceRetry = false) => {
    const seq = ++loadSeqRef.current;
    if (novel.syncStatus === 'local_only' || !onEnsureFullNovelLoaded) {
      setFullChapters(novel.chapters);
      setHydrationState('ready');
      setHydrationError(null);
      return;
    }

    const alreadyComplete =
      !forceRetry &&
      novel.chaptersHydrated &&
      novel.chapters.length > 0 &&
      novel.chapters.every(
        (c) =>
          (c.translatedLoaded || Boolean(c.translatedText?.trim())) &&
          (c.rawLoaded || Boolean(c.rawText?.trim()))
      );

    if (alreadyComplete) {
      setFullChapters(novel.chapters);
      setHydrationState('ready');
      setHydrationError(null);
      return;
    }

    setHydrationState('loading');
    setHydrationError(null);
    try {
      const loaded = await onEnsureFullNovelLoaded(novel.id);
      if (loadSeqRef.current !== seq) return;
      const mergedList = loaded.length > 0 ? loaded : novel.chapters;
      setFullChapters(mergedList);
      if (expectedTotal > 0 && mergedList.length < expectedTotal) {
        setHydrationState('partial');
        setHydrationError(
          `Mới tải được ${mergedList.length}/${expectedTotal} chương. Hãy bấm "Thử lại" để đảm bảo không sót chương xa.`
        );
      } else {
        setHydrationState('ready');
        setHydrationError(null);
      }
    } catch (err) {
      if (loadSeqRef.current !== seq) return;
      setHydrationState('error');
      setHydrationError(
        err instanceof Error
          ? err.message
          : 'Không thể tải toàn bộ chương từ máy chủ. Kiểm tra mạng và thử lại.'
      );
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setQuery(initialQuery);
    setDebouncedQuery(initialQuery);
    setReplacement('');
    setTarget(initialTarget);
    setConfirmNovel(false);
    setDiffAcknowledged(false);
    setExcludedIds(new Set());
    setIsApplying(false);
    void runHydration(false);

    const timer = window.setTimeout(() => {
      if (initialQuery) {
        toInputRef.current?.focus();
      } else {
        fromInputRef.current?.focus();
      }
    }, 40);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, novel.id, initialQuery, initialTarget]);

  // Keep local snapshot in sync with novel.chapters while ready (e.g. right after editing)
  useEffect(() => {
    if (!isOpen) return;
    if (novel.chaptersHydrated && hydrationState === 'ready') {
      setFullChapters(novel.chapters);
    }
  }, [isOpen, novel.chapters, novel.chaptersHydrated, hydrationState]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery(query);
      setConfirmNovel(false);
    }, 150);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const chaptersToScan = fullChapters || novel.chapters;

  const { chapterMatches, matchesList, totalMatches } = useMemo(() => {
    if (!isOpen || !debouncedQuery) {
      return { chapterMatches: 0, matchesList: [] as MatchPreviewItem[], totalMatches: 0 };
    }
    const reCheck = buildSearchRegex(debouncedQuery, caseSensitive, wholeWord);
    if (!reCheck) {
      return { chapterMatches: 0, matchesList: [] as MatchPreviewItem[], totalMatches: 0 };
    }

    const activeSrc =
      (target === 'raw' ? activeChapter.rawText : activeChapter.translatedText) || '';
    const chCount = replaceWithRegex(
      activeSrc,
      debouncedQuery,
      debouncedQuery,
      caseSensitive,
      wholeWord
    ).count;

    const list: MatchPreviewItem[] = [];
    let total = 0;
    for (const ch of chaptersToScan) {
      const src = (target === 'raw' ? ch.rawText : ch.translatedText) || '';
      if (!src) continue;
      const count = replaceWithRegex(src, debouncedQuery, debouncedQuery, caseSensitive, wholeWord).count;
      if (count > 0) {
        total += count;
        list.push({
          chapter: ch,
          count,
          snippet: buildSnippet(src, debouncedQuery, caseSensitive, wholeWord),
        });
      }
    }
    return { chapterMatches: chCount, matchesList: list, totalMatches: total };
  }, [isOpen, debouncedQuery, chaptersToScan, activeChapter, target, caseSensitive, wholeWord]);

  const selectedItems = useMemo(
    () => matchesList.filter((item) => !excludedIds.has(item.chapter.id)),
    [matchesList, excludedIds]
  );

  const selectedMatchesCount = useMemo(
    () => selectedItems.reduce((acc, item) => acc + item.count, 0),
    [selectedItems]
  );

  if (!isOpen) return null;

  const loadedCount =
    hydrationState === 'loading' && hydratingNovelProgress
      ? hydratingNovelProgress.loaded
      : chaptersToScan.length;
  const totalCountDisplay =
    hydrationState === 'loading' && hydratingNovelProgress && hydratingNovelProgress.total > 0
      ? hydratingNovelProgress.total
      : expectedTotal || chaptersToScan.length;
  const progressPct =
    totalCountDisplay > 0 ? Math.min(100, Math.round((loadedCount / totalCountDisplay) * 100)) : 0;

  const canReplaceWholeNovel =
    hydrationState === 'ready' &&
    !isHydratingNovel &&
    !isApplying &&
    Boolean(query) &&
    query === debouncedQuery &&
    query !== replacement &&
    selectedItems.length > 0;

  const canReplaceCurrentChapter =
    !isApplying &&
    Boolean(query) &&
    query === debouncedQuery &&
    query !== replacement &&
    chapterMatches > 0;

  const handleToggleChapter = (chapterId: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(chapterId)) next.delete(chapterId);
      else next.add(chapterId);
      return next;
    });
    setConfirmNovel(false);
  };

  const handleSelectAll = () => {
    setExcludedIds(new Set());
    setConfirmNovel(false);
  };

  const handleDeselectAll = () => {
    setExcludedIds(new Set(matchesList.map((m) => m.chapter.id)));
    setConfirmNovel(false);
  };

  const handleReplaceCurrent = () => {
    if (!canReplaceCurrentChapter) return;
    const sourceText =
      (target === 'raw' ? activeChapter.rawText : activeChapter.translatedText) || '';
    const { nextText, count } = replaceWithRegex(
      sourceText,
      query,
      replacement,
      caseSensitive,
      wholeWord
    );
    if (count === 0) return;
    saveBulkEditSnapshot({
      novelId: novel.id,
      novelTitle: novel.title,
      target,
      label: `Thay "${query}" → "${replacement}" (${activeChapter.title})`,
      previousTexts: { [activeChapter.id]: sourceText },
    });
    onUpdateSingleChapter(novel.id, activeChapter.id, target, nextText);
    onNotify(`Đã thay "${query}" → "${replacement}" (${count} vị trí) trong ${activeChapter.title}.`, 3800);
    setConfirmNovel(false);
  };

  const handleReplaceSelectedAcrossNovel = async () => {
    if (!canReplaceWholeNovel) return;
    setIsApplying(true);
    try {
      // Guarantee we operate on the freshly hydrated full list (avoid stale React state)
      let workingChapters = fullChapters || novel.chapters;
      if (novel.syncStatus !== 'local_only' && onEnsureFullNovelLoaded && hydrationState !== 'ready') {
        const fetched = await onEnsureFullNovelLoaded(novel.id);
        if (fetched.length > 0) {
          workingChapters = fetched;
          setFullChapters(fetched);
        }
      }

      const updates: Record<string, string> = {};
      const previousTexts: Record<string, string> = {};
      let replacedTotal = 0;

      for (const ch of workingChapters) {
        if (excludedIds.has(ch.id)) continue;
        const src = (target === 'raw' ? ch.rawText : ch.translatedText) || '';
        if (!src) continue;
        const { nextText, count } = replaceWithRegex(
          src,
          query,
          replacement,
          caseSensitive,
          wholeWord
        );
        if (count > 0) {
          updates[ch.id] = nextText;
          previousTexts[ch.id] = src;
          replacedTotal += count;
        }
      }

      const changedChapters = Object.keys(updates).length;
      if (changedChapters === 0) {
        setConfirmNovel(false);
        onNotify('Không tìm thấy vị trí phù hợp để thay thế.', 2800);
        return;
      }

      saveBulkEditSnapshot({
        novelId: novel.id,
        novelTitle: novel.title,
        target,
        label: `Thay "${query}" → "${replacement}"`,
        previousTexts,
      });

      if (target === 'translated') {
        const snapshotTasks = workingChapters
          .filter((ch) => Object.prototype.hasOwnProperty.call(previousTexts, ch.id))
          .slice(0, 60)
          .map((ch) =>
            saveChapterRevisionSnapshot({
              novelId: novel.id,
              chapterId: ch.id,
              title: ch.title,
              translatedText: previousTexts[ch.id],
              reason: 'bulk_replace',
            })
          );
        void Promise.allSettled(snapshotTasks);
      }

      onBatchUpdateChapters(novel.id, target, updates, workingChapters);

      // Update local preview snapshot immediately so stats reflect the replacement
      setFullChapters(
        workingChapters.map((ch) => {
          if (!Object.prototype.hasOwnProperty.call(updates, ch.id)) return ch;
          return target === 'raw'
            ? { ...ch, rawText: updates[ch.id], updatedAt: Date.now() }
            : { ...ch, translatedText: updates[ch.id], updatedAt: Date.now() };
        })
      );

      setConfirmNovel(false);
      onNotify(
        `Đã thay "${query}" → "${replacement}" (${replacedTotal} vị trí trên ${changedChapters} chương).`,
        4800
      );
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[2px] font-sans-ui"
      role="dialog"
      aria-modal="true"
      aria-label="Tìm và thay thế toàn truyện"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          backgroundColor: theme.pageBg,
          borderColor: theme.border,
          color: theme.text,
        }}
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div
          style={{ borderColor: theme.border, backgroundColor: theme.surfaceBg }}
          className="flex items-center justify-between gap-3 px-4 py-3 border-b shrink-0"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Replace className="w-4 h-4 shrink-0" style={{ color: theme.accent }} />
              <h2 style={{ color: theme.heading }} className="text-sm font-semibold truncate">
                Tìm &amp; Thay thế toàn truyện
              </h2>
            </div>
            <p style={{ color: theme.muted }} className="text-[11px] truncate mt-0.5">
              {novel.title} · Ctrl+H mở nhanh · Esc đóng
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại Tìm và thay thế"
            style={{ color: theme.muted }}
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3 overflow-y-auto flex-1">
          {/* Hydration status banner */}
          <div
            style={{
              borderColor:
                hydrationState === 'error' || hydrationState === 'partial'
                  ? '#B45309'
                  : theme.border,
              backgroundColor: theme.surfaceBg,
            }}
            className="rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {hydrationState === 'loading' || isHydratingNovel ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" style={{ color: theme.accent }} />
                  <span className="tabular-nums">
                    Đang tải toàn bộ chương để quét chính xác:{' '}
                    <strong style={{ color: theme.heading }}>
                      {loadedCount}/{totalCountDisplay || '?'}
                    </strong>{' '}
                    ({progressPct}%)…
                  </span>
                </>
              ) : hydrationState === 'ready' ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: theme.accent }} />
                  <span className="tabular-nums">
                    Đã nạp đủ{' '}
                    <strong style={{ color: theme.heading }}>
                      {chaptersToScan.length}/{totalCountDisplay || chaptersToScan.length}
                    </strong>{' '}
                    chương (bản dịch &amp; bản gốc).
                  </span>
                </>
              ) : (
                <>
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="text-amber-800 dark:text-amber-300">
                    {hydrationError || 'Chưa nạp đủ dữ liệu toàn truyện.'}
                  </span>
                </>
              )}
            </div>

            {(hydrationState === 'error' || hydrationState === 'partial') && (
              <button
                type="button"
                onClick={() => void runHydration(true)}
                style={{ borderColor: theme.border, color: theme.heading }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium hover:opacity-80 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                Thử lại
              </button>
            )}
          </div>

          {hydrationState === 'loading' && (
            <div
              style={{ backgroundColor: theme.surfaceBg }}
              className="w-full h-1.5 rounded-full overflow-hidden"
            >
              <div
                style={{
                  width: `${Math.max(5, progressPct)}%`,
                  backgroundColor: theme.accent,
                }}
                className="h-full transition-all duration-200"
              />
            </div>
          )}

          {/* Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label style={{ color: theme.muted }} className="block text-[11px] font-medium">
                Tìm cụm từ
              </label>
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: theme.muted }}
                />
                <input
                  ref={fromInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Nhập từ hoặc cụm từ cần tìm..."
                  style={{
                    borderColor: theme.border,
                    backgroundColor: theme.surfaceBg,
                    color: theme.heading,
                  }}
                  className="w-full h-9 pl-8 pr-2.5 rounded-lg border text-xs focus:outline-none"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label style={{ color: theme.muted }} className="block text-[11px] font-medium">
                Thay bằng
              </label>
              <input
                ref={toInputRef}
                type="text"
                value={replacement}
                onChange={(e) => {
                  setReplacement(e.target.value);
                  setConfirmNovel(false);
                }}
                placeholder="Nhập cụm từ mới (để trống nếu muốn xóa)..."
                style={{
                  borderColor: theme.border,
                  backgroundColor: theme.surfaceBg,
                  color: theme.heading,
                }}
                className="w-full h-9 px-2.5 rounded-lg border text-xs focus:outline-none"
              />
            </div>
          </div>

          {/* Target & Options */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div
              style={{ backgroundColor: theme.surfaceBg, borderColor: theme.border }}
              className="inline-flex items-center p-0.5 rounded-lg border text-[11.5px]"
            >
              {(
                [
                  { id: 'translated', label: 'Bản dịch' },
                  { id: 'raw', label: 'Bản gốc (Raw)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setTarget(opt.id);
                    setConfirmNovel(false);
                    setExcludedIds(new Set());
                  }}
                  style={
                    target === opt.id
                      ? { backgroundColor: theme.accent, color: theme.accentText }
                      : { color: theme.muted }
                  }
                  className="px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer"
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
              <label
                style={{ color: theme.text }}
                className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              >
                <input
                  type="checkbox"
                  checked={caseSensitive}
                  onChange={(e) => {
                    setCaseSensitive(e.target.checked);
                    setConfirmNovel(false);
                  }}
                  className="rounded cursor-pointer"
                />
                Phân biệt hoa/thường
              </label>
              <label
                style={{ color: theme.text }}
                className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                title="Tránh thay nhầm một phần của từ dài hơn (VD: thay 'cô' không ảnh hưởng 'công')"
              >
                <input
                  type="checkbox"
                  checked={wholeWord}
                  onChange={(e) => {
                    setWholeWord(e.target.checked);
                    setConfirmNovel(false);
                  }}
                  className="rounded cursor-pointer"
                />
                Khớp nguyên từ
              </label>
            </div>
          </div>

          {/* Summary bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] pt-1">
            <div style={{ color: theme.muted }} className="tabular-nums">
              {debouncedQuery ? (
                <>
                  Chương này:{' '}
                  <strong style={{ color: theme.heading }}>{chapterMatches}</strong> vị trí · Toàn
                  truyện:{' '}
                  <strong style={{ color: theme.heading }}>{totalMatches}</strong> vị trí (
                  <strong style={{ color: theme.heading }}>{matchesList.length}</strong> chương)
                  {matchesList.length > 0 && selectedItems.length !== matchesList.length && (
                    <>
                      {' '}
                      · Đã chọn:{' '}
                      <strong style={{ color: theme.accent }}>
                        {selectedItems.length} chương ({selectedMatchesCount} vị trí)
                      </strong>
                    </>
                  )}
                </>
              ) : (
                'Nhập cụm từ cần tìm để quét và xem trước danh sách chương khớp.'
              )}
            </div>
            {matchesList.length > 0 && (
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  style={{ color: theme.accent }}
                  className="hover:underline cursor-pointer"
                >
                  Chọn tất cả
                </button>
                <span style={{ color: theme.border }}>|</span>
                <button
                  type="button"
                  onClick={handleDeselectAll}
                  style={{ color: theme.muted }}
                  className="hover:underline cursor-pointer"
                >
                  Bỏ chọn
                </button>
              </div>
            )}
          </div>

          {/* Preview list */}
          {debouncedQuery && (
            <div
              style={{ borderColor: theme.border, backgroundColor: theme.surfaceBg }}
              className="rounded-xl border max-h-[260px] overflow-y-auto divide-y divide-black/10 dark:divide-white/10"
            >
              {matchesList.length === 0 ? (
                <div style={{ color: theme.muted }} className="p-4 text-center text-xs">
                  {hydrationState === 'loading'
                    ? 'Đang tiếp tục nạp các chương còn lại...'
                    : `Không tìm thấy "${debouncedQuery}" trong ${target === 'raw' ? 'bản gốc' : 'bản dịch'}.`}
                </div>
              ) : (
                matchesList.map((item) => {
                  const isChecked = !excludedIds.has(item.chapter.id);
                  const isCurrent = item.chapter.id === activeChapter.id;
                  return (
                    <div
                      key={item.chapter.id}
                      className={`px-3 py-2 flex items-start gap-2.5 text-xs ${
                        isChecked ? '' : 'opacity-55'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => handleToggleChapter(item.chapter.id)}
                        className="mt-0.5 cursor-pointer shrink-0"
                        aria-label={`Chọn ${item.chapter.title}`}
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            style={{ color: theme.heading }}
                            className="font-medium truncate"
                          >
                            {item.chapter.title}
                            {isCurrent ? ' (đang đọc)' : ''}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              style={{ color: theme.accent }}
                              className="text-[11px] font-semibold tabular-nums"
                            >
                              {item.count} vị trí
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                onJumpToChapter(item.chapter.id, debouncedQuery, target);
                                onClose();
                              }}
                              style={{ borderColor: theme.border, color: theme.muted }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10.5px] hover:opacity-80 cursor-pointer"
                              title="Mở chương này để xem ngữ cảnh"
                            >
                              <ExternalLink className="w-2.5 h-2.5" />
                              Mở
                            </button>
                          </div>
                        </div>
                        {item.snippet && (
                          <p
                            style={{ color: theme.muted }}
                            className="text-[11px] leading-relaxed line-clamp-2"
                          >
                            {item.snippet.before}
                            <mark className="px-0.5 rounded bg-amber-300/60 dark:bg-amber-500/35 text-inherit font-semibold">
                              {item.snippet.match}
                            </mark>
                            {item.snippet.after}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div
          style={{ borderColor: theme.border, backgroundColor: theme.surfaceBg }}
          className="px-4 py-3 border-t flex flex-wrap items-center justify-between gap-2 shrink-0"
        >
          <span style={{ color: theme.muted }} className="text-[11px]">
            Tự lưu bản sao lưu để Hoàn tác (Undo) sau khi thay.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              style={{ color: theme.muted }}
              className="px-2.5 py-1.5 rounded-lg text-xs hover:opacity-80 cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={!canReplaceCurrentChapter}
              onClick={handleReplaceCurrent}
              style={{ borderColor: theme.accent, color: theme.accent }}
              className="px-3 py-1.5 rounded-lg border text-xs font-semibold hover:opacity-85 disabled:opacity-40 cursor-pointer tabular-nums"
            >
              Thay chương này ({chapterMatches})
            </button>

            {confirmNovel ? (
              <div className="w-full space-y-2 pt-2 border-t border-[var(--line)]/60">
                <div className="p-2.5 rounded-lg border border-[#B45309]/40 bg-[#FEF3C7]/45 dark:bg-[#451A03]/25 text-[11px] space-y-1">
                  <div className="font-semibold text-[#92400E] dark:text-[#FCD34D]">
                    Xem trước Diff (trước → sau) trên {selectedItems.length} chương ({selectedMatchesCount} vị trí):
                  </div>
                  {selectedItems.slice(0, 3).map((it) =>
                    it.snippet ? (
                      <div key={it.chapter.id} className="truncate font-mono-code text-[10.5px]">
                        <span className="text-[var(--muted)]">[{it.chapter.number}]</span>{' '}
                        <span>{it.snippet.before}</span>
                        <del className="px-0.5 rounded bg-red-500/20 text-red-700 dark:text-red-300">
                          {it.snippet.match}
                        </del>
                        <span className="mx-0.5">→</span>
                        <ins className="no-underline px-0.5 rounded bg-emerald-500/20 text-emerald-800 dark:text-emerald-300">
                          {replacement || '(xóa)'}
                        </ins>
                        <span>{it.snippet.after}</span>
                      </div>
                    ) : null
                  )}
                  <label className="inline-flex items-center gap-1.5 pt-1 text-[11px] text-[var(--ink)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={diffAcknowledged}
                      onChange={(e) => setDiffAcknowledged(e.target.checked)}
                      className="rounded accent-[#9A3412]"
                    />
                    <span>Tôi đã xem trước thay đổi Diff (hệ thống tự lưu bản gốc để hoàn tác từng chương)</span>
                  </label>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmNovel(false);
                      setDiffAcknowledged(false);
                    }}
                    style={{ color: theme.muted }}
                    className="px-2.5 py-1.5 rounded-lg text-xs hover:opacity-80 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!canReplaceWholeNovel || !diffAcknowledged}
                    onClick={() => void handleReplaceSelectedAcrossNovel()}
                    style={{ backgroundColor: '#9A3412', color: '#FBF9F5' }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer tabular-nums"
                  >
                    {isApplying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Thực thi thay {selectedItems.length} chương ({selectedMatchesCount})
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={!canReplaceWholeNovel}
                onClick={() => {
                  setDiffAcknowledged(false);
                  setConfirmNovel(true);
                }}
                style={{ backgroundColor: theme.accent, color: theme.accentText }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer tabular-nums"
                title={
                  hydrationState !== 'ready'
                    ? 'Đang chờ tải đủ 100% chương trước khi thay toàn truyện'
                    : 'Xem trước thay đổi Diff trước khi thực thi'
                }
              >
                {hydrationState === 'loading'
                  ? 'Đang tải chương…'
                  : `Xem trước Diff (${selectedMatchesCount})`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
