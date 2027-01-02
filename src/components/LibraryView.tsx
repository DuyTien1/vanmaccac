/* Lucian UX/UI Prompt #039, #092 & #439 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#092 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AIConfig,
  AppView,
  Chapter,
  ChapterDeleteMode,
  GlossaryEntry,
  LibraryReadingStatus,
  Novel,
  NovelReadingProgress,
} from '../types/xianxia';
import type { RawNovelUpdateInfo } from '../services/chapterRawSource';
import type { KeyAttemptLog } from '../services/aiClient';
import { BookDetailDrawer } from './BookDetailDrawer';
import { BookshelfCard, BookshelfSkeletonCard } from './BookshelfCard';
import { IconsaxIcon } from './IconsaxIcon';
import { SlidingTabs } from './SlidingTabs';
import { computeNovelMetrics } from '../utils/novelMetrics';
import {
  clearReadingHistory,
  formatReadingDuration,
  getFollowedNovelIds,
  getReadingHistory,
  getReadingTimeSummary,
} from '../utils/readerActivity';

const STORAGE_LIBRARY_LAYOUT_KEY = 'vanmaccac_library_layout_v1';
const STORAGE_LIBRARY_STATUS_KEY = 'vanmaccac_library_status_v1';
const STORAGE_READING_PROGRESS_KEY = 'vanmaccac_reading_progress_v1';
const INITIAL_SHELF_LIMIT = 25;
const SHELF_EXPAND_STEP = 25;

type ShelfLayoutMode = 'shelf' | 'list';
type ReadFilter = 'all' | 'followed' | 'reading' | 'unread' | 'completed';
type ProgressFilter = 'all' | 'done' | 'in_progress' | 'none';
type SortMode = 'updated' | 'recent_read' | 'title' | 'chapters';

interface LibraryStatusEntry {
  status?: LibraryReadingStatus;
  favorite?: boolean;
}

export interface LibraryViewProps {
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
  externalOpenNovelId?: string | null;
  onClearExternalOpenNovel?: () => void;
  onNovelDetailChange?: (novel: Novel | null) => void;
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

function normalizeViText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function getTier1Metrics(novel: Novel) {
  const m = computeNovelMetrics(novel);
  return { total: m.totalChapters, translated: m.totalTranslated, raw: m.totalRaw };
}

function readProgressMap(): Record<string, NovelReadingProgress> {
  try {
    const raw = localStorage.getItem(STORAGE_READING_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, NovelReadingProgress>) : {};
  } catch {
    return {};
  }
}

function readStatusMap(): Record<string, LibraryStatusEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_LIBRARY_STATUS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, LibraryStatusEntry>) : {};
  } catch {
    return {};
  }
}

function chunkIntoRows<T>(items: T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }
  return rows;
}

function useShelfColumns(): number {
  const [cols, setCols] = useState<number>(() => {
    if (typeof window === 'undefined') return 5;
    if (window.innerWidth >= 1280) return 5;
    if (window.innerWidth >= 1024) return 4;
    if (window.innerWidth >= 640) return 3;
    return 2;
  });

  useEffect(() => {
    const update = () => {
      const w = window.innerWidth;
      setCols(w >= 1280 ? 5 : w >= 1024 ? 4 : w >= 640 ? 3 : 2);
    };
    window.addEventListener('resize', update, { passive: true });
    return () => window.removeEventListener('resize', update);
  }, []);

  return cols;
}

const LibraryViewInner: React.FC<LibraryViewProps> = ({
  isActive = true,
  progressRevision = 0,
  isAdmin,
  canTranslate,
  onOpenAdminLogin,
  novels,
  catalogNovels,
  isLibraryLoading = false,
  loadingTocNovelId = null,
  onEnsureNovelToc,
  externalOpenNovelId = null,
  onClearExternalOpenNovel,
  onNovelDetailChange,
  onNavigateView,
  onSelectChapter,
  onOpenBatchNovel,
  onOpenNewModal,
  onOpenRawSource,
  rawUpdateMap,
  checkingRawUpdates = false,
  pullingRawNovelId = null,
  rawPullFeedback,
  onDismissRawPullFeedback,
  onCheckRawUpdates,
  onPullNewRawChapters,
  onOpenBackup,
  onOpenCloudSync,
  onExportNovel,
  onSyncNovel,
  onManageMedia,
  onDeleteNovel,
  onUpdateNovelTitle,
}) => {
  const hasTranslatePerm = Boolean(canTranslate ?? isAdmin);
  const shelfCols = useShelfColumns();

  const [layoutMode, setLayoutMode] = useState<ShelfLayoutMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_LIBRARY_LAYOUT_KEY);
      return saved === 'list' ? 'list' : 'shelf';
    } catch {
      return 'shelf';
    }
  });
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [realmFilter, setRealmFilter] = useState<string>('all');
  const [readFilter, setReadFilter] = useState<ReadFilter>('all');
  const [progressFilter, setProgressFilter] = useState<ProgressFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('updated');
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_SHELF_LIMIT);
  const [selectedNovelId, setSelectedNovelId] = useState<string | null>(null);
  const [activityRevision, setActivityRevision] = useState(0);
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);

  const adminMenuRef = useRef<HTMLDivElement>(null);
  const prefetchedRef = useRef<Set<string>>(new Set());

  // Open detail drawer when triggered by clean URL /truyen/:slug or notification click
  useEffect(() => {
    if (externalOpenNovelId) {
      setSelectedNovelId(externalOpenNovelId);
      if (onEnsureNovelToc) {
        void onEnsureNovelToc(externalOpenNovelId).catch(() => {});
      }
      onClearExternalOpenNovel?.();
    }
  }, [externalOpenNovelId, onClearExternalOpenNovel, onEnsureNovelToc]);

  // Light debounce for instant yet butter-smooth search typing
  useEffect(() => {
    const t = window.setTimeout(() => setSearchQuery(searchInput.trim()), 110);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!adminMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (adminMenuRef.current && !adminMenuRef.current.contains(e.target as Node)) {
        setAdminMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [adminMenuOpen]);

  const changeLayoutMode = (mode: ShelfLayoutMode) => {
    setLayoutMode(mode);
    try {
      localStorage.setItem(STORAGE_LIBRARY_LAYOUT_KEY, mode);
    } catch {
      // ignore storage errors
    }
  };

  // Prefer live novels; fall back cleanly to fast catalog snapshot while hydrating
  const sourceNovels = useMemo(() => {
    if (novels.length > 0) return novels;
    if (catalogNovels && catalogNovels.length > 0) return catalogNovels;
    return novels;
  }, [novels, catalogNovels]);

  const progressMap = useMemo(
    () => readProgressMap(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [progressRevision, isActive, sourceNovels.length]
  );

  const statusMap = useMemo(
    () => readStatusMap(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [progressRevision, isActive]
  );

  const followedIdsSet = useMemo(
    () => new Set(getFollowedNovelIds()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activityRevision, isActive, progressRevision]
  );

  const readingHistory = useMemo(
    () => getReadingHistory(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activityRevision, isActive, progressRevision]
  );

  const readingTime = useMemo(
    () => getReadingTimeSummary(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activityRevision, isActive, progressRevision]
  );

  const enrichedNovels = useMemo(() => {
    return sourceNovels.map((novel) => {
      const metrics = getTier1Metrics(novel);
      const prog = progressMap[novel.id];
      const storedStatus = statusMap[novel.id]?.status;
      const lastChId = prog?.lastChapterId || undefined;
      const lastChObj = lastChId ? novel.chapters.find((c) => c.id === lastChId) : undefined;
      const readChapterCount = Array.isArray(prog?.readChapterIds) ? prog.readChapterIds.length : 0;
      const rawScroll = lastChId ? prog?.scrollByChapter?.[lastChId] : undefined;
      const scrollPct =
        typeof rawScroll === 'number' && Number.isFinite(rawScroll)
          ? Math.max(0, Math.min(100, Math.round(rawScroll)))
          : 0;
      let readingStatus: LibraryReadingStatus = storedStatus || 'unread';
      if (!storedStatus && (lastChId || readChapterCount > 0)) {
        readingStatus = 'reading';
      }
      const newRawCount = rawUpdateMap?.[novel.id]?.newCount ?? 0;
      const searchHaystack = normalizeViText(
        `${novel.title} ${novel.chineseTitle || ''} ${novel.author || ''} ${novel.realmTag || ''}`
      );
      return {
        novel,
        total: metrics.total,
        translated: metrics.translated,
        raw: metrics.raw,
        readingStatus,
        lastReadAt: prog?.updatedAt ?? 0,
        lastReadChapterId: lastChId,
        lastReadChapterNumber: lastChObj?.number,
        lastReadScrollPct: scrollPct,
        readChapterCount,
        newRawCount,
        searchHaystack,
      };
    });
  }, [sourceNovels, progressMap, statusMap, rawUpdateMap]);

  const genreTabs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of enrichedNovels) {
      const key = (item.novel.realmTag || 'Khác').trim() || 'Khác';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    return [
      { id: 'all', label: 'Tất cả', count: enrichedNovels.length },
      ...sorted.map(([label, count]) => ({ id: label, label, count })),
    ];
  }, [enrichedNovels]);

  const continueReadingItems = useMemo(() => {
    return enrichedNovels
      .filter((item) => item.lastReadAt > 0 && item.lastReadChapterId)
      .sort((a, b) => b.lastReadAt - a.lastReadAt)
      .slice(0, 4);
  }, [enrichedNovels]);

  const newlyTranslatedItems = useMemo(() => {
    return enrichedNovels
      .filter((item) => item.translated > 0)
      .sort((a, b) => b.novel.updatedAt - a.novel.updatedAt)
      .slice(0, 5);
  }, [enrichedNovels]);

  // 3.2 Discovery: Genre-based recommendations from real reading history
  const discoveryData = useMemo(() => {
    const genreWeights = new Map<string, number>();
    const novelMap = new Map<string, (typeof enrichedNovels)[number]>();
    for (const item of enrichedNovels) {
      novelMap.set(item.novel.id, item);
    }

    for (const h of readingHistory.slice(0, 25)) {
      const entry = novelMap.get(h.novelId);
      if (!entry) continue;
      const g = (entry.novel.realmTag || '').trim();
      if (g) genreWeights.set(g, (genreWeights.get(g) || 0) + 2);
    }
    for (const item of continueReadingItems) {
      const g = (item.novel.realmTag || '').trim();
      if (g) genreWeights.set(g, (genreWeights.get(g) || 0) + 3);
    }

    const topGenre = Array.from(genreWeights.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const activeIds = new Set(continueReadingItems.map((i) => i.novel.id));
    const recommended = topGenre
      ? enrichedNovels
          .filter(
            (item) =>
              (item.novel.realmTag || '').trim() === topGenre &&
              !activeIds.has(item.novel.id) &&
              item.readingStatus !== 'completed'
          )
          .sort((a, b) => b.translated - a.translated || b.novel.updatedAt - a.novel.updatedAt)
          .slice(0, 4)
      : [];

    const mostRead = Object.entries(readingTime.byNovel || {})
      .filter(([novelId, sec]) => sec >= 30 && novelMap.has(novelId))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([novelId, sec]) => ({
        item: novelMap.get(novelId)!,
        minutes: Math.max(1, Math.round(sec / 60)),
      }));

    // Curated thematic collections strictly computed from real catalog
    const completedCount = enrichedNovels.filter((i) => i.total > 0 && i.translated >= i.total).length;
    const realmNames = Array.from(
      new Set(enrichedNovels.map((i) => (i.novel.realmTag || '').trim()).filter(Boolean))
    );
    const xianxiaTag =
      realmNames.find((r) => /tiên|tu chân|huyền/i.test(normalizeViText(r))) ||
      realmNames.find((r) => /tien|tu chan|huyen/i.test(normalizeViText(r))) ||
      '';
    const wuxiaTag =
      realmNames.find((r) => /kiem|vo|giang ho/i.test(normalizeViText(r))) || '';

    const collections: Array<{
      id: string;
      title: string;
      subtitle: string;
      count: number;
      apply: () => void;
    }> = [];

    if (completedCount > 0) {
      collections.push({
        id: 'done',
        title: 'Trọn bộ đã dịch',
        subtitle: 'Đọc liền mạch không chờ chương',
        count: completedCount,
        apply: () => {
          setRealmFilter('all');
          setReadFilter('all');
          setProgressFilter('done');
          setSortMode('chapters');
          setVisibleLimit(INITIAL_SHELF_LIMIT);
        },
      });
    }
    if (xianxiaTag) {
      const c = enrichedNovels.filter((i) => (i.novel.realmTag || '').trim() === xianxiaTag).length;
      if (c > 0) {
        collections.push({
          id: 'xianxia',
          title: xianxiaTag,
          subtitle: 'Hành trình cầu đạo & trường sinh',
          count: c,
          apply: () => {
            setRealmFilter(xianxiaTag);
            setProgressFilter('all');
            setReadFilter('all');
            setVisibleLimit(INITIAL_SHELF_LIMIT);
          },
        });
      }
    }
    if (wuxiaTag && wuxiaTag !== xianxiaTag) {
      const c = enrichedNovels.filter((i) => (i.novel.realmTag || '').trim() === wuxiaTag).length;
      if (c > 0) {
        collections.push({
          id: 'wuxia',
          title: wuxiaTag,
          subtitle: 'Đao quang kiếm ảnh & ân oán',
          count: c,
          apply: () => {
            setRealmFilter(wuxiaTag);
            setProgressFilter('all');
            setReadFilter('all');
            setVisibleLimit(INITIAL_SHELF_LIMIT);
          },
        });
      }
    }
    const ongoingTranslated = enrichedNovels.filter(
      (i) => i.translated > 0 && i.translated < i.total
    ).length;
    if (ongoingTranslated > 0) {
      collections.push({
        id: 'ongoing',
        title: 'Đang dịch cập nhật',
        subtitle: 'Các bộ đang lên chương đều đặn',
        count: ongoingTranslated,
        apply: () => {
          setRealmFilter('all');
          setReadFilter('all');
          setProgressFilter('in_progress');
          setSortMode('updated');
          setVisibleLimit(INITIAL_SHELF_LIMIT);
        },
      });
    }

    return { topGenre, recommended, mostRead, collections };
  }, [enrichedNovels, readingHistory, continueReadingItems, readingTime.byNovel]);

  const applyFilters = useCallback(
    (opts: {
      query: string;
      realm: string;
      read: ReadFilter;
      progress: ProgressFilter;
    }) => {
      const q = normalizeViText(opts.query);
      return enrichedNovels.filter((item) => {
        if (q && !item.searchHaystack.includes(q)) return false;
        if (opts.realm !== 'all') {
          const r = (item.novel.realmTag || 'Khác').trim() || 'Khác';
          if (r !== opts.realm) return false;
        }
        if (opts.read === 'followed' && !followedIdsSet.has(item.novel.id)) return false;
        if (opts.read !== 'all' && opts.read !== 'followed' && item.readingStatus !== opts.read) return false;
        if (opts.progress === 'done' && !(item.total > 0 && item.translated >= item.total)) {
          return false;
        }
        if (
          opts.progress === 'in_progress' &&
          !(item.translated > 0 && item.translated < item.total)
        ) {
          return false;
        }
        if (opts.progress === 'none' && item.translated > 0) return false;
        return true;
      });
    },
    [enrichedNovels, followedIdsSet]
  );

  const filteredItems = useMemo(() => {
    const list = applyFilters({
      query: searchQuery,
      realm: realmFilter,
      read: readFilter,
      progress: progressFilter,
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortMode === 'title') {
        return a.novel.title.localeCompare(b.novel.title, 'vi');
      }
      if (sortMode === 'chapters') {
        return b.total - a.total;
      }
      if (sortMode === 'recent_read') {
        return b.lastReadAt - a.lastReadAt || b.novel.updatedAt - a.novel.updatedAt;
      }
      return b.novel.updatedAt - a.novel.updatedAt;
    });
    return sorted;
  }, [applyFilters, searchQuery, realmFilter, readFilter, progressFilter, sortMode]);

  // Lucian #092: smart empty-search filter loosening suggestions
  const loosenSuggestions = useMemo(() => {
    if (filteredItems.length > 0 || enrichedNovels.length === 0) return [];
    const list: Array<{ id: string; label: string; count: number; apply: () => void }> = [];

    if (searchQuery) {
      const c = applyFilters({
        query: '',
        realm: realmFilter,
        read: readFilter,
        progress: progressFilter,
      }).length;
      if (c > 0) {
        list.push({
          id: 'query',
          label: `Bỏ từ khóa "${searchQuery}"`,
          count: c,
          apply: () => {
            setSearchInput('');
            setSearchQuery('');
          },
        });
      }
    }
    if (realmFilter !== 'all') {
      const c = applyFilters({
        query: searchQuery,
        realm: 'all',
        read: readFilter,
        progress: progressFilter,
      }).length;
      if (c > 0) {
        list.push({
          id: 'realm',
          label: `Mọi thể loại (bỏ "${realmFilter}")`,
          count: c,
          apply: () => setRealmFilter('all'),
        });
      }
    }
    if (readFilter !== 'all') {
      const c = applyFilters({
        query: searchQuery,
        realm: realmFilter,
        read: 'all',
        progress: progressFilter,
      }).length;
      if (c > 0) {
        list.push({
          id: 'read',
          label: 'Bỏ lọc trạng thái đọc',
          count: c,
          apply: () => setReadFilter('all'),
        });
      }
    }
    if (progressFilter !== 'all') {
      const c = applyFilters({
        query: searchQuery,
        realm: realmFilter,
        read: readFilter,
        progress: 'all',
      }).length;
      if (c > 0) {
        list.push({
          id: 'progress',
          label: 'Bỏ lọc tiến độ dịch',
          count: c,
          apply: () => setProgressFilter('all'),
        });
      }
    }
    return list;
  }, [filteredItems.length, enrichedNovels.length, searchQuery, realmFilter, readFilter, progressFilter, applyFilters]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleLimit),
    [filteredItems, visibleLimit]
  );

  // Build bookshelf sections: group by genre when browsing 'all' without active search, otherwise flat plank tiers
  const shelfSections = useMemo(() => {
    const shouldGroupByGenre =
      layoutMode === 'shelf' &&
      realmFilter === 'all' &&
      !searchQuery &&
      sortMode === 'updated' &&
      genreTabs.length > 2;

    if (!shouldGroupByGenre) {
      return [
        {
          id: 'main',
          title: realmFilter !== 'all' ? realmFilter : null,
          count: visibleItems.length,
          rows: chunkIntoRows(visibleItems, shelfCols),
        },
      ];
    }

    const grouped = new Map<string, typeof visibleItems>();
    for (const item of visibleItems) {
      const key = (item.novel.realmTag || 'Khác').trim() || 'Khác';
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(item);
    }

    return Array.from(grouped.entries()).map(([title, items]) => ({
      id: title,
      title,
      count: items.length,
      rows: chunkIntoRows(items, shelfCols),
    }));
  }, [layoutMode, realmFilter, searchQuery, sortMode, genreTabs.length, visibleItems, shelfCols]);

  const prefetchNovelToc = useCallback(
    (novelId: string) => {
      if (!onEnsureNovelToc || prefetchedRef.current.has(novelId)) return;
      prefetchedRef.current.add(novelId);
      void onEnsureNovelToc(novelId).catch(() => {
        prefetchedRef.current.delete(novelId);
      });
    },
    [onEnsureNovelToc]
  );

  const selectedEntry = useMemo(
    () => (selectedNovelId ? enrichedNovels.find((e) => e.novel.id === selectedNovelId) || null : null),
    [selectedNovelId, enrichedNovels]
  );

  const relatedNovels = useMemo(() => {
    if (!selectedEntry) return [];
    const targetTag = (selectedEntry.novel.realmTag || '').trim().toLowerCase();
    return enrichedNovels
      .filter((e) => e.novel.id !== selectedEntry.novel.id)
      .filter((e) => (e.novel.realmTag || '').trim().toLowerCase() === targetTag)
      .sort((a, b) => b.novel.updatedAt - a.novel.updatedAt)
      .slice(0, 4)
      .map((e) => e.novel);
  }, [selectedEntry, enrichedNovels]);

  const openNovelDetail = useCallback(
    (novel: Novel) => {
      prefetchNovelToc(novel.id);
      setSelectedNovelId(novel.id);
      onNovelDetailChange?.(novel);
    },
    [prefetchNovelToc, onNovelDetailChange]
  );

  const closeNovelDetail = useCallback(() => {
    setSelectedNovelId(null);
    onNovelDetailChange?.(null);
  }, [onNovelDetailChange]);

  const handleStartReading = useCallback(
    (novel: Novel, chapterId?: string) => {
      setSelectedNovelId(null);
      if (chapterId) {
        onSelectChapter(novel.id, chapterId, 'reader');
        return;
      }
      if (novel.chapters.length > 0) {
        onSelectChapter(novel.id, novel.chapters[0].id, 'reader');
        return;
      }
      onSelectChapter(novel.id, '', 'reader');
    },
    [onSelectChapter]
  );

  const clearAllFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setRealmFilter('all');
    setReadFilter('all');
    setProgressFilter('all');
    setVisibleLimit(INITIAL_SHELF_LIMIT);
  };

  const hasActiveFilters =
    Boolean(searchQuery) ||
    realmFilter !== 'all' ||
    readFilter !== 'all' ||
    progressFilter !== 'all';

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-6 sm:py-8 space-y-8">
      {/* Tier 1: Quiet Editorial Header */}
      <section className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--line)]">
        <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1 min-w-0">
          <h1 className="font-display text-4xl sm:text-[2.65rem] font-semibold tracking-tight leading-[1.06] text-[var(--ink)] text-balance">
            Tàng Kinh Các
          </h1>
          <span className="text-xs font-medium text-[var(--muted)] whitespace-nowrap">
            Thư phòng trưng bày
            <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
            <span className="tabular-nums">{enrichedNovels.length} tác phẩm</span>
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isAdmin && (
            <button
              type="button"
              onClick={onOpenAdminLogin}
              className="inline-flex items-center gap-2 h-10 px-4 text-xs font-semibold rounded-lg border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink)] transition-colors whitespace-nowrap cursor-pointer"
            >
              <IconsaxIcon name="lock" className="w-4 h-4 text-[var(--accent-text)]" />
              <span>Đăng nhập</span>
            </button>
          )}

          {isAdmin && (
            <>
              <div className="relative" ref={adminMenuRef}>
                <button
                  type="button"
                  onClick={() => setAdminMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-2 h-10 px-3.5 text-xs font-semibold rounded-lg border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink)] transition-colors whitespace-nowrap cursor-pointer"
                  aria-expanded={adminMenuOpen}
                  aria-haspopup="menu"
                >
                  <IconsaxIcon name="folder-open" className="w-4 h-4 text-[var(--accent-text)]" />
                  <span>Quản lý kho</span>
                </button>

                {adminMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-52 rounded-xl border border-[var(--line-2)] bg-[var(--raised)] shadow-xl py-1.5 z-30"
                  >
                    {onOpenRawSource && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAdminMenuOpen(false);
                          onOpenRawSource();
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--card-2)] flex items-center gap-2.5 cursor-pointer"
                      >
                        <IconsaxIcon name="data-2" className="w-4 h-4 text-[var(--accent-text)]" />
                        <span>Lấy từ Kho Raw</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAdminMenuOpen(false);
                        onOpenCloudSync();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--card-2)] flex items-center gap-2.5 cursor-pointer"
                    >
                      <IconsaxIcon name="cloud" className="w-4 h-4 text-[var(--accent-text)]" />
                      <span>Đồng bộ Đám mây</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAdminMenuOpen(false);
                        onOpenBackup();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--card-2)] flex items-center gap-2.5 cursor-pointer"
                    >
                      <IconsaxIcon name="document-download" className="w-4 h-4 text-[var(--accent-text)]" />
                      <span>Sao lưu &amp; Khôi phục</span>
                    </button>
                    {onCheckRawUpdates && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={checkingRawUpdates}
                        onClick={() => {
                          setAdminMenuOpen(false);
                          onCheckRawUpdates();
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--card-2)] flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                      >
                        <IconsaxIcon name="refresh" className="w-4 h-4 text-[var(--accent-text)]" />
                        <span>{checkingRawUpdates ? 'Đang kiểm tra Raw...' : 'Kiểm tra Raw mới'}</span>
                      </button>
                    )}
                    <div className="my-1 border-t border-[var(--line)]" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAdminMenuOpen(false);
                        onNavigateView('stats');
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--card-2)] flex items-center gap-2.5 cursor-pointer"
                    >
                      <IconsaxIcon name="chart-2" className="w-4 h-4 text-[var(--accent-text)]" />
                      <span>Thống Kê &amp; Quản Lý</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => onOpenNewModal()}
                className="inline-flex items-center gap-1.5 h-10 px-4 text-xs font-semibold rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] transition-colors whitespace-nowrap cursor-pointer"
              >
                <IconsaxIcon name="add" className="w-4 h-4" />
                <span>Thêm Truyện</span>
              </button>
            </>
          )}
        </div>
      </section>

      {/* Raw pull feedback notice */}
      {rawPullFeedback && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-lg border text-xs ${
            rawPullFeedback.kind === 'error'
              ? 'border-[var(--bad)]/35 bg-[var(--bad)]/8 text-[var(--bad)]'
              : 'border-[var(--good)]/35 bg-[var(--good)]/8 text-[var(--good)]'
          }`}
        >
          <span>{rawPullFeedback.text}</span>
          {onDismissRawPullFeedback && (
            <button
              type="button"
              onClick={onDismissRawPullFeedback}
              aria-label="Đóng thông báo"
              className="opacity-75 hover:opacity-100 cursor-pointer"
            >
              <IconsaxIcon name="close-circle" className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Tier 2: Compact Continue Reading Shelf + History / Time */}
      {continueReadingItems.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="font-display text-2xl font-semibold text-[var(--ink)]">
                Tiếp tục đọc
              </h2>
              {readingTime.totalMinutes > 0 && (
                <span className="text-xs text-[var(--muted)] tabular-nums">
                  Hôm nay {formatReadingDuration(readingTime.todayMinutes)}
                  <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
                  Tổng {formatReadingDuration(readingTime.totalMinutes)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 text-xs">
              {readingHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowHistoryPanel((v) => !v)}
                  className="font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                >
                  {showHistoryPanel ? 'Ẩn lịch sử đọc' : `Lịch sử đọc (${readingHistory.length})`}
                </button>
              )}
              <span className="text-[var(--muted)] tabular-nums">
                {continueReadingItems.length} cuốn gần đây
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {continueReadingItems.map((item) => (
              <button
                key={item.novel.id}
                type="button"
                onClick={() => handleStartReading(item.novel, item.lastReadChapterId)}
                onMouseEnter={() => prefetchNovelToc(item.novel.id)}
                className="tendly-card p-3 flex items-center gap-3.5 text-left hover:border-[var(--accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--page)] transition-colors cursor-pointer group min-w-0"
              >
                <div className="w-11 aspect-[2/3] rounded-[4px_6px_6px_4px] overflow-hidden bg-[var(--side)] shrink-0 shadow-sm">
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
                    <div className="w-full h-full flex items-center justify-center text-[#f2ead9]/80">
                      <IconsaxIcon name="book-open" className="w-4 h-4" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <h3 className="text-[13.5px] font-semibold text-[var(--ink)] truncate group-hover:text-[var(--accent-text)] transition-colors">
                    {item.novel.title}
                  </h3>
                  <p className="text-xs text-[var(--muted)] truncate tabular-nums">
                    {item.lastReadChapterNumber
                      ? `Chương ${item.lastReadChapterNumber}`
                      : 'Đang đọc dở'}
                    {item.total > 0 && ` / ${item.total}`}
                    {item.lastReadScrollPct > 0 && ` · ${item.lastReadScrollPct}%`}
                  </p>
                  <div className="h-[2px] w-full rounded-full bg-[var(--track)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--accent)]"
                      style={{
                        width: `${
                          item.total > 0 && item.lastReadChapterNumber
                            ? Math.max(4, Math.min(100, Math.round((item.lastReadChapterNumber / item.total) * 100)))
                            : 10
                        }%`,
                      }}
                    />
                  </div>
                </div>
                <IconsaxIcon
                  name="arrow-right"
                  className="w-4 h-4 text-[var(--muted)] group-hover:text-[var(--accent-text)] group-hover:translate-x-0.5 transition-transform shrink-0"
                />
              </button>
            ))}
          </div>

          {showHistoryPanel && readingHistory.length > 0 && (
            <div className="tendly-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--muted)]">
                  Dòng thời gian đọc gần đây
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    clearReadingHistory();
                    setActivityRevision((r) => r + 1);
                    setShowHistoryPanel(false);
                  }}
                  className="text-[11px] font-medium text-[var(--bad)] hover:underline cursor-pointer"
                >
                  Xóa lịch sử
                </button>
              </div>
              <div className="divide-y divide-[var(--line)] max-h-56 overflow-y-auto pr-1">
                {readingHistory.slice(0, 20).map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => onSelectChapter(entry.novelId, entry.chapterId, 'reader')}
                    className="w-full py-2 flex items-center justify-between gap-3 text-left hover:bg-[var(--card-2)]/60 rounded-md px-2 cursor-pointer transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[var(--ink)] truncate">
                        {entry.novelTitle}
                      </p>
                      <p className="text-[11px] text-[var(--muted)] truncate">
                        Ch.{entry.chapterNumber} · {entry.chapterTitle}
                      </p>
                    </div>
                    <span className="text-[10.5px] text-[var(--muted)] tabular-nums shrink-0">
                      {new Date(entry.visitedAt).toLocaleString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                        day: '2-digit',
                        month: '2-digit',
                      })}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Tier 2.5: Newly Translated Shelf (answers "hôm nay đọc gì mới") */}
      {!hasActiveFilters && newlyTranslatedItems.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-2xl font-semibold text-[var(--ink)]">
              Mới dịch gần đây
            </h2>
            <span className="text-xs text-[var(--muted)] tabular-nums">
              {newlyTranslatedItems.length} bộ vừa cập nhật
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {newlyTranslatedItems.map((item) => (
              <button
                key={`new-${item.novel.id}`}
                type="button"
                onClick={() => openNovelDetail(item.novel)}
                className="tendly-card p-2.5 flex items-center gap-3 text-left hover:border-[var(--accent)]/50 transition-colors cursor-pointer min-w-0 group"
              >
                <div className="w-10 aspect-[2/3] rounded-[3px_5px_5px_3px] overflow-hidden bg-[var(--side)] shrink-0">
                  {item.novel.coverImage ? (
                    <img
                      src={item.novel.coverImage}
                      alt={item.novel.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[#f2ead9]/80 text-[10px]">
                      墨
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-xs font-semibold text-[var(--ink)] truncate group-hover:text-[var(--accent-text)]">
                    {item.novel.title}
                  </p>
                  <p className="text-[11px] text-[var(--muted)] truncate tabular-nums">
                    {item.translated}/{item.total} ch đã dịch
                  </p>
                  <p className="text-[10.5px] text-[var(--muted)] opacity-80 truncate">
                    {item.novel.realmTag || 'Tiên Hiệp'}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Tier 2.6: Discovery — Recommendations, Most Read on Device, Curated Collections (3.2) */}
      {!hasActiveFilters &&
        (discoveryData.recommended.length > 0 ||
          discoveryData.mostRead.length > 0 ||
          discoveryData.collections.length > 0) && (
          <section className="space-y-5">
            {discoveryData.collections.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-2xl font-semibold text-[var(--ink)]">
                    Khám phá theo bộ sưu tập
                  </h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {discoveryData.collections.map((col) => (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => {
                        col.apply();
                        document
                          .getElementById('library-shelf-toolbar')
                          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className="tendly-card px-4 py-3.5 text-left hover:border-[var(--accent)]/55 transition-colors cursor-pointer group flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-semibold text-[var(--ink)] group-hover:text-[var(--accent-text)] truncate">
                          {col.title}
                        </p>
                        <p className="text-[11px] text-[var(--muted)] truncate">{col.subtitle}</p>
                      </div>
                      <span className="font-mono-code text-xs font-semibold text-[var(--accent-text)] tabular-nums shrink-0">
                        {col.count}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(discoveryData.recommended.length > 0 || discoveryData.mostRead.length > 0) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {discoveryData.recommended.length > 0 && (
                  <div className="tendly-card p-4 space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[var(--ink)]">
                        Gợi ý hợp gu ({discoveryData.topGenre})
                      </h3>
                      <span className="text-[11px] text-[var(--muted)]">Dựa trên lịch sử đọc</span>
                    </div>
                    <div className="divide-y divide-[var(--line)]">
                      {discoveryData.recommended.map((item) => (
                        <button
                          key={`rec-${item.novel.id}`}
                          type="button"
                          onClick={() => openNovelDetail(item.novel)}
                          className="w-full py-2.5 flex items-center gap-3 text-left hover:bg-[var(--card-2)]/60 rounded-lg px-1.5 -mx-1.5 transition-colors cursor-pointer group"
                        >
                          <div className="w-9 aspect-[2/3] rounded-[3px_5px_5px_3px] overflow-hidden bg-[var(--side)] shrink-0">
                            {item.novel.coverImage ? (
                              <img
                                src={item.novel.coverImage}
                                alt={item.novel.title}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#f2ead9]/80 text-[10px]">
                                墨
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-[var(--ink)] truncate group-hover:text-[var(--accent-text)]">
                              {item.novel.title}
                            </p>
                            <p className="text-[11px] text-[var(--muted)] truncate tabular-nums">
                              {item.novel.author || 'Khuyết danh'} · {item.translated}/{item.total} ch
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {discoveryData.mostRead.length > 0 && (
                  <div className="tendly-card p-4 space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[var(--ink)]">
                        Đang đọc nhiều trên máy
                      </h3>
                      <span className="text-[11px] text-[var(--muted)]">Theo thời gian đọc thực</span>
                    </div>
                    <div className="divide-y divide-[var(--line)]">
                      {discoveryData.mostRead.map(({ item, minutes }, idx) => (
                        <button
                          key={`hot-${item.novel.id}`}
                          type="button"
                          onClick={() => openNovelDetail(item.novel)}
                          className="w-full py-2.5 flex items-center gap-3 text-left hover:bg-[var(--card-2)]/60 rounded-lg px-1.5 -mx-1.5 transition-colors cursor-pointer group"
                        >
                          <span className="w-5 text-center font-mono-code text-xs font-semibold text-[var(--muted)] tabular-nums shrink-0">
                            {idx + 1}
                          </span>
                          <div className="w-9 aspect-[2/3] rounded-[3px_5px_5px_3px] overflow-hidden bg-[var(--side)] shrink-0">
                            {item.novel.coverImage ? (
                              <img
                                src={item.novel.coverImage}
                                alt={item.novel.title}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#f2ead9]/80 text-[10px]">
                                墨
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-[var(--ink)] truncate group-hover:text-[var(--accent-text)]">
                              {item.novel.title}
                            </p>
                            <p className="text-[11px] text-[var(--muted)] truncate">
                              {item.novel.realmTag || 'Khác'}
                            </p>
                          </div>
                          <span className="text-[11px] font-medium text-[var(--accent-text)] tabular-nums shrink-0">
                            {formatReadingDuration(minutes)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

      {/* Tier 3: Search, Genre Tabs & Filter Toolbar */}
      <section id="library-shelf-toolbar" className="space-y-3.5 scroll-mt-20">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
          {/* Instant Vietnamese Search (Name / Chinese Title / Author) */}
          <div className="relative flex-1 max-w-md">
            <IconsaxIcon
              name="search-normal"
              className="w-4 h-4 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setVisibleLimit(INITIAL_SHELF_LIMIT);
              }}
              placeholder="Tìm tên truyện, tên gốc Hoa hoặc tác giả..."
              aria-label="Tìm kiếm truyện theo tên hoặc tác giả"
              className="w-full h-10 pl-9 pr-9 text-sm rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 transition-colors"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSearchQuery('');
                }}
                aria-label="Xóa từ khóa tìm kiếm"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-full cursor-pointer"
              >
                <IconsaxIcon name="close-circle" className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Secondary filters + View switch */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={readFilter}
              onChange={(e) => {
                setReadFilter(e.target.value as ReadFilter);
                setVisibleLimit(INITIAL_SHELF_LIMIT);
              }}
              aria-label="Lọc theo trạng thái đọc"
              className="h-9 px-3 text-xs font-medium rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 cursor-pointer transition-colors"
            >
              <option value="all" className="bg-[var(--card)] text-[var(--ink)]">Mọi trạng thái đọc</option>
              <option value="followed" className="bg-[var(--card)] text-[var(--ink)]">
                Đang theo dõi ({followedIdsSet.size})
              </option>
              <option value="reading" className="bg-[var(--card)] text-[var(--ink)]">Đang đọc</option>
              <option value="unread" className="bg-[var(--card)] text-[var(--ink)]">Chưa đọc</option>
              <option value="completed" className="bg-[var(--card)] text-[var(--ink)]">Đã hoàn thành</option>
            </select>

            <select
              value={progressFilter}
              onChange={(e) => {
                setProgressFilter(e.target.value as ProgressFilter);
                setVisibleLimit(INITIAL_SHELF_LIMIT);
              }}
              aria-label="Lọc theo tiến độ dịch"
              className="h-9 px-3 text-xs font-medium rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 cursor-pointer transition-colors"
            >
              <option value="all" className="bg-[var(--card)] text-[var(--ink)]">Mọi tiến độ dịch</option>
              <option value="done" className="bg-[var(--card)] text-[var(--ink)]">Đã dịch đủ</option>
              <option value="in_progress" className="bg-[var(--card)] text-[var(--ink)]">Đang dịch dở</option>
              <option value="none" className="bg-[var(--card)] text-[var(--ink)]">Chưa dịch</option>
            </select>

            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              aria-label="Sắp xếp kệ sách"
              className="h-9 px-3 text-xs font-medium rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 cursor-pointer transition-colors"
            >
              <option value="updated" className="bg-[var(--card)] text-[var(--ink)]">Mới cập nhật</option>
              <option value="recent_read" className="bg-[var(--card)] text-[var(--ink)]">Đọc gần đây</option>
              <option value="title" className="bg-[var(--card)] text-[var(--ink)]">Tên A → Z</option>
              <option value="chapters" className="bg-[var(--card)] text-[var(--ink)]">Nhiều chương nhất</option>
            </select>

            <div
              className="inline-flex items-center p-1 rounded-lg border border-[var(--line)] bg-[var(--card-2)]"
              role="group"
              aria-label="Chế độ trưng bày"
            >
              <button
                type="button"
                onClick={() => changeLayoutMode('shelf')}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  layoutMode === 'shelf'
                    ? 'bg-[var(--card)] text-[var(--ink)] shadow-xs'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                <IconsaxIcon name="category" variant={layoutMode === 'shelf' ? 'bold' : 'linear'} className="w-3.5 h-3.5" />
                <span>Kệ sách</span>
              </button>
              <button
                type="button"
                onClick={() => changeLayoutMode('list')}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  layoutMode === 'list'
                    ? 'bg-[var(--card)] text-[var(--ink)] shadow-xs'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                <IconsaxIcon name="row-vertical" variant={layoutMode === 'list' ? 'bold' : 'linear'} className="w-3.5 h-3.5" />
                <span>Danh sách</span>
              </button>
            </div>
          </div>
        </div>

        {/* Genre Sliding Tabs (Lucian #039) */}
        {genreTabs.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SlidingTabs
              ariaLabel="Lọc truyện theo thể loại"
              value={realmFilter}
              onChange={(id) => {
                setRealmFilter(id);
                setVisibleLimit(INITIAL_SHELF_LIMIT);
              }}
              items={genreTabs}
            />
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] underline underline-offset-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded px-1 cursor-pointer whitespace-nowrap"
              >
                Xóa bộ lọc ({filteredItems.length} kết quả)
              </button>
            )}
          </div>
        )}
      </section>

      {/* Tier 4: Bookshelf Gallery / Compact List / Skeleton / Smart Empty State */}
      <section className="min-h-[320px]">
        {isLibraryLoading && sourceNovels.length === 0 ? (
          <div className="space-y-6">
            <div className="tendly-card px-5 py-3.5 flex items-center gap-3 text-sm text-[var(--ink-2)]">
              <span className="w-4 h-4 rounded-full border-2 border-[var(--line-2)] border-t-[var(--accent)] animate-spin shrink-0" />
              <div>
                <p className="font-medium text-[var(--ink)]">Đang tải thư viện &amp; metadata chương…</p>
                <p className="text-xs text-[var(--muted)]">
                  Hệ thống chỉ tải mục lục nhẹ trước để mở sách nhanh hơn; nội dung chương tải theo yêu cầu.
                </p>
              </div>
            </div>
            <div className="vmc-shelf-tier">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-x-5 gap-y-6 pb-3 px-2">
                {Array.from({ length: shelfCols * 2 }).map((_, i) => (
                  <BookshelfSkeletonCard key={i} />
                ))}
              </div>
              <div className="vmc-shelf-plank" aria-hidden="true" />
            </div>
          </div>
        ) : sourceNovels.length === 0 ? (
          <div className="tendly-card py-16 px-6 flex flex-col items-center text-center gap-4">
            <IconsaxIcon name="book-square" className="w-10 h-10 text-[var(--muted)]" />
            <div className="space-y-1">
              <h2 className="font-display text-2xl font-semibold text-[var(--ink)]">
                Tàng Kinh Các chưa có tác phẩm
              </h2>
              <p className="text-sm text-[var(--muted)] max-w-md">
                {isAdmin
                  ? 'Hãy thêm đầu truyện đầu tiên hoặc lấy truyện từ Kho Raw để bắt đầu trưng bày trên kệ sách.'
                  : 'Hiện chưa có tác phẩm nào được mở đọc công khai.'}
              </p>
            </div>
            {isAdmin && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onOpenNewModal()}
                  className="inline-flex items-center gap-1.5 h-10 px-5 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold cursor-pointer"
                >
                  <IconsaxIcon name="add" className="w-4 h-4" />
                  <span>Thêm truyện đầu tiên</span>
                </button>
                {onOpenRawSource && (
                  <button
                    type="button"
                    onClick={onOpenRawSource}
                    className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-xs font-semibold text-[var(--ink)] cursor-pointer"
                  >
                    <IconsaxIcon name="data-2" className="w-4 h-4" />
                    <span>Mở Kho Raw</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ) : filteredItems.length === 0 ? (
          /* Lucian #092 · Empty search that loosens filters */
          <div className="ux tendly-card py-14 px-6 flex flex-col items-center text-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-[var(--card-2)] flex items-center justify-center">
              <div className="u092-lens">
                <IconsaxIcon name="search-normal" className="w-6 h-6 text-[var(--accent-text)]" />
              </div>
            </div>
            <div className="space-y-1">
              <h2 className="font-display text-2xl font-semibold text-[var(--ink)]">
                Không tìm thấy sách trên kệ
              </h2>
              <p className="text-sm text-[var(--muted)]">
                Thử nới lỏng một bộ lọc đang bật để xem thêm tác phẩm phù hợp.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {loosenSuggestions.map((sug) => (
                <button
                  key={sug.id}
                  type="button"
                  onClick={sug.apply}
                  className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg border border-[var(--line-2)] bg-[var(--card-2)] hover:bg-[var(--card-3)] text-xs font-medium text-[var(--ink)] cursor-pointer transition-colors"
                >
                  <span>{sug.label}</span>
                  <span className="font-mono-code text-[var(--accent-text)] tabular-nums">
                    {sug.count}
                  </span>
                </button>
              ))}
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold cursor-pointer"
              >
                <span>Hiện tất cả ({enrichedNovels.length})</span>
              </button>
            </div>
          </div>
        ) : layoutMode === 'shelf' ? (
          <div className="space-y-12">
            {shelfSections.map((section) => (
              <div key={section.id} className="space-y-5">
                {section.title && (
                  <div className="flex items-baseline justify-between gap-2 px-1">
                    <h2 className="font-display text-2xl sm:text-[1.7rem] font-semibold text-[var(--ink)]">
                      {section.title}
                    </h2>
                    <span className="text-xs text-[var(--muted)] tabular-nums">
                      {section.count} cuốn
                    </span>
                  </div>
                )}

                <div className="space-y-10">
                  {section.rows.map((row, rowIdx) => (
                    <div key={`${section.id}-row-${rowIdx}`} className="vmc-shelf-tier">
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-x-5 sm:gap-x-6 gap-y-6 pb-3 px-1 sm:px-2 items-start">
                        {row.map((item) => (
                          <BookshelfCard
                            key={item.novel.id}
                            novel={item.novel}
                            totalChapters={item.total}
                            translatedChapters={item.translated}
                            readingStatus={item.readingStatus}
                            lastReadChapterId={item.lastReadChapterId}
                            lastReadChapterNumber={item.lastReadChapterNumber}
                            lastReadScrollPct={item.lastReadScrollPct}
                            readChapterCount={item.readChapterCount}
                            newRawCount={item.newRawCount}
                            isSelected={selectedNovelId === item.novel.id}
                            onOpen={(n) => openNovelDetail(n)}
                            onPrefetchToc={prefetchNovelToc}
                          />
                        ))}
                      </div>
                      {/* Shelf Plank cleanly grounding the tier */}
                      <div className="vmc-shelf-plank" aria-hidden="true" />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* Compact List Mode (still zero chapter accordions) */
          <div className="tendly-card divide-y divide-[var(--line)] overflow-hidden">
            {visibleItems.map((item) => {
              const pct = item.total > 0 ? Math.round((item.translated / item.total) * 100) : 0;
              return (
                <button
                  key={item.novel.id}
                  type="button"
                  onClick={() => openNovelDetail(item.novel)}
                  onMouseEnter={() => prefetchNovelToc(item.novel.id)}
                  className="w-full px-4 sm:px-5 py-3.5 flex items-center gap-4 text-left hover:bg-[var(--card-2)]/70 focus-visible:outline-none focus-visible:bg-[var(--card-2)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] transition-colors cursor-pointer group"
                >
                  <div className="w-10 aspect-[2/3] rounded-[4px_6px_6px_4px] overflow-hidden bg-[var(--side)] shrink-0">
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
                      <div className="w-full h-full flex items-center justify-center text-[#f2ead9]/80">
                        <IconsaxIcon name="book-open" className="w-4 h-4" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-[var(--ink)] truncate group-hover:text-[var(--accent-text)] transition-colors">
                      {item.novel.title}
                    </h3>
                    <p className="text-xs text-[var(--muted)] truncate mt-0.5 tabular-nums">
                      <span>{item.novel.author || 'Khuyết danh'}</span>
                      <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
                      <span>{item.novel.realmTag || 'Khác'}</span>
                      <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
                      <span
                        className={
                          item.readingStatus !== 'unread' || item.lastReadChapterId || item.readChapterCount > 0
                            ? 'text-[var(--accent-text)] font-medium'
                            : ''
                        }
                      >
                        {item.readingStatus === 'completed'
                          ? 'Đã đọc xong'
                          : item.readingStatus === 'paused'
                          ? item.lastReadChapterNumber
                            ? `Tạm dừng · Ch.${item.lastReadChapterNumber}`
                            : 'Tạm dừng'
                          : item.lastReadChapterNumber
                          ? `Đọc tới Ch.${item.lastReadChapterNumber}${item.lastReadScrollPct > 0 ? ` · ${item.lastReadScrollPct}%` : ''}`
                          : item.readChapterCount > 0
                          ? `Đã đọc ${item.readChapterCount} ch`
                          : item.lastReadChapterId
                          ? item.lastReadScrollPct > 0
                            ? `Đang đọc · ${item.lastReadScrollPct}%`
                            : 'Đang đọc'
                          : 'Chưa đọc'}
                      </span>
                    </p>
                  </div>
                  <div className="hidden sm:flex items-center gap-3 shrink-0 w-44">
                    <div className="flex-1 h-1.5 rounded-full bg-[var(--track)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--accent)]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="text-xs font-mono-code text-[var(--muted)] tabular-nums w-16 text-right">
                      {item.translated}/{item.total}
                    </span>
                  </div>
                  <IconsaxIcon
                    name="arrow-right"
                    className="w-4 h-4 text-[var(--muted)] group-hover:text-[var(--accent-text)] shrink-0"
                  />
                </button>
              );
            })}
          </div>
        )}

        {/* Pagination button for large shelves */}
        {filteredItems.length > visibleLimit && (
          <div className="flex justify-center pt-6">
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + SHELF_EXPAND_STEP)}
              className="inline-flex items-center gap-2 h-10 px-6 rounded-lg border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-xs font-semibold text-[var(--ink)] cursor-pointer transition-colors"
            >
              <span>Xem thêm ({filteredItems.length - visibleLimit} tác phẩm còn lại)</span>
            </button>
          </div>
        )}
      </section>

      {/* Slide-over Book Detail Drawer */}
      <BookDetailDrawer
        novel={selectedEntry?.novel || null}
        totalChapters={selectedEntry?.total ?? 0}
        translatedChapters={selectedEntry?.translated ?? 0}
        rawChapters={selectedEntry?.raw ?? 0}
        readingStatus={selectedEntry?.readingStatus ?? 'unread'}
        lastReadChapterId={selectedEntry?.lastReadChapterId}
        lastReadChapterLabel={
          selectedEntry?.lastReadChapterNumber
            ? `Chương ${selectedEntry.lastReadChapterNumber}`
            : undefined
        }
        newRawCount={selectedEntry?.newRawCount ?? 0}
        pullingRaw={Boolean(selectedEntry && pullingRawNovelId === selectedEntry.novel.id)}
        isAdmin={isAdmin}
        canTranslate={hasTranslatePerm}
        relatedNovels={relatedNovels}
        loadingToc={Boolean(selectedEntry && loadingTocNovelId === selectedEntry.novel.id)}
        onEnsureToc={onEnsureNovelToc}
        onSelectRelatedNovel={(rel) => openNovelDetail(rel)}
        onFollowChanged={() => setActivityRevision((r) => r + 1)}
        onClose={closeNovelDetail}
        onStartReading={handleStartReading}
        onOpenBatch={onOpenBatchNovel}
        onOpenAddChapter={isAdmin ? (nId) => onOpenNewModal(nId, { tab: 'bulk' }) : undefined}
        onManageMedia={isAdmin ? onManageMedia : undefined}
        onSyncNovel={isAdmin ? onSyncNovel : undefined}
        onExportNovel={isAdmin ? onExportNovel : undefined}
        onPullNewRaw={isAdmin ? onPullNewRawChapters : undefined}
        onDeleteNovel={isAdmin ? onDeleteNovel : undefined}
        onUpdateTitle={isAdmin && onUpdateNovelTitle ? (nId, next) => onUpdateNovelTitle(nId, next) : undefined}
      />
    </div>
  );
};

export const LibraryView = React.memo(LibraryViewInner);
export default LibraryView;
