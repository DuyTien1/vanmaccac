import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  Cloud,
  CloudUpload,
  Database,
  Download,
  FilePlus2,
  HardDriveDownload,
  ImagePlus,
  Languages,
  LayoutGrid,
  Library,
  List,
  ListChecks,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  SearchCheck,
  Sparkles,
  Square,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AIConfig,
  AppView,
  Chapter,
  ChapterDeleteMode,
  GlossaryEntry,
  LibraryReadingStatus,
  Novel,
  NovelMediaItem,
  NovelReadingProgress,
} from '../types/xianxia';
import { ChapterDeleteModal, formatChapterRangeLabel } from './ChapterDeleteModal';
import type { RawNovelUpdateInfo } from '../services/chapterRawSource';
import {
  buildChapterTitleTranslationPrompt,
  buildNovelTitleTranslationPrompt,
  type KeyAttemptLog,
  runAICompletion,
} from '../services/aiClient';
import { getEffectiveGlossaryForNovel } from '../utils/novelFrequency';
import {
  detectCorruptedChapterAsNovelTitle,
  hasCjkChars,
  hasNonVietnameseChapterTitle,
  isChapterTitleLike,
  needsNovelTitleTranslation,
  normalizeTranslatedChapterTitle,
  normalizeTranslatedNovelTitle,
} from '../utils/titleTranslator';
import { countQuickHanziOccurrences } from '../utils/hanziScanner';
import { detectChapterNumberGaps } from '../utils/chapterImporter';
import {
  classifyImageOrientation,
  getClampedAspectRatio,
} from '../utils/imageProcessor';
import {
  formatByteSize,
  getOfflineNovelMetaMap,
  type OfflineNovelMeta,
  removeNovelOffline,
  saveNovelOffline,
} from '../utils/offlineNovelCache';

const STORAGE_LIBRARY_LAYOUT_KEY = 'vanmaccac_library_layout_v1';
const STORAGE_LIBRARY_STATUS_KEY = 'vanmaccac_library_status_v1';
const INITIAL_VISIBLE_CHAPTERS = 30;
const CHAPTER_EXPAND_STEP = 120;

interface LibraryStatusEntry {
  status?: LibraryReadingStatus;
  favorite?: boolean;
}

const READING_STATUS_LABELS: Record<LibraryReadingStatus, string> = {
  unread: 'Chưa đọc',
  reading: 'Đang đọc',
  completed: 'Hoàn thành',
  paused: 'Tạm dừng',
};

interface CachedChapterHanzi {
  text: string;
  hasText: boolean;
  hanziCount: number;
  hasHanziOrNote: boolean;
}

const NON_WHITESPACE_RE = /\S/;
const chapterHanziCache = new WeakMap<Chapter, CachedChapterHanzi>();
const novelGapCache = new WeakMap<Chapter[], ReturnType<typeof detectChapterNumberGaps>>();

function getCachedChapterHanzi(ch: Chapter): CachedChapterHanzi {
  const text = ch.translatedText;
  const cached = chapterHanziCache.get(ch);
  if (cached && cached.text === text) {
    return cached;
  }

  const hasText = NON_WHITESPACE_RE.test(text);
  const hanziCount = hasText ? countQuickHanziOccurrences(text) : 0;
  const result: CachedChapterHanzi = {
    text,
    hasText,
    hanziCount,
    hasHanziOrNote: hanziCount > 0,
  };

  chapterHanziCache.set(ch, result);
  return result;
}

function getCachedChapterGaps(chapters: Chapter[]) {
  const cached = novelGapCache.get(chapters);
  if (cached) return cached;
  const computed = detectChapterNumberGaps(chapters);
  novelGapCache.set(chapters, computed);
  return computed;
}

function getNovelTotalCount(novel: Novel): number {
  return novel.chapters.length > 0 ? novel.chapters.length : novel.chapterCount ?? 0;
}

interface LibraryViewProps {
  isActive?: boolean;
  progressRevision?: number;
  isAdmin: boolean;
  canTranslate?: boolean;
  canConfigApi?: boolean;
  onOpenAdminLogin: () => void;
  novels: Novel[];
  catalogNovels?: Novel[];
  isLibraryLoading?: boolean;
  isChaptersLoading?: boolean;
  loadingTocNovelId?: string | null;
  onEnsureNovelToc?: (novelId: string) => Promise<Chapter[]>;
  activeNovelId: string;
  activeChapterId: string;
  glossaryCount: number;
  aiSummary: string;
  cloudStatusText: string;
  onNavigateView: (view: AppView) => void;
  onSelectChapter: (novelId: string, chapterId: string, targetView: 'reader' | 'auditor') => void;
  onOpenBatchNovel?: (novelId: string) => void;
  onOpenNewModal: (
    novelId?: string,
    opts?: { tab?: 'bulk' | 'single'; chapterNumber?: number }
  ) => void;
  onOpenRawSource?: () => void;
  rawUpdateMap?: Record<string, RawNovelUpdateInfo>;
  checkingRawUpdates?: boolean;
  pullingRawNovelId?: string | null;
  rawPullFeedback?: { kind: 'success' | 'error'; text: string } | null;
  onDismissRawPullFeedback?: () => void;
  onCheckRawUpdates?: () => void;
  onPullNewRawChapters?: (novelId: string) => void;
  onPullAndQueueRawChapters?: (novelId: string) => void;
  onOpenBackup: () => void;
  onOpenCloudSync: () => void;
  onExportNovel: (novelId: string) => void;
  onSyncNovel?: (novelId: string) => void;
  onManageMedia?: (novelId: string) => void;
  onDeleteNovel: (novelId: string) => void;
  onDeleteChapter: (novelId: string, chapterId: string, mode?: ChapterDeleteMode) => void;
  onDeleteChapters?: (novelId: string, chapterIds: string[], mode: ChapterDeleteMode) => void;
  onResplitNovel?: (novelId: string) => { added: number; total: number };
  aiConfig?: AIConfig;
  glossary?: GlossaryEntry[];
  onKeyAttempts?: (attempts: KeyAttemptLog[]) => void;
  onUpdateNovelTitle?: (novelId: string, nextTitle: string, preservedChineseTitle?: string) => void;
  onUpdateChapterTitles?: (novelId: string, updates: Array<{ id: string; title: string }>) => void;
}

type TranslationFilter = 'all' | 'translated' | 'untranslated' | 'has_hanzi';
type LibraryLayoutMode = 'list' | 'feed';

const LibraryViewInner: React.FC<LibraryViewProps> = ({
  isActive = true,
  progressRevision = 0,
  isAdmin,
  canTranslate,
  canConfigApi,
  onOpenAdminLogin,
  novels,
  catalogNovels = [],
  isLibraryLoading = false,
  isChaptersLoading = false,
  loadingTocNovelId = null,
  onEnsureNovelToc,
  activeNovelId,
  activeChapterId,
  glossaryCount,
  aiSummary,
  cloudStatusText,
  onNavigateView,
  onSelectChapter,
  onOpenBatchNovel,
  onOpenNewModal,
  onOpenRawSource,
  rawUpdateMap = {},
  checkingRawUpdates = false,
  pullingRawNovelId = null,
  rawPullFeedback = null,
  onDismissRawPullFeedback,
  onCheckRawUpdates,
  onPullNewRawChapters,
  onPullAndQueueRawChapters,
  onOpenBackup,
  onOpenCloudSync,
  onExportNovel,
  onSyncNovel,
  onManageMedia,
  onDeleteNovel,
  onDeleteChapter,
  onDeleteChapters,
  onResplitNovel,
  aiConfig,
  glossary = [],
  onKeyAttempts,
  onUpdateNovelTitle,
  onUpdateChapterTitles,
}) => {
  const hasTranslatePerm = canTranslate ?? isAdmin;
  const hasConfigApiPerm = canConfigApi ?? isAdmin;
  const [confirmNovelId, setConfirmNovelId] = useState<string | null>(null);
  const [confirmChapterKey, setConfirmChapterKey] = useState<string | null>(null);
  const [selectModeNovelId, setSelectModeNovelId] = useState<string | null>(null);
  const [selectedChapterIds, setSelectedChapterIds] = useState<Set<string>>(() => new Set());
  const [lastSelectedChapterIdx, setLastSelectedChapterIdx] = useState<number | null>(null);
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [rangeOnlyDupes, setRangeOnlyDupes] = useState(false);
  const [rangeNotice, setRangeNotice] = useState<string | null>(null);
  const [deleteModalTarget, setDeleteModalTarget] = useState<{
    novelId: string;
    novelTitle: string;
    chapters: Chapter[];
    initialMode: ChapterDeleteMode;
    clearSelectAfter: boolean;
  } | null>(null);
  const [resplitNotices, setResplitNotices] = useState<Record<string, string>>({});
  const [titleJob, setTitleJob] = useState<{
    novelId: string;
    done: number;
    total: number;
  } | null>(null);
  const [titleFeedback, setTitleFeedback] = useState<Record<string, { kind: 'ok' | 'warn' | 'err'; text: string }>>({});
  const titleCancelRef = useRef(false);
  const [editingTitleNovelId, setEditingTitleNovelId] = useState<string | null>(null);
  const [editTitleValue, setEditTitleNovelValue] = useState('');
  const [editChineseTitleValue, setEditChineseTitleValue] = useState('');

  const handleBatchTranslateTitles = async (novel: Novel) => {
    if (!isAdmin || !aiConfig || !onUpdateChapterTitles || titleJob) return;
    const needNovel = Boolean(onUpdateNovelTitle && needsNovelTitleTranslation(novel));
    const pendingChapters = novel.chapters.filter((ch) => hasNonVietnameseChapterTitle(ch.title));
    const total = (needNovel ? 1 : 0) + pendingChapters.length;
    if (total === 0) return;

    titleCancelRef.current = false;
    setTitleJob({ novelId: novel.id, done: 0, total });
    setTitleFeedback((prev) => {
      const next = { ...prev };
      delete next[novel.id];
      return next;
    });

    const novelGlossary = getEffectiveGlossaryForNovel(glossary, novel.id);
    let done = 0;
    let updatedCount = 0;
    let failedCount = 0;
    let novelTitleUpdated = false;
    let lastError = '';

    if (needNovel && onUpdateNovelTitle) {
      const validZh =
        novel.chineseTitle && hasCjkChars(novel.chineseTitle) && !isChapterTitleLike(novel.chineseTitle)
          ? novel.chineseTitle.trim()
          : '';
      const sourceZh =
        validZh || (hasCjkChars(novel.title) && !isChapterTitleLike(novel.title) ? novel.title.trim() : '');
      try {
        const { systemInstruction, prompt } = buildNovelTitleTranslationPrompt({
          chineseTitle: sourceZh,
          currentTitle: novel.title,
          novelSlug: novel.novelSlug,
          synopsis: novel.synopsis,
          glossary: novelGlossary,
        });
        const res = await runAICompletion(prompt, systemInstruction, aiConfig, onKeyAttempts);
        const translated = normalizeTranslatedNovelTitle(res.text);
        if (translated && !hasCjkChars(translated) && !isChapterTitleLike(translated)) {
          onUpdateNovelTitle(novel.id, translated, validZh);
          novelTitleUpdated = true;
          updatedCount += 1;
        } else {
          failedCount += 1;
        }
      } catch (err) {
        failedCount += 1;
        lastError = err instanceof Error ? err.message : String(err);
      }
      done += 1;
      setTitleJob({ novelId: novel.id, done, total });
    }

    const buffer: Array<{ id: string; title: string }> = [];
    const flushBuffer = () => {
      if (buffer.length === 0) return;
      const batch = buffer.splice(0, buffer.length);
      onUpdateChapterTitles(novel.id, batch);
    };

    let nextIdx = 0;
    const workerCount = Math.min(2, pendingChapters.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (!titleCancelRef.current) {
        const currentIdx = nextIdx;
        nextIdx += 1;
        if (currentIdx >= pendingChapters.length) break;
        const ch = pendingChapters[currentIdx];
        try {
          const { systemInstruction, prompt } = buildChapterTitleTranslationPrompt({
            chapterNumber: ch.number,
            rawTitle: ch.title,
            glossary: novelGlossary,
          });
          const res = await runAICompletion(prompt, systemInstruction, aiConfig, onKeyAttempts);
          const translated = normalizeTranslatedChapterTitle(res.text, ch.number);
          if (translated && !hasCjkChars(translated)) {
            buffer.push({ id: ch.id, title: translated });
            updatedCount += 1;
            if (buffer.length >= 5) {
              flushBuffer();
            }
          } else {
            failedCount += 1;
          }
        } catch (err) {
          failedCount += 1;
          lastError = err instanceof Error ? err.message : String(err);
        } finally {
          done += 1;
          setTitleJob({ novelId: novel.id, done, total });
        }
      }
    });

    await Promise.all(workers);
    flushBuffer();

    const stopped = titleCancelRef.current;
    setTitleJob(null);
    titleCancelRef.current = false;

    const parts: string[] = [];
    if (novelTitleUpdated) parts.push('đã Việt hóa tên truyện');
    const chapterOk = novelTitleUpdated ? updatedCount - 1 : updatedCount;
    if (chapterOk > 0) parts.push(`${chapterOk} tên chương`);
    let kind: 'ok' | 'warn' | 'err' = 'ok';
    let text = '';
    if (stopped) {
      kind = 'warn';
      text = `Đã dừng. Đã cập nhật ${parts.length > 0 ? parts.join(' & ') : '0 mục'}.`;
    } else if (failedCount > 0 && updatedCount === 0) {
      kind = 'err';
      text = `Chưa dịch được tiêu đề${lastError ? `: ${lastError.slice(0, 120)}` : '.'}`;
    } else if (failedCount > 0) {
      kind = 'warn';
      text = `Đã dịch ${parts.join(' & ')}, còn ${failedCount} mục lỗi hoặc sót Hán tự.`;
    } else {
      kind = 'ok';
      text = `Đã dịch xong ${parts.join(' & ')}.`;
    }
    setTitleFeedback((prev) => ({ ...prev, [novel.id]: { kind, text } }));
  };

  const exitChapterSelectMode = () => {
    setSelectModeNovelId(null);
    setSelectedChapterIds(new Set());
    setLastSelectedChapterIdx(null);
    setRangeFrom('');
    setRangeTo('');
    setRangeOnlyDupes(false);
    setRangeNotice(null);
  };

  useEffect(() => {
    if (!selectModeNovelId || deleteModalTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        exitChapterSelectMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectModeNovelId, deleteModalTarget]);

  const enterChapterSelectMode = (novelId: string) => {
    setConfirmChapterKey(null);
    setSelectModeNovelId(novelId);
    setSelectedChapterIds(new Set());
    setLastSelectedChapterIdx(null);
    setRangeFrom('');
    setRangeTo('');
    setRangeOnlyDupes(false);
    setRangeNotice(null);
  };

  const toggleChapterSelection = (novel: Novel, rowIdx: number, chapterId: string, shiftKey: boolean) => {
    setRangeNotice(null);
    setSelectedChapterIds((prev) => {
      const next = new Set(prev);
      const shouldSelect = !prev.has(chapterId);
      if (shiftKey && lastSelectedChapterIdx !== null) {
        const start = Math.min(lastSelectedChapterIdx, rowIdx);
        const end = Math.max(lastSelectedChapterIdx, rowIdx);
        for (let k = start; k <= end; k++) {
          const item = novel.chapters[k];
          if (!item) continue;
          if (shouldSelect) next.add(item.id);
          else next.delete(item.id);
        }
      } else {
        if (shouldSelect) next.add(chapterId);
        else next.delete(chapterId);
      }
      return next;
    });
    setLastSelectedChapterIdx(rowIdx);
  };

  const applyRangeSelection = (novel: Novel) => {
    const rawFrom = rangeFrom.trim();
    const rawTo = rangeTo.trim();
    if (!rawFrom && !rawTo && !rangeOnlyDupes) {
      setRangeNotice('Nhập số chương bắt đầu hoặc kết thúc.');
      return;
    }
    const nums = novel.chapters.map((c) => c.number);
    const minAll = nums.length > 0 ? Math.min(...nums) : 0;
    const maxAll = nums.length > 0 ? Math.max(...nums) : 0;
    let fromNum = rawFrom ? Number(rawFrom) : minAll;
    let toNum = rawTo ? Number(rawTo) : maxAll;
    if (!Number.isFinite(fromNum) || !Number.isFinite(toNum)) {
      setRangeNotice('Số chương không hợp lệ.');
      return;
    }
    if (fromNum > toNum) {
      const tmp = fromNum;
      fromNum = toNum;
      toNum = tmp;
    }

    const seenNumbers = new Set<number>();
    const matchedIds: string[] = [];
    for (const ch of novel.chapters) {
      const inRange = ch.number >= fromNum && ch.number <= toNum;
      const isDupe = seenNumbers.has(ch.number);
      seenNumbers.add(ch.number);
      if (!inRange) continue;
      if (rangeOnlyDupes && !isDupe) continue;
      matchedIds.push(ch.id);
    }

    setSelectedChapterIds(new Set(matchedIds));
    setLastSelectedChapterIdx(null);
    if (matchedIds.length === 0) {
      setRangeNotice(
        rangeOnlyDupes
          ? `Không có bản trùng nào trong Ch.${fromNum}–Ch.${toNum}.`
          : `Không tìm thấy chương nào trong Ch.${fromNum}–Ch.${toNum}.`
      );
    } else {
      setRangeNotice(
        `Đã chọn ${matchedIds.length} chương${rangeOnlyDupes ? ' (chỉ bản trùng)' : ''} trong Ch.${fromNum}–Ch.${toNum}.`
      );
    }
  };

  const applyQuickSelection = (
    novel: Novel,
    kind: 'all' | 'untranslated' | 'translated' | 'none'
  ) => {
    setRangeNotice(null);
    setLastSelectedChapterIdx(null);
    if (kind === 'none') {
      setSelectedChapterIds(new Set());
      return;
    }
    const ids = novel.chapters
      .filter((ch) => {
        if (kind === 'all') return true;
        const hasTrans = ch.translatedText.trim().length > 0;
        return kind === 'translated' ? hasTrans : !hasTrans;
      })
      .map((ch) => ch.id);
    setSelectedChapterIds(new Set(ids));
    setRangeNotice(`Đã chọn ${ids.length} chương.`);
  };
  const [translationFilter, setTranslationFilter] = useState<TranslationFilter>('all');
  const [realmFilter, setRealmFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [layoutMode, setLayoutMode] = useState<LibraryLayoutMode>(() => {
    try {
      return localStorage.getItem(STORAGE_LIBRARY_LAYOUT_KEY) === 'feed' ? 'feed' : 'list';
    } catch {
      return 'list';
    }
  });
  const [measuredDims, setMeasuredDims] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const [offlineMetaMap, setOfflineMetaMap] = useState<Record<string, OfflineNovelMeta>>({});
  const [offlineBusyId, setOfflineBusyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'favorite' | LibraryReadingStatus>('all');
  const [libraryStatusMap, setLibraryStatusMap] = useState<Record<string, LibraryStatusEntry>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_LIBRARY_STATUS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, LibraryStatusEntry>) : {};
    } catch {
      return {};
    }
  });

  const updateNovelStatusEntry = (novelId: string, patch: Partial<LibraryStatusEntry>) => {
    setLibraryStatusMap((prev) => {
      const next: Record<string, LibraryStatusEntry> = {
        ...prev,
        [novelId]: { ...prev[novelId], ...patch },
      };
      try {
        localStorage.setItem(STORAGE_LIBRARY_STATUS_KEY, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  };
  const [offlineFeedback, setOfflineFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [showAuditSummary, setShowAuditSummary] = useState(false);
  const [visibleChapterLimits, setVisibleChapterLimits] = useState<Record<string, number>>({});

  useEffect(() => {
    let active = true;
    void getOfflineNovelMetaMap().then((map) => {
      if (active) setOfflineMetaMap(map);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleToggleOfflineNovel = async (target: Novel) => {
    setOfflineBusyId(target.id);
    setOfflineFeedback(null);
    try {
      const existing = offlineMetaMap[target.id];
      if (existing) {
        await removeNovelOffline(target.id);
        setOfflineMetaMap((prev) => {
          const next = { ...prev };
          delete next[target.id];
          return next;
        });
        setOfflineFeedback({
          kind: 'ok',
          text: `Đã xóa bản lưu ngoại tuyến của "${target.title}".`,
        });
      } else {
        const meta = await saveNovelOffline(target);
        setOfflineMetaMap((prev) => ({ ...prev, [target.id]: meta }));
        setOfflineFeedback({
          kind: 'ok',
          text: `Đã lưu trọn bộ "${target.title}" (${meta.chapterCount} chương · ${formatByteSize(
            meta.sizeBytes
          )}) để đọc ngoại tuyến qua PWA.`,
        });
      }
    } catch (err) {
      setOfflineFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không thể cập nhật bộ nhớ ngoại tuyến.',
      });
    } finally {
      setOfflineBusyId(null);
    }
  };

  const continueReadingItems = useMemo(() => {
    if (!isActive) return [];
    let progressMap: Record<string, NovelReadingProgress> = {};
    try {
      const raw = localStorage.getItem('vanmaccac_reading_progress_v1');
      if (raw) {
        progressMap = JSON.parse(raw) as Record<string, NovelReadingProgress>;
      }
    } catch {
      progressMap = {};
    }

    const entries = novels
      .map((novel) => {
        const prog = progressMap[novel.id];
        const isCurrentActive = novel.id === activeNovelId;
        if (!prog && !isCurrentActive) return null;
        const targetChapterId =
          prog?.lastChapterId || (isCurrentActive ? activeChapterId : novel.chapters[0]?.id);
        const targetChapter =
          novel.chapters.find((c) => c.id === targetChapterId) || novel.chapters[0];
        if (!targetChapter) return null;
        const readCount = prog?.readChapterIds?.length || 0;
        const scrollPct = prog?.scrollByChapter?.[targetChapter.id] || 0;
        const total = novel.chapters.length;
        const pct =
          total > 0 ? Math.min(100, Math.round(((readCount + scrollPct / 100) / total) * 100)) : 0;
        const untranslatedCount = novel.chapters.filter(
          (c) => NON_WHITESPACE_RE.test(c.rawText) && !NON_WHITESPACE_RE.test(c.translatedText)
        ).length;
        const newRawCount = rawUpdateMap[novel.id]?.newCount ?? 0;
        return {
          novel,
          chapter: targetChapter,
          readCount,
          scrollPct: Math.round(scrollPct),
          pct,
          untranslatedCount,
          newRawCount,
          sortTime: prog?.updatedAt || (isCurrentActive ? Date.now() - 1 : 0),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.sortTime - a.sortTime)
      .slice(0, 4);

    return entries;
  }, [isActive, progressRevision, novels, activeNovelId, activeChapterId, rawUpdateMap]);

  const resolveOpenChapterId = (novel: Novel): string | undefined => {
    if (novel.chapters.length === 0) return undefined;
    try {
      const raw = localStorage.getItem('vanmaccac_reading_progress_v1');
      if (raw) {
        const progressMap = JSON.parse(raw) as Record<string, NovelReadingProgress>;
        const lastId = progressMap[novel.id]?.lastChapterId;
        if (lastId && novel.chapters.some((c) => c.id === lastId)) {
          return lastId;
        }
      }
    } catch {
      // ignore storage errors
    }
    return novel.chapters[0]?.id;
  };

  const handleOpenNovelToRead = (novel: Novel) => {
    const chapterId = resolveOpenChapterId(novel);
    if (!chapterId && (novel.chapterCount ?? 0) > 0) {
      void onEnsureNovelToc?.(novel.id);
      onSelectChapter(novel.id, '', 'reader');
      return;
    }
    if (!chapterId) return;
    onSelectChapter(novel.id, chapterId, 'reader');
  };

  const changeLayoutMode = (nextMode: LibraryLayoutMode) => {
    setLayoutMode(nextMode);
    try {
      localStorage.setItem(STORAGE_LIBRARY_LAYOUT_KEY, nextMode);
    } catch {
      // ignore
    }
  };

  const resolveNovelCoverDims = (novel: Novel): { width?: number; height?: number } => {
    if (novel.coverWidth && novel.coverHeight) {
      return { width: novel.coverWidth, height: novel.coverHeight };
    }
    const measured = novel.coverImage ? measuredDims[novel.coverImage] : undefined;
    if (measured) return measured;
    return { width: novel.coverWidth, height: novel.coverHeight };
  };

  const buildNovelGallery = (novel: Novel): NovelMediaItem[] => {
    const gallery = Array.isArray(novel.media) ? [...novel.media] : [];
    if (novel.coverImage && !gallery.some((m) => m.url === novel.coverImage)) {
      const dims = resolveNovelCoverDims(novel);
      gallery.unshift({
        id: `cover-${novel.id}`,
        url: novel.coverImage,
        ...(dims.width ? { width: dims.width } : {}),
        ...(dims.height ? { height: dims.height } : {}),
        isCover: true,
        createdAt: novel.updatedAt || Date.now(),
      });
    }
    return gallery.map((item) => {
      if (item.width && item.height) return item;
      const measured = measuredDims[item.url];
      return measured ? { ...item, width: measured.width, height: measured.height } : item;
    });
  };

  const activeNovel = novels.find((n) => n.id === activeNovelId) || novels[0];
  const activeChapter =
    activeNovel?.chapters.find((c) => c.id === activeChapterId) || activeNovel?.chapters[0];

  const lastNovelMetricsRef = useRef<{
    map: Map<
      string,
      {
        hanziCount: number;
        untranslatedCount: number;
        rawUntranslatedCount: number;
        translatedCount: number;
        leftoverChapters: number;
        missingNumbers: number[];
        chapterHanziMap: Map<string, number>;
      }
    >;
    grandTotalHanzi: number;
    grandTotalChapters: number;
    grandTotalUntranslated: number;
    grandTotalTranslated: number;
    overallProgress: number;
    unsyncedNovels: number;
  } | null>(null);

  const novelMetrics = useMemo(() => {
    if (!isActive && lastNovelMetricsRef.current) {
      return lastNovelMetricsRef.current;
    }
    const map = new Map<
      string,
      {
        hanziCount: number;
        untranslatedCount: number;
        rawUntranslatedCount: number;
        translatedCount: number;
        leftoverChapters: number;
        missingNumbers: number[];
        chapterHanziMap: Map<string, number>;
      }
    >();

    let grandTotalHanzi = 0;
    let grandTotalChapters = 0;
    let grandTotalUntranslated = 0;
    let grandTotalTranslated = 0;
    let unsyncedNovels = 0;

    for (const novel of novels) {
      if (novel.syncStatus === 'local_only' || novel.syncStatus === 'dirty') {
        unsyncedNovels += 1;
      }
      let hanziCount = 0;
      let untranslatedCount = 0;
      let rawUntranslatedCount = 0;
      let translatedCount = 0;
      let leftoverChapters = 0;
      const chapterHanziMap = new Map<string, number>();

      if (novel.chapters.length === 0 && (novel.chapterCount ?? 0) > 0) {
        const totalMeta = novel.chapterCount ?? 0;
        const transMeta = Math.min(totalMeta, novel.translatedCount ?? 0);
        const untransMeta = Math.max(0, totalMeta - transMeta);
        const rawMeta = novel.rawCount ?? totalMeta;
        grandTotalChapters += totalMeta;
        grandTotalTranslated += transMeta;
        grandTotalUntranslated += untransMeta;
        translatedCount = transMeta;
        untranslatedCount = untransMeta;
        rawUntranslatedCount = Math.min(untransMeta, rawMeta);
      } else {
        for (const ch of novel.chapters) {
          grandTotalChapters += 1;
          const scan = getCachedChapterHanzi(ch);
          const hasTransFlag = ch.hasTranslated === true || scan.hasText;
          const hasRawFlag = ch.hasRaw === true || NON_WHITESPACE_RE.test(ch.rawText);
          if (!hasTransFlag) {
            untranslatedCount += 1;
            grandTotalUntranslated += 1;
            if (hasRawFlag) rawUntranslatedCount += 1;
          } else {
            translatedCount += 1;
            grandTotalTranslated += 1;
            hanziCount += scan.hanziCount;
            grandTotalHanzi += scan.hanziCount;
            if (scan.hasHanziOrNote) leftoverChapters += 1;
            if (scan.hanziCount > 0) chapterHanziMap.set(ch.id, scan.hanziCount);
          }
        }
      }

      const gapInfo = getCachedChapterGaps(novel.chapters);

      map.set(novel.id, {
        hanziCount,
        untranslatedCount,
        rawUntranslatedCount,
        translatedCount,
        leftoverChapters,
        missingNumbers: gapInfo.missingNumbers,
        chapterHanziMap,
      });
    }

    const overallProgress =
      grandTotalChapters > 0 ? Math.round((grandTotalTranslated / grandTotalChapters) * 100) : 0;

    const result = {
      map,
      grandTotalHanzi,
      grandTotalChapters,
      grandTotalUntranslated,
      grandTotalTranslated,
      overallProgress,
      unsyncedNovels,
    };
    lastNovelMetricsRef.current = result;
    return result;
  }, [novels, isActive]);

  const novelAuditRows = useMemo(() => {
    return novels.map((n) => {
      const m = novelMetrics.map.get(n.id);
      const total = getNovelTotalCount(n);
      const translated = m?.translatedCount ?? 0;
      const progressPct = total > 0 ? Math.round((translated / total) * 100) : 0;
      return {
        novel: n,
        total,
        translated,
        untranslated: m?.rawUntranslatedCount ?? 0,
        leftoverChapters: m?.leftoverChapters ?? 0,
        missingNumbers: m?.missingNumbers ?? [],
        progressPct,
        newRawCount: rawUpdateMap[n.id]?.newCount ?? 0,
      };
    });
  }, [novels, novelMetrics, rawUpdateMap]);

  const activeNovelMetrics = activeNovel ? novelMetrics.map.get(activeNovel.id) : undefined;
  const activeNovelTotal = activeNovel ? getNovelTotalCount(activeNovel) : 0;
  const activeNovelPct =
    activeNovel && activeNovelTotal > 0 && activeNovelMetrics
      ? Math.round((activeNovelMetrics.translatedCount / activeNovelTotal) * 100)
      : 0;

  const realmCategories = useMemo(() => {
    const seen = new Map<string, string>();
    novels.forEach((n) => {
      n.realmTag
        .split(/[·,/;]+/)
        .map((part) => part.trim())
        .filter(Boolean)
        .forEach((tag) => {
          const key = tag.toLowerCase();
          if (!seen.has(key)) seen.set(key, tag);
        });
    });
    return Array.from(seen.values());
  }, [novels]);

  const filterCounts = useMemo(() => {
    let translated = 0;
    let untranslated = 0;
    let hasHanzi = 0;
    const realmCounts = new Map<string, number>();

    novels.forEach((n) => {
      const metrics = novelMetrics.map.get(n.id);
      if (metrics && metrics.translatedCount > 0) translated += 1;
      if (metrics && metrics.untranslatedCount > 0) untranslated += 1;
      if (metrics && metrics.hanziCount > 0) hasHanzi += 1;

      const novelKeys = new Set(
        n.realmTag
          .split(/[·,/;]+/)
          .map((part) => part.trim().toLowerCase())
          .filter(Boolean)
      );
      novelKeys.forEach((key) => {
        realmCounts.set(key, (realmCounts.get(key) || 0) + 1);
      });
    });

    return { translated, untranslated, hasHanzi, realmCounts };
  }, [novels, novelMetrics]);

  const hasActiveFilters =
    translationFilter !== 'all' ||
    realmFilter !== 'all' ||
    statusFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const resetAllFilters = () => {
    setTranslationFilter('all');
    setRealmFilter('all');
    setStatusFilter('all');
    setSearchQuery('');
  };

  const filteredNovels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const realmKey = realmFilter.toLowerCase();
    return novels.filter((n) => {
      const metrics = novelMetrics.map.get(n.id);
      if (translationFilter === 'translated' && (!metrics || metrics.translatedCount === 0)) {
        return false;
      }
      if (translationFilter === 'untranslated' && (!metrics || metrics.untranslatedCount === 0)) {
        return false;
      }
      if (isAdmin && translationFilter === 'has_hanzi' && (!metrics || metrics.hanziCount === 0)) {
        return false;
      }
      if (realmFilter !== 'all') {
        const tagMatches = n.realmTag
          .split(/[·,/;]+/)
          .some((part) => part.trim().toLowerCase() === realmKey);
        if (!tagMatches && !n.realmTag.toLowerCase().includes(realmKey)) {
          return false;
        }
      }

      if (statusFilter !== 'all') {
        const entry = libraryStatusMap[n.id];
        if (statusFilter === 'favorite' && !entry?.favorite) return false;
        if (statusFilter !== 'favorite') {
          const effStatus: LibraryReadingStatus = entry?.status || 'unread';
          if (effStatus !== statusFilter) return false;
        }
      }

      if (!q) return true;
      if (
        n.title.toLowerCase().includes(q) ||
        n.chineseTitle.toLowerCase().includes(q) ||
        n.author.toLowerCase().includes(q) ||
        n.realmTag.toLowerCase().includes(q)
      ) {
        return true;
      }
      return n.chapters.some((c) => c.title.toLowerCase().includes(q));
    });
  }, [
    isAdmin,
    novels,
    translationFilter,
    realmFilter,
    statusFilter,
    libraryStatusMap,
    searchQuery,
    novelMetrics,
  ]);

  const sidebarQueue = useMemo(() => {
    const priority: Array<{
      novelId: string;
      novelTitle: string;
      chapterId: string;
      chapterTitle: string;
      statusText: string;
      targetView: 'reader' | 'auditor';
      isIssue: boolean;
    }> = [];

    if (isAdmin) {
      for (const novel of novels) {
        const metrics = novelMetrics.map.get(novel.id);
        for (const ch of novel.chapters) {
          const hasTrans = ch.translatedText.trim().length > 0;
          const leftover = metrics?.chapterHanziMap.get(ch.id) ?? 0;
          if (hasTrans && leftover > 0) {
            priority.push({
              novelId: novel.id,
              novelTitle: novel.title,
              chapterId: ch.id,
              chapterTitle: ch.title,
              statusText: `${leftover} Hán tự sót`,
              targetView: 'auditor',
              isIssue: true,
            });
          } else if (!hasTrans && ch.rawText.trim().length > 0) {
            priority.push({
              novelId: novel.id,
              novelTitle: novel.title,
              chapterId: ch.id,
              chapterTitle: ch.title,
              statusText: 'Chưa dịch',
              targetView: 'reader',
              isIssue: false,
            });
          }
          if (priority.length >= 6) break;
        }
        if (priority.length >= 6) break;
      }
    }

    if (priority.length < 6) {
      for (const novel of novels) {
        for (const ch of novel.chapters) {
          if (priority.some((p) => p.chapterId === ch.id)) continue;
          const hasTrans = ch.translatedText.trim().length > 0;
          priority.push({
            novelId: novel.id,
            novelTitle: novel.title,
            chapterId: ch.id,
            chapterTitle: ch.title,
            statusText: hasTrans ? (isAdmin ? 'Thuần Việt' : 'Đã dịch') : 'Bản gốc',
            targetView: 'reader',
            isIssue: false,
          });
          if (priority.length >= 6) break;
        }
        if (priority.length >= 6) break;
      }
    }

    return priority.slice(0, 6);
  }, [isAdmin, novels, novelMetrics]);

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-6 sm:py-8 space-y-7">
      {/* Tendly Page Header (.phead) */}
      <section className="flex flex-wrap items-end justify-between gap-5">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--accent-text)]">
            <span>Văn Khố Tiên Hiệp</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums text-[var(--muted)]">
              {novels.length} tác phẩm · {novelMetrics.grandTotalChapters.toLocaleString('vi-VN')} chương
            </span>
          </div>
          <h1 className="font-display text-4xl sm:text-[2.65rem] font-semibold tracking-tight leading-[1.06] text-[var(--ink)]">
            Tàng Kinh Các
          </h1>
          <p className="text-[14.5px] text-[var(--muted)] max-w-2xl leading-relaxed">
            {isAdmin
              ? 'Quản lý thư tịch bản địa và đám mây, nhập liệu đa định dạng, dịch thuật AI hai tầng và hiệu đính thuần Việt.'
              : 'Không gian đọc truyện tiên hiệp thanh tịnh. Chọn tác phẩm bên dưới hoặc tiếp tục hành trình tu tiên ngay.'}
          </p>
        </div>

        {/* Top-Right Pill Actions */}
        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            {onOpenRawSource && (
              <button
                type="button"
                onClick={onOpenRawSource}
                title="Lấy truyện trực tiếp từ bảng chapter_raw trên Supabase"
                className="inline-flex items-center gap-1.5 h-10 px-4 text-[13px] font-semibold rounded-full bg-[var(--card)] border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Database className="w-4 h-4 text-[var(--accent-text)]" />
                <span>Kho Raw</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenCloudSync}
              title="Đăng nhập & Đồng bộ đám mây Supabase"
              className="inline-flex items-center gap-1.5 h-10 px-4 text-[13px] font-semibold rounded-full bg-[var(--card)] border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Cloud className="w-4 h-4 text-[var(--accent-text)]" />
              <span>Đám mây</span>
            </button>

            <button
              type="button"
              onClick={onOpenBackup}
              title="Sao lưu & Khôi phục toàn bộ dữ liệu (.json)"
              className="inline-flex items-center gap-1.5 h-10 px-4 text-[13px] font-semibold rounded-full bg-[var(--card)] border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors whitespace-nowrap cursor-pointer"
            >
              <HardDriveDownload className="w-4 h-4 text-[var(--accent-text)]" />
              <span>Sao lưu</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenNewModal()}
              className="inline-flex items-center gap-2 h-10 px-5 text-[13px] font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] shadow-sm transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm Truyện</span>
            </button>
          </div>
        )}
      </section>

      {/* Tendly 4-Card KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="tendly-card p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold uppercase tracking-[0.07em] text-[var(--muted)]">
              Tác Phẩm
            </span>
            <span className="w-9 h-9 rounded-full bg-[#e8e5d4] dark:bg-[#26321f] text-[#203924] dark:text-[#b9cf9a] flex items-center justify-center shrink-0">
              <Library className="w-4 h-4" />
            </span>
          </div>
          <div>
            <div className="text-3xl font-bold tracking-tight text-[var(--ink)] tabular-nums">
              {novels.length}
            </div>
            <div className="text-xs text-[var(--muted)] mt-1 tabular-nums">
              {isAdmin
                ? novelMetrics.unsyncedNovels > 0
                  ? `${novelMetrics.unsyncedNovels} bộ chờ đồng bộ DB`
                  : 'Tất cả đã đồng bộ sạch'
                : `${realmCategories.length || 1} dòng truyện chọn lọc`}
            </div>
          </div>
        </div>

        <div className="tendly-card p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold uppercase tracking-[0.07em] text-[var(--muted)]">
              Tổng Chương
            </span>
            <span className="w-9 h-9 rounded-full bg-[#f0e8db] dark:bg-[#2d281e] text-[#8f5508] dark:text-[#e6b866] flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" />
            </span>
          </div>
          <div>
            <div className="text-3xl font-bold tracking-tight text-[var(--ink)] tabular-nums">
              {novelMetrics.grandTotalChapters.toLocaleString('vi-VN')}
            </div>
            <div className="text-xs text-[var(--muted)] mt-1 tabular-nums">
              {novelMetrics.grandTotalTranslated.toLocaleString('vi-VN')} chương đã Việt hóa
            </div>
          </div>
        </div>

        <div className="tendly-card p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold uppercase tracking-[0.07em] text-[var(--muted)]">
              Tiến Độ Việt Hóa
            </span>
            <span className="w-9 h-9 rounded-full bg-[#dce8d5] dark:bg-[#1e3121] text-[#3c6a2a] dark:text-[#8fcf86] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </span>
          </div>
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-3xl font-bold tracking-tight text-[var(--ink)] tabular-nums">
                {novelMetrics.overallProgress}%
              </span>
              <span className="text-xs text-[var(--muted)] tabular-nums">
                {novelMetrics.grandTotalUntranslated.toLocaleString('vi-VN')} chờ dịch
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--track)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, novelMetrics.overallProgress))}%` }}
              />
            </div>
          </div>
        </div>

        {hasTranslatePerm ? (
          <button
            type="button"
            onClick={() => onNavigateView('auditor')}
            className="tendly-card p-5 flex flex-col justify-between gap-3 text-left hover:border-[var(--line-2)] transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="text-[11.5px] font-semibold uppercase tracking-[0.07em] text-[var(--muted)]">
                Rà Soát &amp; Từ Điển
              </span>
              <span className="w-9 h-9 rounded-full bg-[#f3e1dc] dark:bg-[#32211e] text-[#b3342a] dark:text-[#f09a8a] flex items-center justify-center shrink-0">
                <SearchCheck className="w-4 h-4" />
              </span>
            </div>
            <div>
              <div className="text-3xl font-bold tracking-tight text-[var(--ink)] tabular-nums">
                {novelMetrics.grandTotalHanzi.toLocaleString('vi-VN')}
              </div>
              <div className="text-xs text-[var(--muted)] mt-1 flex items-center justify-between gap-2 tabular-nums">
                <span>Hán tự sót · {glossaryCount} thuật ngữ</span>
                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform text-[var(--accent-text)]" />
              </div>
            </div>
          </button>
        ) : (
          <div className="tendly-card p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold uppercase tracking-[0.07em] text-[var(--muted)]">
                Thuật Ngữ Chuẩn Hóa
              </span>
              <span className="w-9 h-9 rounded-full bg-[#e4ebf2] dark:bg-[#1e2a35] text-[#2d5b84] dark:text-[#92bde6] flex items-center justify-center shrink-0">
                <BookMarked className="w-4 h-4" />
              </span>
            </div>
            <div>
              <div className="text-3xl font-bold tracking-tight text-[var(--ink)] tabular-nums">
                {glossaryCount.toLocaleString('vi-VN')}
              </div>
              <div className="text-xs text-[var(--muted)] mt-1">
                Cảnh giới, tông môn &amp; nhân danh
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Continue Reading Shelf */}
      {continueReadingItems.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2.5">
              <h2 className="font-display text-xl sm:text-2xl font-semibold text-[var(--ink)]">
                Tiếp Tục Đọc
              </h2>
              <span className="text-xs text-[var(--muted)] tabular-nums">
                {continueReadingItems.length} truyện gần đây
              </span>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {continueReadingItems.map((item) => (
              <button
                key={item.novel.id}
                type="button"
                onClick={() => onSelectChapter(item.novel.id, item.chapter.id, 'reader')}
                className="tendly-card p-3.5 flex items-center gap-3.5 text-left hover:border-[var(--accent)]/45 transition-colors cursor-pointer group min-w-0"
              >
                <div className="w-12 h-16 rounded-lg overflow-hidden bg-[var(--card-2)] border border-[var(--line)] shrink-0">
                  {item.novel.coverImage ? (
                    <img
                      src={item.novel.coverImage}
                      alt={item.novel.title}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[var(--muted)]">
                      <BookOpen className="w-4 h-4" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-start justify-between gap-1.5">
                    <h3 className="text-sm font-semibold text-[var(--ink)] truncate group-hover:text-[var(--accent-text)] transition-colors">
                      {item.novel.title}
                    </h3>
                    {item.newRawCount > 0 && (
                      <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-ink)] tabular-nums">
                        +{item.newRawCount}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--muted)] truncate">{item.chapter.title}</p>
                  <div className="space-y-1">
                    <div className="h-1 w-full rounded-full bg-[var(--track)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--accent)]"
                        style={{ width: `${Math.max(4, item.pct)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[10.5px] text-[var(--muted)] tabular-nums">
                      <span>
                        Ch.{item.chapter.number}/{item.novel.chapters.length}
                      </span>
                      <span>
                        {item.untranslatedCount > 0
                          ? `${item.untranslatedCount} chưa dịch`
                          : item.scrollPct > 0
                          ? `${item.scrollPct}% chương`
                          : 'Đọc tiếp →'}
                      </span>
                    </div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Tendly Forest Spotlight Banner + Quick Studio Spotlights */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Dominant Forest Green Spotlight (7 cols) */}
        <article className="lg:col-span-7 tendly-forest-panel p-6 sm:p-8 flex flex-col justify-between gap-6 relative overflow-hidden">
          <div className="flex flex-col sm:flex-row gap-6 items-start">
            {/* Adaptive Active Novel Cover or Mist Peaks Artwork */}
            <div className="w-full sm:w-44 aspect-[3/4] sm:aspect-[4/5] rounded-[16px] overflow-hidden bg-black/25 ring-1 ring-white/15 shrink-0">
              <img
                src={
                  activeNovel?.coverImage ||
                  '/src/assets/images/xianxia_mist_peaks_hero_1797084422081.webp'
                }
                alt={activeNovel?.title || 'Thủy mặc sơn thủy tiên hiệp'}
                decoding="async"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>

            <div className="flex-1 min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#b9cf9a] font-medium">
                <span>Tiêu Điểm Đang Đọc</span>
                {activeNovel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#e9f3eb]/80">{activeNovel.realmTag}</span>
                  </>
                )}
              </div>

              <h2 className="font-display text-3xl sm:text-[2.15rem] font-semibold tracking-tight leading-[1.12] text-[#faf5ef] text-balance">
                {activeNovel ? activeNovel.title : 'Mỗi trang kinh quyển, một nét mực thanh thuần'}
              </h2>

              {activeNovel && activeChapter && (
                <div className="text-[13.5px] font-medium text-[#e8e5d4]">
                  {activeChapter.title}
                </div>
              )}

              <p className="text-sm leading-relaxed text-[#d3e2d6]/85 line-clamp-3">
                {activeNovel?.synopsis ||
                  (isAdmin
                    ? 'Không gian đọc truyện tiên hiệp thanh tịnh. Hỗ trợ chuyển ngữ AI đa nguồn, đồng bộ Supabase và rà soát Hán tự.'
                    : 'Chọn bộ truyện và chương bạn yêu thích trong Tàng Kinh Các bên dưới để bắt đầu đọc ngay.')}
              </p>

              {activeNovel && activeNovelTotal > 0 && (
                <div className="pt-1 space-y-1.5 max-w-md">
                  <div className="flex items-center justify-between text-xs text-[#b9cf9a] tabular-nums">
                    <span>
                      Đã dịch {activeNovelMetrics?.translatedCount ?? 0}/{activeNovelTotal} chương
                    </span>
                    <span className="font-semibold text-[#faf5ef]">{activeNovelPct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#e8e5d4] transition-all duration-300"
                      style={{ width: `${activeNovelPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {activeNovel && activeChapter ? (
              <>
                <button
                  type="button"
                  onClick={() => onSelectChapter(activeNovel.id, activeChapter.id, 'reader')}
                  className="inline-flex items-center gap-2 h-11 px-6 text-sm font-semibold rounded-full bg-[#faf5ef] text-[#171310] hover:bg-white transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
                >
                  <BookOpen className="w-4 h-4" />
                  <span>Đọc tiếp chương {activeChapter.number}</span>
                </button>
                {hasTranslatePerm && (
                  <button
                    type="button"
                    onClick={() => onSelectChapter(activeNovel.id, activeChapter.id, 'auditor')}
                    className="inline-flex items-center gap-2 h-11 px-5 text-sm font-semibold rounded-full bg-white/[0.1] hover:bg-white/[0.18] ring-1 ring-white/20 text-[#faf5ef] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <SearchCheck className="w-4 h-4 text-[#e8e5d4]" />
                    <span>Rà soát Hán tự</span>
                  </button>
                )}
              </>
            ) : isAdmin ? (
              <button
                type="button"
                onClick={() => onOpenNewModal()}
                className="inline-flex items-center gap-2 h-11 px-6 text-sm font-semibold rounded-full bg-[#faf5ef] text-[#171310] hover:bg-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Nhập bộ truyện đầu tiên</span>
              </button>
            ) : null}
          </div>
        </article>

        {/* Right 2 Stacked Tendly Feature Cards (5 cols) */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          {hasTranslatePerm ? (
            <>
              <div className="tendly-card p-5 flex gap-4 items-center flex-1 group">
                <div className="w-24 h-24 rounded-[14px] overflow-hidden border border-[var(--line)] bg-[var(--card-2)] shrink-0">
                  <img
                    src="/src/assets/images/xianxia_pavilion_scrolls_1797084423509.webp"
                    alt="Bàn thư phòng cổ điển"
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-xs font-medium text-[var(--bad)] tabular-nums">
                    Hiệu Đính Thuần Việt ·{' '}
                    {novelMetrics.grandTotalHanzi > 0
                      ? `${novelMetrics.grandTotalHanzi} Hán tự sót`
                      : 'Đã sạch'}
                  </div>
                  <h3 className="font-display text-xl font-semibold text-[var(--ink)] leading-snug">
                    Rà soát Hán tự sót &amp; chữ ký
                  </h3>
                  <p className="text-xs text-[var(--muted)] line-clamp-2">
                    Khoanh vùng dải chương, lược chú thích ngoặc và sửa theo ngữ cảnh AI.
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigateView('auditor')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)] hover:underline pt-0.5 cursor-pointer"
                  >
                    <span>Vào phòng rà soát</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="tendly-card p-5 flex gap-4 items-center flex-1 group">
                <div className="w-24 h-24 rounded-[14px] overflow-hidden border border-[var(--line)] bg-[var(--card-2)] shrink-0">
                  <img
                    src="/src/assets/images/xianxia_crane_clouds_1797084423224.webp"
                    alt="Tiên hạc bay giữa mây trắng"
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-xs font-medium text-[var(--accent-text)] tabular-nums">
                    Xưởng Dịch AI · {novelMetrics.grandTotalUntranslated} chương chờ
                  </div>
                  <h3 className="font-display text-xl font-semibold text-[var(--ink)] leading-snug">
                    Dịch hàng loạt &amp; đồng bộ Từ điển
                  </h3>
                  <p className="text-xs text-[var(--muted)] line-clamp-2">
                    Giữ ngữ cảnh chương trước, nhất quán nhân danh với {glossaryCount} mục từ điển.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onNavigateView('batch')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
                    >
                      <Languages className="w-3.5 h-3.5" />
                      <span>Mở xưởng dịch</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigateView('glossary')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      <span>Xem từ điển</span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="tendly-card p-5 flex gap-4 items-center flex-1">
                <div className="w-24 h-24 rounded-[14px] overflow-hidden border border-[var(--line)] bg-[var(--card-2)] shrink-0">
                  <img
                    src="/src/assets/images/xianxia_pavilion_scrolls_1797084423509.webp"
                    alt="Không gian đọc truyện"
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-xs font-semibold text-[var(--accent-text)]">
                    Trải Nghiệm Đọc Thanh Tịnh
                  </div>
                  <h3 className="font-display text-xl font-semibold text-[var(--ink)] leading-snug">
                    Tùy biến khổ giấy, font chữ &amp; cuộn tự động
                  </h3>
                  <p className="text-xs text-[var(--muted)] line-clamp-2">
                    Hỗ trợ chế độ Zen toàn màn hình, lưu vị trí đọc tự động và chuyển chương mượt mà.
                  </p>
                </div>
              </div>

              <div className="tendly-card p-5 flex flex-col justify-between gap-3 flex-1">
                <div className="space-y-1">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                    Quyền Biên Tập
                  </div>
                  <h3 className="font-display text-xl font-semibold text-[var(--ink)]">
                    Đăng nhập Quản trị viên
                  </h3>
                  <p className="text-xs text-[var(--muted)] leading-relaxed">
                    Mở khóa Kho Raw, dịch AI hàng loạt, quản lý ảnh bìa, từ điển thuật ngữ và đồng bộ Supabase.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenAdminLogin}
                  className="inline-flex items-center justify-center gap-2 h-10 px-4 text-xs font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] transition-colors cursor-pointer self-start"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Đăng nhập Admin</span>
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Main Catalog Workspace (8 cols) + Sticky Queue Sidebar (4 cols) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        {/* Left Main Catalog Column (8 cols) */}
        <div className="lg:col-span-8 min-w-0 space-y-5">
          {/* Tendly Toolbar: Category Filters + Search + List/Feed Switcher */}
          <div className="tendly-card p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-baseline gap-2.5">
                <h2 className="font-display text-2xl sm:text-[1.7rem] font-semibold text-[var(--ink)]">
                  Thư Tịch Hiện Có
                </h2>
                <span className="text-xs font-medium text-[var(--muted)] tabular-nums">
                  {filteredNovels.length} tác phẩm
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Inline Rounded Search */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm truyện, tác giả, cảnh giới, chương..."
                    className="w-48 sm:w-64 h-9 pl-8 pr-7 text-xs font-medium rounded-full border border-[var(--line)] bg-[var(--card-2)] text-[var(--ink)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Xóa tìm kiếm"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowAuditSummary((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold rounded-full border transition-colors whitespace-nowrap cursor-pointer ${
                    showAuditSummary
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--line)] bg-[var(--card-2)] text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                  title="Xem bảng kiểm tra thiếu số chương, chương chưa dịch và tiến độ từng bộ truyện"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Kiểm tra bộ</span>
                  {novelAuditRows.some((r) => r.missingNumbers.length > 0) && (
                    <span className="w-2 h-2 rounded-full bg-[var(--bad)]" aria-hidden="true" />
                  )}
                </button>

                {/* Layout Switcher: List vs Masonry Visual Feed */}
                <div
                  className="inline-flex items-center p-1 rounded-full border border-[var(--line)] bg-[var(--card-2)]"
                  role="group"
                  aria-label="Kiểu hiển thị Tàng Kinh Các"
                >
                  <button
                    type="button"
                    onClick={() => changeLayoutMode('list')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                      layoutMode === 'list'
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-xs'
                        : 'text-[var(--muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                    <span>Danh sách</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => changeLayoutMode('feed')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                      layoutMode === 'feed'
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-xs'
                        : 'text-[var(--muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>Lưới Ảnh</span>
                  </button>
                </div>
              </div>
            </div>

            {showAuditSummary && (
              <div className="pt-3 border-t border-[var(--line)] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-semibold text-[var(--ink)]">
                    Tổng hợp tiến độ &amp; kiểm tra thiếu số chương ({novelAuditRows.length} bộ)
                  </div>
                  <div className="text-[11px] text-[var(--muted)] tabular-nums">
                    {novelAuditRows.reduce((s, r) => s + r.missingNumbers.length, 0) > 0
                      ? `Phát hiện ${novelAuditRows.reduce(
                          (s, r) => s + r.missingNumbers.length,
                          0
                        )} số chương bị thiếu`
                      : 'Tất cả các bộ đang liền mạch số chương'}
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--card-2)]/60">
                  <table className="w-full text-left text-xs border-collapse min-w-[600px]">
                    <thead>
                      <tr className="border-b border-[var(--line)] text-[11px] text-[var(--muted)] uppercase tracking-wider">
                        <th className="py-2.5 px-3 font-semibold">Tác phẩm</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Đã dịch</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Chưa dịch</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Sót Hán</th>
                        <th className="py-2.5 px-3 font-semibold">Số chương thiếu</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--line)] tabular-nums">
                      {novelAuditRows.map((row) => (
                        <tr key={row.novel.id} className="hover:bg-[var(--card)]/70">
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-[var(--ink)] truncate max-w-[200px]">
                              {row.novel.title}
                            </div>
                            <div className="flex items-center gap-2 mt-1">
                              <div className="w-20 h-1.5 rounded-full bg-[var(--line)] overflow-hidden">
                                <div
                                  className="h-full bg-[var(--accent)]"
                                  style={{ width: `${row.progressPct}%` }}
                                />
                              </div>
                              <span className="text-[10.5px] text-[var(--muted)]">
                                {row.progressPct}% · {row.total} ch.
                              </span>
                              {row.newRawCount > 0 && (
                                <span className="text-[10.5px] font-semibold text-[var(--accent-text)]">
                                  +{row.newRawCount} mới
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-medium text-[var(--ink)]">
                            {row.translated}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <span
                              className={
                                row.untranslated > 0
                                  ? 'font-semibold text-[var(--warn)]'
                                  : 'text-[var(--muted)]'
                              }
                            >
                              {row.untranslated}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <span
                              className={
                                row.leftoverChapters > 0
                                  ? 'font-semibold text-[var(--bad)]'
                                  : 'text-[var(--muted)]'
                              }
                            >
                              {row.leftoverChapters} ch.
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            {row.missingNumbers.length === 0 ? (
                              <span className="text-[11px] font-medium text-[var(--good)]">
                                Đủ mạch
                              </span>
                            ) : (
                              <span className="text-[11px] font-semibold text-[var(--bad)]">
                                Thiếu {row.missingNumbers.length}:{' '}
                                {row.missingNumbers.slice(0, 8).join(', ')}
                                {row.missingNumbers.length > 8 ? '…' : ''}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {row.novel.chapters[0] && (
                              <button
                                type="button"
                                onClick={() =>
                                  onSelectChapter(
                                    row.novel.id,
                                    row.novel.chapters[0].id,
                                    row.leftoverChapters > 0 && hasTranslatePerm ? 'auditor' : 'reader'
                                  )
                                }
                                className="px-2.5 py-1 rounded-full border border-[var(--line-2)] text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--card)] cursor-pointer"
                              >
                                {row.leftoverChapters > 0 && hasTranslatePerm ? 'Rà soát' : 'Mở truyện'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Translation Status Filter Row */}
            <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
              <span className="text-[11px] font-semibold text-[var(--muted)] mr-1 shrink-0">
                Bản dịch:
              </span>
              <button
                type="button"
                onClick={() => setTranslationFilter('all')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  translationFilter === 'all'
                    ? 'bg-[var(--ink)] text-[var(--page)]'
                    : 'bg-[var(--card-2)] text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                Tất cả ({novels.length})
              </button>
              <button
                type="button"
                onClick={() =>
                  setTranslationFilter((prev) => (prev === 'translated' ? 'all' : 'translated'))
                }
                className={`px-3 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  translationFilter === 'translated'
                    ? 'bg-[var(--good)] text-white dark:text-[#0f1712]'
                    : 'bg-[var(--card-2)] text-[var(--muted)] hover:text-[var(--good)]'
                }`}
              >
                Đã dịch ({filterCounts.translated})
              </button>
              <button
                type="button"
                onClick={() =>
                  setTranslationFilter((prev) => (prev === 'untranslated' ? 'all' : 'untranslated'))
                }
                className={`px-3 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  translationFilter === 'untranslated'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'bg-[var(--card-2)] text-[var(--muted)] hover:text-[var(--accent-text)]'
                }`}
              >
                Chưa dịch ({filterCounts.untranslated})
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() =>
                    setTranslationFilter((prev) => (prev === 'has_hanzi' ? 'all' : 'has_hanzi'))
                  }
                  className={`px-3 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                    translationFilter === 'has_hanzi'
                      ? 'bg-[var(--bad)] text-white dark:text-[#141210]'
                      : 'bg-[var(--card-2)] text-[var(--muted)] hover:text-[var(--bad)]'
                  }`}
                >
                  Sót Hán tự ({filterCounts.hasHanzi})
                </button>
              )}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11.5px] font-semibold rounded-full border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--card-2)] whitespace-nowrap shrink-0 cursor-pointer"
                  title="Đặt lại toàn bộ bộ lọc tìm kiếm"
                >
                  <X className="w-3 h-3" />
                  <span>Xóa lọc</span>
                </button>
              )}
              {isAdmin && onCheckRawUpdates && novels.some((n) => Boolean(n.novelSlug?.trim())) && (
                <button
                  type="button"
                  disabled={checkingRawUpdates}
                  onClick={onCheckRawUpdates}
                  className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card-2)] text-[var(--accent-text)] hover:bg-[var(--accent-soft)] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {checkingRawUpdates ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>Kiểm tra chương mới</span>
                </button>
              )}
            </div>

            {/* Realm Tag Filter Row */}
            {realmCategories.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <span className="text-[11px] font-semibold text-[var(--muted)] mr-1 shrink-0">
                  Cảnh giới:
                </span>
                <button
                  type="button"
                  onClick={() => setRealmFilter('all')}
                  className={`px-2.5 py-1 text-[11.5px] font-medium rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    realmFilter === 'all'
                      ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--page)]'
                      : 'border-[var(--line)] bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  Mọi cảnh giới
                </button>
                {realmCategories.map((tag) => {
                  const count = filterCounts.realmCounts.get(tag.toLowerCase()) || 0;
                  const active = realmFilter.toLowerCase() === tag.toLowerCase();
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setRealmFilter((prev) => (prev.toLowerCase() === tag.toLowerCase() ? 'all' : tag))}
                      className={`px-2.5 py-1 text-[11.5px] font-medium rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                          : 'border-[var(--line)] bg-transparent text-[var(--muted)] hover:text-[var(--ink)] hover:border-[var(--line-2)]'
                      }`}
                    >
                      {tag} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {(
                [
                  { id: 'all', label: 'Mọi trạng thái' },
                  { id: 'favorite', label: '★ Yêu thích' },
                  { id: 'reading', label: 'Đang đọc' },
                  { id: 'completed', label: 'Hoàn thành' },
                  { id: 'paused', label: 'Tạm dừng' },
                  { id: 'unread', label: 'Chưa đọc' },
                ] as Array<{ id: 'all' | 'favorite' | LibraryReadingStatus; label: string }>
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setStatusFilter(chip.id)}
                  className={`px-2.5 py-1 text-[11.5px] font-medium rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    statusFilter === chip.id
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--line)] bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {rawPullFeedback && (
              <div
                className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                  rawPullFeedback.kind === 'error'
                    ? 'border-[var(--bad)]/35 bg-[var(--bad)]/10 text-[var(--bad)]'
                    : 'border-[var(--good)]/35 bg-[var(--good)]/10 text-[var(--good)]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  {rawPullFeedback.kind === 'success' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Database className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{rawPullFeedback.text}</span>
                </span>
                {onDismissRawPullFeedback && (
                  <button
                    type="button"
                    onClick={onDismissRawPullFeedback}
                    aria-label="Đóng thông báo"
                    className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Non-blocking subtle notice when full chapters are still syncing behind ready cards */}
          {novels.length > 0 && isChaptersLoading && (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-md border border-[var(--line)] bg-[var(--card)] text-xs text-[var(--muted)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
              <span>Đang đồng bộ nội dung chương mới từ Đám mây...</span>
            </div>
          )}

          {/* Empty / Instant Catalog Preview / Loading Skeleton / Filtered Empty States */}
          {novels.length === 0 && catalogNovels.length > 0 ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 px-3.5 py-2 rounded-md border border-[var(--line)] bg-[var(--card)] text-xs text-[var(--muted)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
                <span>Đang tải danh sách chương mới nhất cho {catalogNovels.length} tác phẩm...</span>
              </div>
              <div className="space-y-4">
                {catalogNovels.map((preview) => (
                  <article
                    key={preview.id}
                    className="tendly-card p-5 flex gap-4 sm:gap-5 items-start min-w-0"
                  >
                    <div className="w-20 sm:w-24 aspect-[3/4] rounded-md overflow-hidden bg-[var(--card-2)] border border-[var(--line)] shrink-0 flex items-center justify-center">
                      {preview.coverImage ? (
                        <img
                          src={preview.coverImage}
                          alt={preview.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <BookOpen className="w-6 h-6 text-[var(--muted)] opacity-45" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="text-[11px] text-[var(--muted)] flex flex-wrap items-center gap-1.5">
                        <span>{preview.realmTag || 'Tiên Hiệp'}</span>
                        {preview.author && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{preview.author}</span>
                          </>
                        )}
                      </div>
                      <h3 className="font-display text-xl sm:text-2xl font-semibold text-[var(--ink)] leading-tight truncate">
                        {preview.title}
                      </h3>
                      {preview.synopsis && (
                        <p className="text-xs sm:text-sm text-[var(--muted)] line-clamp-2">
                          {preview.synopsis}
                        </p>
                      )}
                      <div className="pt-1 flex items-center gap-2 text-[11px] text-[var(--muted)]">
                        <span className="inline-block h-1.5 w-36 rounded-full bg-[var(--line)] overflow-hidden">
                          <span className="block h-full w-1/3 rounded-full bg-[var(--accent)]/50 animate-pulse" />
                        </span>
                        <span>Đang tải chương...</span>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          ) : novels.length === 0 && isLibraryLoading ? (
            <div className="space-y-4" aria-busy="true" aria-label="Đang tải danh sách truyện">
              <div className="flex items-center gap-2 px-3.5 py-2 rounded-md border border-[var(--line)] bg-[var(--card)] text-xs text-[var(--muted)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
                <span>Đang tải thư tịch từ Tàng Kinh Các...</span>
              </div>
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="tendly-card p-5 flex gap-5 items-start animate-pulse"
                >
                  <div className="w-20 sm:w-24 aspect-[3/4] rounded-md bg-[var(--line)] shrink-0" />
                  <div className="flex-1 space-y-3 py-1">
                    <div className="h-3 w-40 rounded bg-[var(--line)]" />
                    <div className="h-6 w-2/3 rounded bg-[var(--line)]" />
                    <div className="h-3 w-full rounded bg-[var(--line)]" />
                    <div className="h-3 w-4/5 rounded bg-[var(--line)]" />
                    <div className="h-2 w-1/2 rounded bg-[var(--line)] pt-2" />
                  </div>
                </div>
              ))}
            </div>
          ) : novels.length === 0 ? (
            <div className="tendly-card p-12 border-dashed text-center space-y-4">
              <BookOpen className="w-10 h-10 mx-auto text-[var(--muted)] opacity-60" />
              <div className="space-y-1">
                <h3 className="font-display text-2xl font-semibold text-[var(--ink)]">
                  Tàng Kinh Các hiện chưa có thư tịch
                </h3>
                <p className="text-sm text-[var(--muted)] max-w-md mx-auto">
                  {isAdmin
                    ? 'Bạn có thể tải lên file .txt, .md, .epub hoặc dán văn bản nhiều chương để hệ thống tự động nhận diện và chia chương.'
                    : 'Hiện chưa có bộ truyện nào được mở trên Tàng Kinh Các. Đăng nhập Admin để nhập truyện mới.'}
                </p>
              </div>
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => onOpenNewModal()}
                  className="inline-flex items-center gap-2 h-10 px-5 text-sm font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Nhập truyện mới ngay</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAdminLogin}
                  className="inline-flex items-center gap-2 h-10 px-5 text-sm font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                  <span>Đăng nhập Admin</span>
                </button>
              )}
            </div>
          ) : filteredNovels.length === 0 ? (
            <div className="tendly-card p-10 text-center space-y-3">
              <p className="font-display text-xl text-[var(--ink)]">
                Không tìm thấy tác phẩm phù hợp với bộ lọc hiện tại
              </p>
              <button
                type="button"
                onClick={resetAllFilters}
                className="px-4 py-2 text-xs font-semibold rounded-full border border-[var(--line-2)] hover:bg-[var(--card-2)] cursor-pointer"
              >
                Hiển thị tất cả thư tịch
              </button>
            </div>
          ) : layoutMode === 'feed' ? (
            /* Adaptive Masonry Visual Feed (Landscape, Portrait & Square Native Ratios) */
            <div className="columns-1 sm:columns-2 xl:columns-3 gap-5 space-y-5">
              {filteredNovels.map((novel) => {
                const dims = resolveNovelCoverDims(novel);
                const ratio = getClampedAspectRatio(dims.width, dims.height, 0.78);
                const orientation = classifyImageOrientation(dims.width, dims.height);
                const gallery = buildNovelGallery(novel);
                const metrics = novelMetrics.map.get(novel.id);
                const totalLeftover = metrics?.hanziCount ?? 0;
                const translatedCount = metrics?.translatedCount ?? 0;
                const totalCount = getNovelTotalCount(novel);
                const pct =
                  totalCount > 0 ? Math.round((translatedCount / totalCount) * 100) : 0;
                const firstChapter = novel.chapters[0];
                const canOpenRead = Boolean(firstChapter || totalCount > 0);

                return (
                  <article
                    key={novel.id}
                    className="break-inside-avoid tendly-card overflow-hidden flex flex-col group"
                  >
                    {novel.coverImage ? (
                      <button
                        type="button"
                        disabled={!canOpenRead}
                        onClick={() => handleOpenNovelToRead(novel)}
                        title={
                          canOpenRead
                            ? `Đọc truyện "${novel.title}"`
                            : 'Chưa có chương để đọc'
                        }
                        className={`relative block w-full bg-[var(--card-2)] overflow-hidden text-left ${
                          canOpenRead ? 'cursor-pointer' : 'cursor-default'
                        }`}
                        style={{ aspectRatio: String(ratio) }}
                      >
                        <img
                          src={novel.coverImage}
                          alt={novel.title}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onLoad={(e) => {
                            const img = e.currentTarget;
                            if (
                              novel.coverImage &&
                              (!dims.width || !dims.height) &&
                              img.naturalWidth > 0 &&
                              img.naturalHeight > 0
                            ) {
                              const srcKey = novel.coverImage;
                              setMeasuredDims((prev) =>
                                prev[srcKey]
                                  ? prev
                                  : {
                                      ...prev,
                                      [srcKey]: {
                                        width: img.naturalWidth,
                                        height: img.naturalHeight,
                                      },
                                    }
                              );
                            }
                          }}
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />

                        <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
                          <span className="px-2.5 py-0.5 text-[11px] font-medium rounded-full bg-[#141715]/75 text-[#f5fbf2] backdrop-blur-xs tabular-nums">
                            {orientation === 'landscape'
                              ? 'Khung ngang'
                              : orientation === 'square'
                              ? 'Khung vuông'
                              : 'Khung dọc'}
                          </span>
                          {gallery.length > 1 && (
                            <span className="px-2.5 py-0.5 text-[11px] font-medium rounded-full bg-[#141715]/75 text-[#f5fbf2] backdrop-blur-xs tabular-nums">
                              {gallery.length} ảnh
                            </span>
                          )}
                        </div>
                      </button>
                    ) : (
                      <div
                        role={firstChapter ? 'button' : undefined}
                        tabIndex={firstChapter ? 0 : undefined}
                        onClick={() => {
                          if (firstChapter) handleOpenNovelToRead(novel);
                        }}
                        onKeyDown={(e) => {
                          if (firstChapter && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            handleOpenNovelToRead(novel);
                          }
                        }}
                        title={
                          firstChapter
                            ? `Đọc truyện "${novel.title}"`
                            : 'Chưa có chương để đọc'
                        }
                        className={`aspect-[4/5] w-full bg-[var(--card-2)] border-b border-[var(--line)] p-6 flex flex-col items-center justify-center text-center gap-3 transition-colors ${
                          firstChapter ? 'cursor-pointer hover:bg-[var(--card-3)]' : ''
                        }`}
                      >
                        <span className="text-[11px] font-semibold uppercase tracking-widest text-[var(--muted)]">
                          {novel.realmTag}
                        </span>
                        <h3 className="font-display text-2xl font-semibold text-[var(--ink)] leading-snug text-balance">
                          {(() => {
                            const check = detectCorruptedChapterAsNovelTitle(novel);
                            return check.repairedChineseTitle || check.repairedTitle;
                          })()}
                        </h3>
                        {isAdmin && onManageMedia && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onManageMedia(novel.id);
                            }}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card)] text-[var(--accent-text)] hover:bg-[var(--card-3)] cursor-pointer whitespace-nowrap"
                          >
                            <ImagePlus className="w-3.5 h-3.5" />
                            <span>Tải ảnh bìa</span>
                          </button>
                        )}
                      </div>
                    )}

                    <div className="p-4 space-y-3">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
                          <span className="truncate">{novel.author}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{totalCount} chương</span>
                          {isAdmin && totalLeftover > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--bad)] font-medium tabular-nums">
                                {totalLeftover} sót
                              </span>
                            </>
                          )}
                        </div>

                        <h3 className="font-display text-xl font-semibold text-[var(--ink)] leading-snug">
                          {canOpenRead ? (
                            <button
                              type="button"
                              onClick={() => handleOpenNovelToRead(novel)}
                              title={`Đọc truyện "${novel.title}"`}
                              className="text-left hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                            >
                              {novel.title}
                            </button>
                          ) : (
                            novel.title
                          )}
                        </h3>
                        {novel.synopsis && (
                          <p className="text-xs leading-relaxed text-[var(--muted)] line-clamp-2">
                            {novel.synopsis}
                          </p>
                        )}
                      </div>

                      {/* Subtle Progress Line */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted)] tabular-nums">
                          <span>
                            Tiến độ dịch {pct}%
                            {metrics && metrics.untranslatedCount > 0
                              ? ` · ${metrics.untranslatedCount} chưa dịch`
                              : ''}
                          </span>
                          {(rawUpdateMap[novel.id]?.newCount ?? 0) > 0 && (
                            <span className="font-semibold text-[var(--accent-text)]">
                              +{rawUpdateMap[novel.id].newCount} mới
                            </span>
                          )}
                        </div>
                        <div className="h-1.5 rounded-full bg-[var(--track)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--accent)]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          {firstChapter ? (
                            <button
                              type="button"
                              onClick={() => handleOpenNovelToRead(novel)}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-text)] hover:underline cursor-pointer whitespace-nowrap"
                            >
                              <BookOpen className="w-3.5 h-3.5" />
                              <span>Đọc ngay</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-[var(--muted)]">Chưa có chương</span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              updateNovelStatusEntry(novel.id, {
                                favorite: !libraryStatusMap[novel.id]?.favorite,
                              })
                            }
                            aria-label="Đánh dấu yêu thích"
                            title={
                              libraryStatusMap[novel.id]?.favorite
                                ? 'Bỏ yêu thích'
                                : 'Thêm vào yêu thích'
                            }
                            className={`p-1 rounded hover:bg-[var(--card-2)] cursor-pointer ${
                              libraryStatusMap[novel.id]?.favorite
                                ? 'text-amber-500'
                                : 'text-[var(--muted)]'
                            }`}
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                libraryStatusMap[novel.id]?.favorite ? 'fill-current' : ''
                              }`}
                            />
                          </button>
                          <select
                            aria-label={`Trạng thái đọc ${novel.title}`}
                            value={libraryStatusMap[novel.id]?.status || 'unread'}
                            onChange={(e) =>
                              updateNovelStatusEntry(novel.id, {
                                status: e.target.value as LibraryReadingStatus,
                              })
                            }
                            className="px-1.5 py-0.5 text-[11px] rounded border border-[var(--line)] bg-[var(--card-2)] text-[var(--muted)] focus:outline-none cursor-pointer"
                          >
                            {(Object.keys(READING_STATUS_LABELS) as LibraryReadingStatus[]).map(
                              (st) => (
                                <option key={st} value={st}>
                                  {READING_STATUS_LABELS[st]}
                                </option>
                              )
                            )}
                          </select>
                        </div>

                        {(isAdmin || hasTranslatePerm) && (
                          <div className="flex flex-wrap items-center gap-1">
                            {hasTranslatePerm && onOpenBatchNovel && (
                              <button
                                type="button"
                                onClick={() => onOpenBatchNovel(novel.id)}
                                title={`Mở Dịch Hàng Loạt với "${novel.title}"`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] cursor-pointer whitespace-nowrap transition-colors"
                              >
                                <Languages className="w-3 h-3" />
                                <span>Dịch</span>
                              </button>
                            )}
                            {hasTranslatePerm && firstChapter && (
                              <button
                                type="button"
                                onClick={() => onSelectChapter(novel.id, firstChapter.id, 'auditor')}
                                title={`Rà soát Hán tự cho "${novel.title}"`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-full border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--accent-text)] hover:bg-[var(--card-2)] cursor-pointer whitespace-nowrap transition-colors"
                              >
                                <SearchCheck className="w-3 h-3" />
                                <span>Rà soát</span>
                              </button>
                            )}
                            {onPullNewRawChapters &&
                              (rawUpdateMap[novel.id]?.newCount ?? 0) > 0 && (
                                <>
                                  <button
                                    type="button"
                                    disabled={pullingRawNovelId === novel.id}
                                    onClick={() => onPullNewRawChapters(novel.id)}
                                    title="Kéo chương mới từ bảng chapter_raw dùng chung"
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                                  >
                                    {pullingRawNovelId === novel.id ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Download className="w-3 h-3" />
                                    )}
                                    <span>+{rawUpdateMap[novel.id].newCount} mới</span>
                                  </button>
                                  {onPullAndQueueRawChapters && (
                                    <button
                                      type="button"
                                      disabled={pullingRawNovelId === novel.id}
                                      onClick={() => onPullAndQueueRawChapters(novel.id)}
                                      title="Kéo chương mới và tự xếp vào hàng đợi Dịch Hàng Loạt ngay"
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)] hover:opacity-90 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                                    >
                                      <Sparkles className="w-3 h-3" />
                                      <span>Kéo &amp; dịch</span>
                                    </button>
                                  )}
                                </>
                              )}
                            {onManageMedia && (
                              <button
                                type="button"
                                onClick={() => onManageMedia(novel.id)}
                                title="Quản lý ảnh bìa & album minh họa"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-full border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--accent-text)] hover:bg-[var(--card-2)] cursor-pointer whitespace-nowrap"
                              >
                                <ImagePlus className="w-3 h-3" />
                                <span>Ảnh</span>
                              </button>
                            )}
                            {onSyncNovel && (
                              <button
                                type="button"
                                onClick={() => onSyncNovel(novel.id)}
                                title="Đồng bộ truyện lên Supabase"
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-full border cursor-pointer whitespace-nowrap ${
                                  novel.syncStatus === 'local_only' ||
                                  novel.syncStatus === 'dirty'
                                    ? 'border-[var(--accent)] text-[var(--accent-text)] bg-[var(--accent-soft)]'
                                    : 'border-[var(--line-2)] text-[var(--muted)]'
                                }`}
                              >
                                <CloudUpload className="w-3 h-3" />
                                <span>Đồng bộ</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenNewModal(novel.id)}
                              title="Thêm chương"
                              aria-label={`Thêm chương cho ${novel.title}`}
                              className="p-1.5 rounded-full border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--accent-text)] hover:bg-[var(--card-2)] cursor-pointer"
                            >
                              <FilePlus2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            /* Tendly Tactile Book Cards (List View) */
            <div className="space-y-5">
              {filteredNovels.map((novel) => {
                const metrics = novelMetrics.map.get(novel.id);
                const totalLeftover = metrics?.hanziCount ?? 0;
                const translatedCount = metrics?.translatedCount ?? 0;
                const totalCount = getNovelTotalCount(novel);
                const canOpenListRead = totalCount > 0;
                const pct =
                  totalCount > 0 ? Math.round((translatedCount / totalCount) * 100) : 0;
                const gapInfo = { missingNumbers: metrics?.missingNumbers ?? [] };
                const isConfirmingNovel = confirmNovelId === novel.id;
                const resplitMsg = resplitNotices[novel.id];
                const dims = resolveNovelCoverDims(novel);
                const orientation = classifyImageOrientation(dims.width, dims.height);
                const adaptiveRatio = getClampedAspectRatio(
                  dims.width,
                  dims.height,
                  orientation === 'landscape' ? 1.55 : 0.75
                );
                const galleryCount = buildNovelGallery(novel).length;

                return (
                  <article key={novel.id} className="tendly-card p-5 sm:p-6 space-y-5 min-w-0">
                    <div className="flex flex-col sm:flex-row gap-5">
                      {/* Smart Adaptive Cover Container */}
                      <div
                        className={`relative shrink-0 rounded-[14px] overflow-hidden border border-[var(--line)] bg-[var(--card-2)] flex items-center justify-center self-start group ${
                          novel.coverImage && orientation === 'landscape'
                            ? 'w-full sm:w-64'
                            : 'w-32 sm:w-36'
                        }`}
                        style={{
                          aspectRatio: novel.coverImage ? String(adaptiveRatio) : '0.75',
                        }}
                      >
                        {novel.coverImage ? (
                          <button
                            type="button"
                            disabled={!canOpenListRead}
                            onClick={() => handleOpenNovelToRead(novel)}
                            className={`w-full h-full block relative ${
                              canOpenListRead ? 'cursor-pointer' : 'cursor-default'
                            }`}
                            title={
                              canOpenListRead
                                ? `Đọc truyện "${novel.title}"`
                                : 'Chưa có chương để đọc'
                            }
                          >
                            <img
                              src={novel.coverImage}
                              alt={novel.title}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              onLoad={(e) => {
                                const img = e.currentTarget;
                                if (
                                  novel.coverImage &&
                                  (!dims.width || !dims.height) &&
                                  img.naturalWidth > 0 &&
                                  img.naturalHeight > 0
                                ) {
                                  const srcKey = novel.coverImage;
                                  setMeasuredDims((prev) =>
                                    prev[srcKey]
                                      ? prev
                                      : {
                                          ...prev,
                                          [srcKey]: {
                                            width: img.naturalWidth,
                                            height: img.naturalHeight,
                                          },
                                        }
                                  );
                                }
                              }}
                              className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                            {galleryCount > 1 && (
                              <span className="absolute bottom-2 right-2 px-2 py-0.5 text-[10.5px] font-semibold rounded-full bg-[#141715]/80 text-[#f5fbf2] tabular-nums">
                                {galleryCount} ảnh
                              </span>
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!canOpenListRead}
                            onClick={() => handleOpenNovelToRead(novel)}
                            title={
                              canOpenListRead
                                ? `Đọc truyện "${novel.title}"`
                                : 'Chưa có chương để đọc'
                            }
                            className={`w-full h-full p-4 text-center space-y-2 flex flex-col items-center justify-center transition-colors ${
                              canOpenListRead
                                ? 'cursor-pointer hover:bg-[var(--card-3)]'
                                : 'cursor-default'
                            }`}
                          >
                            <span className="text-[10.5px] uppercase tracking-widest text-[var(--muted)] block">
                              Kinh Quyển
                            </span>
                            <span className="font-display text-lg font-semibold text-[var(--ink)] block leading-snug">
                              {(() => {
                                const check = detectCorruptedChapterAsNovelTitle(novel);
                                return check.repairedChineseTitle || check.repairedTitle;
                              })()}
                            </span>
                          </button>
                        )}
                      </div>

                      {/* Novel Details & Progress */}
                      <div className="flex-1 min-w-0 space-y-3.5">
                        {/* Unboxed Metadata Line (Zero Pill Capsules) */}
                        <div className="flex items-center gap-2 text-xs text-[var(--muted)] flex-wrap">
                          <span className="font-medium text-[var(--ink-2)]">{novel.author}</span>
                          <span aria-hidden="true">·</span>
                          <span>{novel.realmTag}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{totalCount} chương</span>
                          {isAdmin && gapInfo.missingNumbers.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                title={`Bấm vào số chương để thêm bù ngay (${gapInfo.missingNumbers.join(', ')})`}
                                className="inline-flex flex-wrap items-center gap-1 text-[var(--bad)] font-semibold tabular-nums"
                              >
                                <span>Thiếu {gapInfo.missingNumbers.length} số:</span>
                                {gapInfo.missingNumbers.slice(0, 4).map((num) => (
                                  <button
                                    key={num}
                                    type="button"
                                    onClick={() =>
                                      onOpenNewModal(novel.id, {
                                        tab: 'single',
                                        chapterNumber: num,
                                      })
                                    }
                                    className="px-1.5 py-0.5 rounded border border-[var(--bad)]/35 bg-[var(--bad)]/8 hover:bg-[var(--bad)]/18 text-[11px] leading-none cursor-pointer"
                                    title={`Thêm bù Chương ${num}`}
                                  >
                                    +{num}
                                  </button>
                                ))}
                                {gapInfo.missingNumbers.length > 4 && <span>…</span>}
                              </span>
                            </>
                          )}
                          {isAdmin && totalLeftover > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--bad)] font-semibold tabular-nums">
                                {totalLeftover} Hán tự sót
                              </span>
                            </>
                          )}
                          {isAdmin && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className={`font-semibold ${
                                  novel.syncStatus === 'local_only'
                                    ? 'text-[var(--bad)]'
                                    : novel.syncStatus === 'dirty'
                                    ? 'text-[var(--warn)]'
                                    : 'text-[var(--good)]'
                                }`}
                              >
                                {novel.syncStatus === 'local_only'
                                  ? 'Chỉ ở máy'
                                  : novel.syncStatus === 'dirty'
                                  ? 'Chưa đồng bộ thay đổi'
                                  : 'Đã đồng bộ'}
                              </span>
                            </>
                          )}
                        </div>

                        {/* Title + Admin Actions */}
                        <div className="space-y-2.5 min-w-0">
                          {(() => {
                            const titleCheck = detectCorruptedChapterAsNovelTitle(novel);
                            const safeTitle = titleCheck.repairedTitle;
                            const safeZh = titleCheck.repairedChineseTitle;
                            const isEditingThisTitle = isAdmin && editingTitleNovelId === novel.id;

                            if (isEditingThisTitle && onUpdateNovelTitle) {
                              return (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const nextT = editTitleValue.trim();
                                    if (!nextT) return;
                                    const nextZh = isChapterTitleLike(editChineseTitleValue)
                                      ? ''
                                      : editChineseTitleValue.trim();
                                    onUpdateNovelTitle(novel.id, nextT, nextZh);
                                    setEditingTitleNovelId(null);
                                  }}
                                  className="flex flex-wrap items-center gap-2"
                                >
                                  <input
                                    type="text"
                                    value={editTitleValue}
                                    onChange={(e) => setEditTitleNovelValue(e.target.value)}
                                    placeholder="Tên truyện tiếng Việt..."
                                    autoFocus
                                    className="flex-1 min-w-[180px] h-9 px-3 rounded-lg border border-[var(--line-2)] bg-[var(--card-2)] text-sm font-semibold text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                                  />
                                  <input
                                    type="text"
                                    value={editChineseTitleValue}
                                    onChange={(e) => setEditChineseTitleValue(e.target.value)}
                                    placeholder="Tên gốc Hán tự (tùy chọn)"
                                    className="w-44 h-9 px-3 rounded-lg border border-[var(--line-2)] bg-[var(--card-2)] text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                                  />
                                  <button
                                    type="submit"
                                    className="h-9 px-3 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:bg-[var(--accent-hi)] cursor-pointer"
                                  >
                                    Lưu
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingTitleNovelId(null)}
                                    className="h-9 px-2.5 rounded-lg border border-[var(--line-2)] text-xs text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                </form>
                              );
                            }

                            return (
                              <div className="flex items-start gap-2 min-w-0">
                                <h3 className="font-display text-2xl sm:text-[1.75rem] font-semibold text-[var(--ink)] leading-snug text-balance min-w-0 break-words">
                                  {canOpenListRead ? (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenNovelToRead(novel)}
                                      title={`Đọc truyện "${safeTitle}"`}
                                      className="text-left hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                                    >
                                      {safeTitle}
                                      {safeZh ? (
                                        <span className="ml-2 text-base font-normal text-[var(--muted)]">
                                          {safeZh}
                                        </span>
                                      ) : null}
                                    </button>
                                  ) : (
                                    <>
                                      {safeTitle}
                                      {safeZh ? (
                                        <span className="ml-2 text-base font-normal text-[var(--muted)]">
                                          {safeZh}
                                        </span>
                                      ) : null}
                                    </>
                                  )}
                                </h3>
                                {isAdmin && onUpdateNovelTitle && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingTitleNovelId(novel.id);
                                      setEditTitleNovelValue(safeTitle);
                                      setEditChineseTitleValue(safeZh);
                                    }}
                                    title="Sửa tên truyện"
                                    aria-label="Sửa tên truyện"
                                    className="mt-1.5 shrink-0 p-1 rounded-md text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer transition-colors"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            );
                          })()}

                          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full w-full">
                            {canOpenListRead && (
                              <button
                                type="button"
                                onClick={() => handleOpenNovelToRead(novel)}
                                title={`Mở đọc truyện "${novel.title}" tại chương gần nhất`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] whitespace-nowrap cursor-pointer transition-colors"
                              >
                                <BookOpen className="w-3.5 h-3.5" />
                                <span>Đọc ngay</span>
                              </button>
                            )}
                            {hasTranslatePerm && onOpenBatchNovel && (
                              <button
                                type="button"
                                onClick={() => onOpenBatchNovel(novel.id)}
                                title={`Mở Dịch Hàng Loạt với "${novel.title}"`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] whitespace-nowrap cursor-pointer transition-colors"
                              >
                                <Languages className="w-3.5 h-3.5" />
                                <span>Dịch hàng loạt</span>
                              </button>
                            )}
                            {hasTranslatePerm && novel.chapters[0] && (
                              <button
                                type="button"
                                onClick={() =>
                                  onSelectChapter(novel.id, novel.chapters[0].id, 'auditor')
                                }
                                title={`Mở Rà soát Hán tự cho "${novel.title}"`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--accent-text)] hover:bg-[var(--card-2)] whitespace-nowrap cursor-pointer transition-colors"
                              >
                                <SearchCheck className="w-3.5 h-3.5" />
                                <span>Rà soát</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                updateNovelStatusEntry(novel.id, {
                                  favorite: !libraryStatusMap[novel.id]?.favorite,
                                })
                              }
                              aria-label="Đánh dấu yêu thích"
                              title={
                                libraryStatusMap[novel.id]?.favorite
                                  ? 'Bỏ yêu thích'
                                  : 'Thêm vào yêu thích'
                              }
                              className={`p-1.5 rounded-full border border-[var(--line)] hover:bg-[var(--card-2)] cursor-pointer ${
                                libraryStatusMap[novel.id]?.favorite
                                  ? 'text-amber-500 border-amber-500/40'
                                  : 'text-[var(--muted)]'
                              }`}
                            >
                              <Star
                                className={`w-3.5 h-3.5 ${
                                  libraryStatusMap[novel.id]?.favorite ? 'fill-current' : ''
                                }`}
                              />
                            </button>
                            <select
                              aria-label={`Trạng thái đọc ${novel.title}`}
                              value={libraryStatusMap[novel.id]?.status || 'unread'}
                              onChange={(e) =>
                                updateNovelStatusEntry(novel.id, {
                                  status: e.target.value as LibraryReadingStatus,
                                })
                              }
                              className="px-2 py-1 text-[11px] rounded-full border border-[var(--line)] bg-[var(--card-2)] text-[var(--ink)] focus:outline-none cursor-pointer"
                            >
                              {(Object.keys(READING_STATUS_LABELS) as LibraryReadingStatus[]).map(
                                (st) => (
                                  <option key={st} value={st}>
                                    {READING_STATUS_LABELS[st]}
                                  </option>
                                )
                              )}
                            </select>
                            <button
                              type="button"
                              disabled={offlineBusyId === novel.id}
                              onClick={() => void handleToggleOfflineNovel(novel)}
                              title={
                                offlineMetaMap[novel.id]
                                  ? `Đã lưu ngoại tuyến (${formatByteSize(
                                      offlineMetaMap[novel.id].sizeBytes
                                    )}) — bấm để gỡ bản lưu`
                                  : 'Lưu trọn bộ truyện vào thiết bị để đọc ngoại tuyến khi mất mạng'
                              }
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border whitespace-nowrap cursor-pointer transition-colors disabled:opacity-60 ${
                                offlineMetaMap[novel.id]
                                  ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                  : 'border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--accent-text)] hover:bg-[var(--card-2)]'
                              }`}
                            >
                              {offlineBusyId === novel.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : offlineMetaMap[novel.id] ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : (
                                <HardDriveDownload className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {offlineMetaMap[novel.id]
                                  ? `Ngoại tuyến (${formatByteSize(
                                      offlineMetaMap[novel.id].sizeBytes
                                    )})`
                                  : 'Lưu ngoại tuyến'}
                              </span>
                            </button>

                            {isAdmin && (
                              <>
                              {onPullNewRawChapters &&
                                (rawUpdateMap[novel.id]?.newCount ?? 0) > 0 && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={pullingRawNovelId === novel.id}
                                      onClick={() => onPullNewRawChapters(novel.id)}
                                      title={`Phát hiện chương mới trên chapter_raw (tối đa ch.${rawUpdateMap[novel.id].rawMaxIndex})`}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-60 whitespace-nowrap cursor-pointer transition-colors"
                                    >
                                      {pullingRawNovelId === novel.id ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Download className="w-3.5 h-3.5" />
                                      )}
                                      <span>Kéo +{rawUpdateMap[novel.id].newCount} chương mới</span>
                                    </button>
                                    {onPullAndQueueRawChapters && (
                                      <button
                                        type="button"
                                        disabled={pullingRawNovelId === novel.id}
                                        onClick={() => onPullAndQueueRawChapters(novel.id)}
                                        title="Kéo chương mới từ chapter_raw và mở thẳng Dịch Hàng Loạt đã xếp sẵn hàng đợi"
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)] hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer transition-colors"
                                      >
                                        <Sparkles className="w-3.5 h-3.5" />
                                        <span>Kéo &amp; dịch ngay</span>
                                      </button>
                                    )}
                                  </>
                                )}
                              {onSyncNovel && (
                                <button
                                  type="button"
                                  onClick={() => onSyncNovel(novel.id)}
                                  title="Đồng bộ toàn bộ truyện và chương lên Supabase (có hỏi xác nhận ghi đè)"
                                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border whitespace-nowrap cursor-pointer transition-colors ${
                                    novel.syncStatus === 'local_only' ||
                                    novel.syncStatus === 'dirty'
                                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)]'
                                      : 'border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--accent-text)] hover:bg-[var(--card-2)]'
                                  }`}
                                >
                                  <CloudUpload className="w-3.5 h-3.5" />
                                  <span>Đồng bộ</span>
                                </button>
                              )}

                              {onManageMedia && (
                                <button
                                  type="button"
                                  onClick={() => onManageMedia(novel.id)}
                                  title="Tải hoặc đổi ảnh bìa và album minh họa"
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--accent-text)] hover:bg-[var(--card-2)] whitespace-nowrap cursor-pointer"
                                >
                                  <ImagePlus className="w-3.5 h-3.5" />
                                  <span>Ảnh bìa</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => onOpenNewModal(novel.id)}
                                title="Nhập thêm chương vào truyện này"
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--accent-text)] hover:bg-[var(--card-2)] whitespace-nowrap cursor-pointer"
                              >
                                <FilePlus2 className="w-3.5 h-3.5" />
                                <span>Thêm chương</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => onExportNovel(novel.id)}
                                title="Xuất EPUB, Markdown hoặc TXT"
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--accent-text)] hover:bg-[var(--card-2)] whitespace-nowrap cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Xuất</span>
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmNovelId(isConfirmingNovel ? null : novel.id)
                                }
                                title="Xóa đầu truyện này khỏi Tàng Kinh Các"
                                aria-label={`Xóa truyện ${novel.title}`}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-full border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--bad)] hover:border-[var(--bad)]/40 hover:bg-[var(--bad)]/5 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                              </>
                            )}
                          </div>
                        </div>

                        <p className="text-sm leading-relaxed text-[var(--muted)] line-clamp-2">
                          {novel.synopsis}
                        </p>

                        {/* Clean Translation Progress Bar */}
                        <div className="space-y-1.5 pt-0.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)] tabular-nums">
                            <span>
                              Việt hóa: {translatedCount}/{totalCount} chương
                              {metrics && metrics.untranslatedCount > 0
                                ? ` · ${metrics.untranslatedCount} chưa dịch`
                                : ''}
                            </span>
                            <span className="flex items-center gap-2">
                              {(rawUpdateMap[novel.id]?.newCount ?? 0) > 0 && (
                                <span className="font-semibold text-[var(--accent-text)]">
                                  +{rawUpdateMap[novel.id].newCount} chương mới trên kho
                                </span>
                              )}
                              <span className="font-semibold text-[var(--ink-2)]">{pct}%</span>
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[var(--track)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>

                        {isAdmin && isConfirmingNovel && (
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-[12px] border border-[var(--bad)]/35 bg-[var(--bad)]/8 text-xs">
                            <span className="text-[var(--bad)] font-semibold">
                              Xóa truyện &ldquo;{novel.title}&rdquo; ({novel.chapters.length} chương)?
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteNovel(novel.id);
                                  setConfirmNovelId(null);
                                }}
                                className="px-3 py-1 rounded-full bg-[var(--bad)] text-white font-semibold cursor-pointer"
                              >
                                Xác nhận xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmNovelId(null)}
                                className="px-3 py-1 rounded-full border border-[var(--line-2)] text-[var(--muted)] cursor-pointer"
                              >
                                Hủy
                              </button>
                            </div>
                          </div>
                        )}

                        {isAdmin && gapInfo.missingNumbers.length > 0 && onResplitNovel && (
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-[12px] border border-[var(--warn)]/30 bg-[var(--warn)]/8 text-xs">
                            <span className="inline-flex flex-wrap items-center gap-1.5 text-[var(--warn)] font-medium">
                              <span>Dãy số nhảy cóc — bấm để bù:</span>
                              {gapInfo.missingNumbers.slice(0, 6).map((num) => (
                                <button
                                  key={num}
                                  type="button"
                                  onClick={() =>
                                    onOpenNewModal(novel.id, {
                                      tab: 'single',
                                      chapterNumber: num,
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded border border-[var(--warn)]/45 bg-[var(--card)] hover:bg-[var(--warn)]/15 text-[var(--warn)] font-semibold tabular-nums leading-none cursor-pointer"
                                  title={`Mở khung thêm Chương ${num}`}
                                >
                                  Ch.{num}
                                </button>
                              ))}
                              {gapInfo.missingNumbers.length > 6 && <span>…</span>}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const res = onResplitNovel(novel.id);
                                setResplitNotices((prev) => ({
                                  ...prev,
                                  [novel.id]:
                                    res.added > 0
                                      ? `Đã tách thêm ${res.added} chương bị gộp (tổng ${res.total} chương).`
                                      : 'Không tìm thấy tiêu đề chương ẩn nào bên trong nội dung hiện tại.',
                                }));
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[var(--accent)]/40 bg-[var(--card)] text-[var(--accent-text)] font-semibold hover:bg-[var(--accent-soft)] cursor-pointer whitespace-nowrap"
                            >
                              <Scissors className="w-3 h-3" />
                              <span>Tách lại chương sót</span>
                            </button>
                          </div>
                        )}

                        {isAdmin && resplitMsg && (
                          <div className="px-3.5 py-2 rounded-[12px] border border-[var(--good)]/30 bg-[var(--good)]/8 text-xs text-[var(--good)] font-medium">
                            {resplitMsg}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Chapters Drawer / Scrollable Well */}
                    <div className="rounded-[14px] bg-[var(--card-2)]/75 border border-[var(--line)] overflow-hidden">
                      {novel.chapters.length === 0 ? (
                        totalCount > 0 ? (
                          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                            <span className="tabular-nums">
                              {totalCount} chương sẵn sàng (mục lục tải theo yêu cầu để mở trang tức thì).
                            </span>
                            <button
                              type="button"
                              disabled={loadingTocNovelId === novel.id}
                              onClick={() => void onEnsureNovelToc?.(novel.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[var(--line-2)] bg-[var(--card)] font-semibold text-[var(--accent-text)] hover:bg-[var(--card-3)] cursor-pointer disabled:opacity-60"
                            >
                              {loadingTocNovelId === novel.id ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  <span>Đang tải mục lục...</span>
                                </>
                              ) : (
                                <span>Mở mục lục ({totalCount} chương)</span>
                              )}
                            </button>
                          </div>
                        ) : (
                          <div className="px-4 py-3 flex items-center justify-between text-xs text-[var(--muted)]">
                            <span>Chưa có chương nào trong bộ truyện này.</span>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => onOpenNewModal(novel.id)}
                                className="font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
                              >
                                Nhập chương ngay
                              </button>
                            )}
                          </div>
                        )
                      ) : (
                        (() => {
                          const isSelectingThisNovel = isAdmin && selectModeNovelId === novel.id;
                          const seenNumForBadge = new Set<number>();
                          let duplicateChapterCount = 0;
                          for (const c of novel.chapters) {
                            if (seenNumForBadge.has(c.number)) duplicateChapterCount++;
                            else seenNumForBadge.add(c.number);
                          }
                          const selectedChaptersList = isSelectingThisNovel
                            ? novel.chapters.filter((c) => selectedChapterIds.has(c.id))
                            : [];
                          const visibleSlice = novel.chapters.slice(
                            0,
                            visibleChapterLimits[novel.id] ?? INITIAL_VISIBLE_CHAPTERS
                          );
                          const needNovelTitle = Boolean(
                            onUpdateNovelTitle && needsNovelTitleTranslation(novel)
                          );
                          const pendingTitleCount =
                            (needNovelTitle ? 1 : 0) +
                            novel.chapters.filter((c) => hasNonVietnameseChapterTitle(c.title)).length;
                          const isTranslatingThisNovelTitles = titleJob?.novelId === novel.id;
                          const activeTitleNotice = titleFeedback[novel.id];

                          return (
                            <>
                              {/* Compact Drawer Header / Select Mode Controls */}
                              <div className="px-3.5 py-2 border-b border-[var(--line)] bg-[var(--card)]/75 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <div className="flex items-center gap-2 text-[var(--muted)] tabular-nums">
                                    <span className="font-medium text-[var(--ink)]">
                                      {novel.chapters.length} chương
                                    </span>
                                    {isAdmin && duplicateChapterCount > 0 && (
                                      <span className="text-[var(--warn)] font-medium">
                                        · {duplicateChapterCount} trùng số
                                      </span>
                                    )}
                                  </div>
                                  {isAdmin && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {aiConfig && onUpdateChapterTitles && (isTranslatingThisNovelTitles || pendingTitleCount > 0) && (
                                        isTranslatingThisNovelTitles ? (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              titleCancelRef.current = true;
                                            }}
                                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)] hover:opacity-85 cursor-pointer tabular-nums"
                                            title="Dừng dịch tiêu đề"
                                          >
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                            <span>
                                              {titleJob.done}/{titleJob.total} · Dừng
                                            </span>
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            disabled={Boolean(titleJob)}
                                            onClick={() => void handleBatchTranslateTitles(novel)}
                                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border border-[var(--accent)]/35 text-[var(--accent-text)] hover:bg-[var(--accent-soft)] disabled:opacity-50 cursor-pointer tabular-nums"
                                            title="Dịch hàng loạt tên truyện và các tên chương còn chữ Hán"
                                          >
                                            <Languages className="w-3 h-3" />
                                            <span>Dịch tiêu đề ({pendingTitleCount})</span>
                                          </button>
                                        )
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          isSelectingThisNovel
                                            ? exitChapterSelectMode()
                                            : enterChapterSelectMode(novel.id)
                                        }
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                                          isSelectingThisNovel
                                            ? 'bg-[var(--card-2)] border border-[var(--line-2)] text-[var(--ink)]'
                                            : 'border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--bad)] hover:border-[var(--bad)]/40'
                                        }`}
                                      >
                                        {isSelectingThisNovel ? (
                                          <>
                                            <X className="w-3 h-3" />
                                            <span>Xong</span>
                                          </>
                                        ) : (
                                          <>
                                            <ListChecks className="w-3 h-3" />
                                            <span>Chọn xóa</span>
                                          </>
                                        )}
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {activeTitleNotice && (
                                  <div
                                    className={`flex items-center justify-between gap-2 px-2.5 py-1 rounded-md text-[11px] ${
                                      activeTitleNotice.kind === 'err'
                                        ? 'bg-[var(--bad)]/10 text-[var(--bad)]'
                                        : activeTitleNotice.kind === 'warn'
                                        ? 'bg-[var(--warn)]/10 text-[var(--warn)]'
                                        : 'bg-[var(--good)]/10 text-[var(--good)]'
                                    }`}
                                  >
                                    <span className="truncate">{activeTitleNotice.text}</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setTitleFeedback((prev) => {
                                          const next = { ...prev };
                                          delete next[novel.id];
                                          return next;
                                        })
                                      }
                                      className="shrink-0 opacity-75 hover:opacity-100 cursor-pointer"
                                      aria-label="Đóng thông báo"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}

                                {isSelectingThisNovel && (
                                  <div className="space-y-2 pt-0.5">
                                    {/* Row 1: Quick select filters */}
                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                      <button
                                        type="button"
                                        onClick={() => applyQuickSelection(novel, 'all')}
                                        className="px-2 py-0.5 rounded-md border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink)] font-medium cursor-pointer"
                                      >
                                        Tất cả
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => applyQuickSelection(novel, 'untranslated')}
                                        className="px-2 py-0.5 rounded-md border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--muted)] hover:text-[var(--ink)] font-medium cursor-pointer"
                                      >
                                        Chưa dịch
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => applyQuickSelection(novel, 'translated')}
                                        className="px-2 py-0.5 rounded-md border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--good)] font-medium cursor-pointer"
                                      >
                                        Đã dịch
                                      </button>
                                      {selectedChapterIds.size > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => applyQuickSelection(novel, 'none')}
                                          className="px-2 py-0.5 rounded-md text-[var(--muted)] hover:text-[var(--ink)] font-medium cursor-pointer"
                                        >
                                          Bỏ chọn
                                        </button>
                                      )}
                                      <span className="ml-auto text-[10px] text-[var(--muted)] hidden sm:inline">
                                        Giữ Shift + nhấp để chọn nối tiếp
                                      </span>
                                    </div>

                                    {/* Row 2: Range selector (scans all chapters, including collapsed ones) */}
                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                      <span className="text-[var(--muted)] font-medium">Từ</span>
                                      <input
                                        type="number"
                                        inputMode="numeric"
                                        min={0}
                                        value={rangeFrom}
                                        onChange={(e) => setRangeFrom(e.target.value)}
                                        placeholder="Đầu"
                                        className="w-16 h-7 px-2 rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] text-xs tabular-nums focus:outline-none focus:border-[var(--accent)]"
                                      />
                                      <span className="text-[var(--muted)]">→</span>
                                      <input
                                        type="number"
                                        inputMode="numeric"
                                        min={0}
                                        value={rangeTo}
                                        onChange={(e) => setRangeTo(e.target.value)}
                                        placeholder="Cuối"
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') applyRangeSelection(novel);
                                        }}
                                        className="w-16 h-7 px-2 rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] text-xs tabular-nums focus:outline-none focus:border-[var(--accent)]"
                                      />
                                      {duplicateChapterCount > 0 && (
                                        <label className="inline-flex items-center gap-1 px-1.5 text-[11px] text-[var(--warn)] cursor-pointer select-none">
                                          <input
                                            type="checkbox"
                                            checked={rangeOnlyDupes}
                                            onChange={(e) => setRangeOnlyDupes(e.target.checked)}
                                            className="accent-[var(--warn)]"
                                          />
                                          <span>Chỉ bản trùng</span>
                                        </label>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => applyRangeSelection(novel)}
                                        className="h-7 px-2.5 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap"
                                      >
                                        Chọn khoảng
                                      </button>
                                    </div>

                                    {rangeNotice && (
                                      <div className="text-[11px] text-[var(--accent-text)] font-medium">
                                        {rangeNotice}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>

                              <div
                                className={`${
                                  isSelectingThisNovel ? 'max-h-72' : 'max-h-60'
                                } overflow-y-auto divide-y divide-[var(--line)]`}
                              >
                                {visibleSlice.map((ch, rowIdx) => {
                                  const hasTrans =
                                    ch.hasTranslated === true ||
                                    ch.translatedText.trim().length > 0;
                                  const hasRaw =
                                    ch.hasRaw === true || ch.rawText.trim().length > 0;
                                  const leftover = metrics?.chapterHanziMap.get(ch.id) ?? 0;
                                  const rowKey = `${novel.id}:${ch.id}`;
                                  const isConfirmingChapter = confirmChapterKey === rowKey;
                                  const isSelected =
                                    isSelectingThisNovel && selectedChapterIds.has(ch.id);

                                  return (
                                    <div
                                      key={ch.id}
                                      onClick={
                                        isSelectingThisNovel
                                          ? (e) =>
                                              toggleChapterSelection(
                                                novel,
                                                rowIdx,
                                                ch.id,
                                                e.shiftKey
                                              )
                                          : undefined
                                      }
                                      className={`flex items-center justify-between gap-3 px-4 py-2.5 transition-colors ${
                                        isSelectingThisNovel
                                          ? isSelected
                                            ? 'bg-[var(--bad)]/8 hover:bg-[var(--bad)]/12 cursor-pointer select-none'
                                            : 'hover:bg-[var(--card)] cursor-pointer select-none'
                                          : 'hover:bg-[var(--card)]'
                                      }`}
                                    >
                                      {isSelectingThisNovel ? (
                                        <div className="min-w-0 flex-1 flex items-center gap-2.5">
                                          {isSelected ? (
                                            <CheckSquare className="w-4 h-4 text-[var(--bad)] shrink-0" />
                                          ) : (
                                            <Square className="w-4 h-4 text-[var(--muted)] shrink-0" />
                                          )}
                                          <span className="text-[13.5px] font-medium text-[var(--ink)] truncate">
                                            {ch.title}
                                          </span>
                                          {!hasTrans ? (
                                            <span className="text-xs text-[var(--muted)] shrink-0">
                                              Chưa dịch
                                            </span>
                                          ) : (
                                            <span className="text-xs font-medium text-[var(--good)] shrink-0 inline-flex items-center gap-1">
                                              <CheckCircle2 className="w-3 h-3" />
                                              <span>Đã dịch</span>
                                            </span>
                                          )}
                                          {hasRaw && hasTrans && (
                                            <span className="text-[10px] text-[var(--muted)] shrink-0 hidden sm:inline">
                                              +Raw
                                            </span>
                                          )}
                                        </div>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => onSelectChapter(novel.id, ch.id, 'reader')}
                                            className="text-left min-w-0 flex-1 flex items-center gap-2.5 cursor-pointer"
                                          >
                                            <span className="text-[13.5px] font-medium text-[var(--ink)] truncate">
                                              {ch.title}
                                            </span>
                                            {!hasTrans ? (
                                              <span className="text-xs text-[var(--muted)] shrink-0">
                                                {isAdmin ? 'Chưa dịch' : 'Bản gốc'}
                                              </span>
                                            ) : isAdmin && leftover > 0 ? (
                                              <span className="text-xs font-medium text-[var(--bad)] tabular-nums shrink-0">
                                                {leftover} sót
                                              </span>
                                            ) : (
                                              <span className="text-xs font-medium text-[var(--good)] shrink-0 inline-flex items-center gap-1">
                                                <CheckCircle2 className="w-3 h-3" />
                                                <span>{isAdmin ? 'Thuần Việt' : 'Đã dịch'}</span>
                                              </span>
                                            )}
                                          </button>

                                          {isAdmin && isConfirmingChapter ? (
                                            <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  onDeleteChapter(novel.id, ch.id, 'chapter');
                                                  setConfirmChapterKey(null);
                                                }}
                                                className="px-2.5 py-0.5 rounded-full bg-[var(--bad)] text-white font-semibold cursor-pointer"
                                              >
                                                Xóa
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => setConfirmChapterKey(null)}
                                                className="px-2.5 py-0.5 rounded-full border border-[var(--line-2)] text-[var(--muted)] cursor-pointer"
                                              >
                                                Hủy
                                              </button>
                                            </div>
                                          ) : (
                                            <div className="flex items-center gap-3 shrink-0">
                                              {hasTranslatePerm && (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    onSelectChapter(novel.id, ch.id, 'auditor')
                                                  }
                                                  className="text-xs font-semibold text-[var(--muted)] hover:text-[var(--bad)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                                >
                                                  Rà soát
                                                </button>
                                              )}
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  onSelectChapter(novel.id, ch.id, 'reader')
                                                }
                                                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                                              >
                                                <span>Đọc</span>
                                                <ArrowRight className="w-3 h-3" />
                                              </button>
                                              {isAdmin && (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    if (hasRaw && hasTrans) {
                                                      setDeleteModalTarget({
                                                        novelId: novel.id,
                                                        novelTitle: novel.title,
                                                        chapters: [ch],
                                                        initialMode: 'chapter',
                                                        clearSelectAfter: false,
                                                      });
                                                    } else {
                                                      setConfirmChapterKey(rowKey);
                                                    }
                                                  }}
                                                  title="Xóa chương này"
                                                  aria-label={`Xóa ${ch.title}`}
                                                  className="p-1 rounded-full text-[var(--muted)] hover:text-[var(--bad)] transition-colors cursor-pointer"
                                                >
                                                  <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                              )}
                                            </div>
                                          )}
                                        </>
                                      )}
                                    </div>
                                  );
                                })}
                                {novel.chapters.length >
                                  (visibleChapterLimits[novel.id] ?? INITIAL_VISIBLE_CHAPTERS) && (
                                  <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-[var(--card)]/70 text-xs">
                                    <span className="text-[var(--muted)] tabular-nums">
                                      Đang hiện{' '}
                                      {visibleChapterLimits[novel.id] ?? INITIAL_VISIBLE_CHAPTERS}/
                                      {novel.chapters.length} chương
                                    </span>
                                    <div className="flex items-center gap-3">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setVisibleChapterLimits((prev) => ({
                                            ...prev,
                                            [novel.id]:
                                              (prev[novel.id] ?? INITIAL_VISIBLE_CHAPTERS) +
                                              CHAPTER_EXPAND_STEP,
                                          }))
                                        }
                                        className="font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
                                      >
                                        Hiện thêm{' '}
                                        {Math.min(
                                          CHAPTER_EXPAND_STEP,
                                          novel.chapters.length -
                                            (visibleChapterLimits[novel.id] ??
                                              INITIAL_VISIBLE_CHAPTERS)
                                        )}{' '}
                                        chương
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setVisibleChapterLimits((prev) => ({
                                            ...prev,
                                            [novel.id]: novel.chapters.length,
                                          }))
                                        }
                                        className="text-[var(--muted)] hover:text-[var(--ink)] hover:underline cursor-pointer"
                                      >
                                        Hiện tất cả
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>

                              {/* Contextual Bottom Delete Action Bar */}
                              {isSelectingThisNovel && selectedChaptersList.length > 0 && (
                                <div className="px-3.5 py-2.5 border-t border-[var(--bad)]/25 bg-[var(--bad)]/8 flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <span className="font-medium text-[var(--ink)] tabular-nums">
                                    Đã chọn <strong>{selectedChaptersList.length}</strong> chương (
                                    {formatChapterRangeLabel(selectedChaptersList)})
                                  </span>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => applyQuickSelection(novel, 'none')}
                                      className="px-2.5 py-1 rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--ink)] font-medium cursor-pointer"
                                    >
                                      Bỏ chọn
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setDeleteModalTarget({
                                          novelId: novel.id,
                                          novelTitle: novel.title,
                                          chapters: selectedChaptersList,
                                          initialMode: 'chapter',
                                          clearSelectAfter: true,
                                        })
                                      }
                                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[var(--bad)] text-white font-semibold hover:opacity-90 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>Xóa {selectedChaptersList.length} chương</span>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </>
                          );
                        })()
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Sticky Right Column (4 cols) */}
        <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-5">
          {/* Widget 1: Active Reading Desk */}
          {activeNovel && activeChapter && (
            <div className="tendly-card p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl font-semibold text-[var(--ink)]">
                  Kinh Quyển Đang Mở
                </h3>
                <span className="text-xs font-semibold text-[var(--muted)] tabular-nums">
                  Ch.{activeChapter.number}/{activeNovel.chapters.length}
                </span>
              </div>

              <div className="tendly-well p-4 space-y-2">
                <div className="text-xs text-[var(--muted)] truncate">
                  {activeNovel.title} · {activeNovel.author}
                </div>
                <div className="font-display text-lg font-semibold text-[var(--ink)] leading-snug">
                  {activeChapter.title}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectChapter(activeNovel.id, activeChapter.id, 'reader')}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 h-10 px-4 text-xs font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] cursor-pointer whitespace-nowrap"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Đọc ngay</span>
                </button>
                {hasTranslatePerm && (
                  <button
                    type="button"
                    onClick={() => onSelectChapter(activeNovel.id, activeChapter.id, 'auditor')}
                    className="inline-flex items-center justify-center gap-1.5 h-10 px-4 text-xs font-semibold rounded-full border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer whitespace-nowrap"
                  >
                    <SearchCheck className="w-3.5 h-3.5 text-[var(--bad)]" />
                    <span>Rà soát</span>
                  </button>
                )}
                {isAdmin && onSyncNovel && (
                  <button
                    type="button"
                    onClick={() => onSyncNovel(activeNovel.id)}
                    className="w-full inline-flex items-center justify-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer whitespace-nowrap"
                  >
                    <CloudUpload className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                    <span>Đồng bộ truyện đang mở</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={offlineBusyId === activeNovel.id}
                  onClick={() => void handleToggleOfflineNovel(activeNovel)}
                  className={`w-full inline-flex items-center justify-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full border cursor-pointer whitespace-nowrap transition-colors disabled:opacity-60 ${
                    offlineMetaMap[activeNovel.id]
                      ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)]'
                  }`}
                >
                  {offlineBusyId === activeNovel.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : offlineMetaMap[activeNovel.id] ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <HardDriveDownload className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {offlineMetaMap[activeNovel.id]
                      ? `Đã lưu ngoại tuyến (${formatByteSize(
                          offlineMetaMap[activeNovel.id].sizeBytes
                        )})`
                      : 'Lưu đọc ngoại tuyến'}
                  </span>
                </button>
                {offlineFeedback && (
                  <div
                    className={`w-full px-3 py-2 rounded-lg text-[11px] flex items-center justify-between gap-2 ${
                      offlineFeedback.kind === 'ok'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        : 'bg-[var(--bad)]/10 text-[var(--bad)]'
                    }`}
                  >
                    <span>{offlineFeedback.text}</span>
                    <button
                      type="button"
                      onClick={() => setOfflineFeedback(null)}
                      className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                      aria-label="Đóng thông báo ngoại tuyến"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Widget 2: Numbered Priority Queue */}
          <div className="tendly-card p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-xl font-semibold text-[var(--ink)]">
                {isAdmin ? 'Mục Lục Cần Chú Ý' : 'Đọc Nhanh Theo Chương'}
              </h3>
              <span className="text-xs font-medium text-[var(--muted)]">Mở nhanh</span>
            </div>

            {sidebarQueue.length === 0 ? (
              <p className="text-xs text-[var(--muted)] py-2">
                Chưa có chương nào trong thư viện.
              </p>
            ) : (
              <ol className="divide-y divide-[var(--line)]">
                {sidebarQueue.map((item, idx) => (
                  <li key={`${item.novelId}-${item.chapterId}`} className="py-3 first:pt-1 last:pb-1">
                    <button
                      type="button"
                      onClick={() => onSelectChapter(item.novelId, item.chapterId, item.targetView)}
                      className="w-full text-left flex items-start gap-3 group cursor-pointer"
                    >
                      <span className="w-7 h-7 rounded-full bg-[var(--card-2)] text-[var(--muted)] group-hover:bg-[var(--accent-soft)] group-hover:text-[var(--accent-text)] text-xs font-bold tabular-nums flex items-center justify-center shrink-0 mt-0.5 transition-colors">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-sm font-semibold text-[var(--ink)] group-hover:text-[var(--accent-text)] truncate transition-colors">
                          {item.chapterTitle}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
                          <span className="truncate">{item.novelTitle}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`shrink-0 tabular-nums ${
                              item.isIssue ? 'text-[var(--bad)] font-semibold' : ''
                            }`}
                          >
                            {item.statusText}
                          </span>
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {/* Widget 3: Studio Directory (Admin) OR Guest Notice */}
          {isAdmin ? (
            <div className="tendly-card p-5 space-y-3">
              <h3 className="font-display text-xl font-semibold text-[var(--ink)]">
                Công Cụ Thư Phòng
              </h3>
              <div className="divide-y divide-[var(--line)] text-sm">
                <button
                  type="button"
                  onClick={() => onNavigateView('glossary')}
                  className="w-full py-2.5 flex items-center justify-between text-[var(--ink)] hover:text-[var(--accent-text)] cursor-pointer"
                >
                  <span className="font-medium">Từ Điển Thuật Ngữ</span>
                  <span className="text-xs text-[var(--muted)] tabular-nums">
                    {glossaryCount} mục
                  </span>
                </button>
                {hasTranslatePerm && (
                  <button
                    type="button"
                    onClick={() => onNavigateView('batch')}
                    className="w-full py-2.5 flex items-center justify-between text-[var(--ink)] hover:text-[var(--accent-text)] cursor-pointer"
                  >
                    <span className="font-medium">Dịch Hàng Loạt AI</span>
                    <span className="text-xs text-[var(--muted)] tabular-nums">
                      {novelMetrics.grandTotalUntranslated} chương chờ
                    </span>
                  </button>
                )}
                {hasConfigApiPerm && (
                  <button
                    type="button"
                    onClick={() => onNavigateView('settings')}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-[var(--ink)] hover:text-[var(--accent-text)] cursor-pointer"
                  >
                    <span className="font-medium shrink-0">Cấu Hình Nguồn AI</span>
                    <span className="text-xs text-[var(--muted)] truncate">{aiSummary}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenCloudSync}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-[var(--ink)] hover:text-[var(--accent-text)] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 font-medium shrink-0">
                    <Cloud className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                    <span>Đồng Bộ Đám Mây</span>
                  </span>
                  <span className="text-xs text-[var(--muted)] truncate">{cloudStatusText}</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenBackup}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-[var(--ink)] hover:text-[var(--accent-text)] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 font-medium shrink-0">
                    <HardDriveDownload className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                    <span>Sao Lưu &amp; Khôi Phục</span>
                  </span>
                  <span className="text-xs text-[var(--muted)]">.json</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="tendly-card p-5 space-y-3">
              <h3 className="font-display text-xl font-semibold text-[var(--ink)]">
                Chế Độ Đọc Truyện
              </h3>
              <div className="tendly-well p-4 space-y-3">
                <p className="text-xs leading-relaxed text-[var(--muted)]">
                  Bạn đang truy cập với quyền đọc truyện. Các chức năng dịch AI, thêm/xóa truyện và rà soát chỉ mở sau khi đăng nhập Admin.
                </p>
                <button
                  type="button"
                  onClick={onOpenAdminLogin}
                  className="w-full inline-flex items-center justify-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] hover:bg-[var(--card-3)] cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                  <span>Đăng nhập Admin</span>
                </button>
              </div>
            </div>
          )}
        </aside>
      </section>

      <ChapterDeleteModal
        isOpen={Boolean(deleteModalTarget)}
        novelTitle={deleteModalTarget?.novelTitle || ''}
        chapters={deleteModalTarget?.chapters || []}
        initialMode={deleteModalTarget?.initialMode || 'chapter'}
        onCancel={() => setDeleteModalTarget(null)}
        onConfirm={(mode) => {
          if (!deleteModalTarget) return;
          const ids = deleteModalTarget.chapters.map((c) => c.id);
          if (ids.length === 1) {
            onDeleteChapter(deleteModalTarget.novelId, ids[0], mode);
          } else if (onDeleteChapters) {
            onDeleteChapters(deleteModalTarget.novelId, ids, mode);
          } else {
            ids.forEach((id) => onDeleteChapter(deleteModalTarget.novelId, id, mode));
          }
          if (deleteModalTarget.clearSelectAfter) {
            exitChapterSelectMode();
          }
          setDeleteModalTarget(null);
        }}
      />
    </div>
  );
};

export const LibraryView = React.memo(
  LibraryViewInner,
  (prev, next) => !prev.isActive && !next.isActive
);
