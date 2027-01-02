import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Bookmark,
  BookOpen,
  BookOpenText,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsDown,
  Clock,
  Download,
  Edit3,
  Flag,
  Headphones,
  History,
  Languages,
  Link2,
  ListOrdered,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  Replace,
  Search,
  SearchCheck,
  ScrollText,
  Settings2,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  StickyNote,
  Sun,
  Trash2,
  Type,
  Unlock,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AIConfig,
  BookmarkCategory,
  Chapter,
  ChapterDeleteMode,
  CustomFontMeta,
  GlossaryCategory,
  GlossaryEntry,
  GlossaryGender,
  GlossaryMatchMode,
  Novel,
  NovelMediaItem,
  NovelReadingProgress,
  NovelTranslationProfile,
  ReaderSettings,
  ReadingBookmark,
  TranslationStyle,
} from '../types/xianxia';
import { classifyImageOrientation, getClampedAspectRatio } from '../utils/imageProcessor';
import { scanLeftoverHanzi, stripParentheticalHanziNotes } from '../utils/hanziScanner';
import { getEffectiveGlossaryForNovel } from '../utils/novelFrequency';
import { GLOSSARY_CATEGORIES } from '../utils/glossaryMeta';
import {
  buildChapterTitleTranslationPrompt,
  buildContextualParagraphRepairPrompt,
  buildInlinePolishPrompt,
  buildInstTransTranslationPrompt,
  buildNovelTitleTranslationPrompt,
  buildXianxiaTranslationPrompt,
  type InlinePolishTone,
  isAbortError,
  isTimeoutError,
  type KeyAttemptLog,
  normalizeIndexTranslateConfig,
  resolveEffectiveIndexTranslateChunkChars,
  runAICompletion,
  splitRawIntoChunks,
  splitTextForAdaptiveRetry,
  TRANSLATION_STYLE_META,
} from '../services/aiClient';
import {
  extractTranslatedChapterTitle,
  hasCjkChars,
  hasNonVietnameseChapterTitle,
  isChapterTitleLike,
  needsNovelTitleTranslation,
  normalizeTranslatedChapterTitle,
  normalizeTranslatedNovelTitle,
} from '../utils/titleTranslator';
import { saveBulkEditSnapshot } from '../utils/snapshotStore';
import { ChapterDeleteModal } from './ChapterDeleteModal';
import { FindReplaceModal } from './FindReplaceModal';
import {
  getNovelProfile,
  loadAllNovelProfiles,
  resolveReferenceStyleSample,
  saveAllNovelProfiles,
} from '../utils/translationProfiles';
import {
  BUILTIN_READER_FONTS,
  clampAutoScrollSpeed,
  clampReaderFontSize,
  DEFAULT_READER_SETTINGS,
  MAX_AUTO_SCROLL_SPEED,
  MAX_READER_FONT_SIZE,
  MIN_AUTO_SCROLL_SPEED,
  MIN_READER_FONT_SIZE,
  resolveFontFamilyCss,
  resolveReaderTheme,
} from '../utils/readerThemes';
import { ensureBuiltinFontLoaded, loadAllCustomFonts } from '../utils/customFonts';
import { pinCachedChapter } from '../utils/chapterCache';
import { saveChapterRevisionSnapshot } from '../utils/chapterRevisions';
import { ReaderSettingsDrawer } from './ReaderSettingsDrawer';
import { ChapterRevisionsModal } from './ChapterRevisionsModal';
import {
  addTranslationReport,
  REPORT_CATEGORY_LABEL,
  type TranslationReportCategory,
} from '../utils/translationReports';
import { ChapterJumpModal } from './ChapterJumpModal';
import { BOOKMARK_CATEGORIES, BookmarksNotesModal } from './BookmarksNotesModal';
import { NovelSearchModal } from './NovelSearchModal';
import { DiffReviewModal } from './DiffReviewModal';
import { ImageLightboxModal } from './ImageLightboxModal';
import { ChapterCommunitySection } from './ChapterCommunitySection';
import {
  PaginatedBookReader,
  type PaginatedBookReaderHandle,
} from './PaginatedBookReader';

const STORAGE_READER_SETTINGS_KEY = 'vanmaccac_reader_settings_v1';
const STORAGE_READING_PROGRESS_KEY = 'vanmaccac_reading_progress_v1';

interface ReaderViewProps {
  isAdmin?: boolean;
  canTranslate?: boolean;
  novels: Novel[];
  activeNovelId: string;
  activeChapterId: string;
  isDark: boolean;
  onToggleDark: () => void;
  autoNightMode?: boolean;
  onToggleAutoNightMode?: () => void;
  onSelectChapter: (novelId: string, chapterId: string) => void;
  onUpdateChapterTranslation: (
    novelId: string,
    chapterId: string,
    translatedText: string,
    nextTitle?: string
  ) => void;
  onUpdateNovelTitle?: (novelId: string, nextTitle: string, preservedChineseTitle?: string) => void;
  onBatchUpdateChapters?: (
    novelId: string,
    target: 'translated' | 'raw',
    updates: Record<string, string>,
    baseChapters?: Chapter[]
  ) => void;
  onOpenAuditor: () => void;
  onExportNovel: (novelId: string, chapterId: string) => void;
  aiConfig: AIConfig;
  glossary: GlossaryEntry[];
  onAddGlossaryEntry?: (
    hanzi: string,
    vietnamese: string,
    category: GlossaryCategory,
    novelId?: string,
    mode?: GlossaryMatchMode,
    extra?: {
      status?: 'approved' | 'pending' | 'ignored';
      gender?: GlossaryGender;
      note?: string;
      source?: 'manual' | 'ai_extracted' | 'imported';
    }
  ) => void;
  onKeyAttempts: (attempts: KeyAttemptLog[]) => void;
  onSyncProgress?: (
    novelId: string,
    progress: NovelReadingProgress,
    options?: { immediate?: boolean; keepalive?: boolean }
  ) => void;
  externalProgressRevision?: number;
  onDeleteChapter?: (novelId: string, chapterId: string, mode?: ChapterDeleteMode) => void;
  loadingChapterKey?: string | null;
  onEnsureChapterContent?: (
    novelId: string,
    chapterId: string,
    options?: { includeRaw?: boolean; silent?: boolean }
  ) => Promise<Chapter | null>;
  onEnsureFullNovelLoaded?: (novelId: string) => Promise<Chapter[]>;
  isHydratingNovel?: boolean;
  hydratingNovelProgress?: { loaded: number; total: number } | null;
}

function loadSettings(): ReaderSettings {
  try {
    const raw = localStorage.getItem(STORAGE_READER_SETTINGS_KEY);
    if (!raw) return DEFAULT_READER_SETTINGS;
    return { ...DEFAULT_READER_SETTINGS, ...(JSON.parse(raw) as Partial<ReaderSettings>) };
  } catch {
    return DEFAULT_READER_SETTINGS;
  }
}

function loadAllProgress(): Record<string, NovelReadingProgress> {
  try {
    const raw = localStorage.getItem(STORAGE_READING_PROGRESS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, NovelReadingProgress>;
  } catch {
    return {};
  }
}

const HANZI_SEGMENT_RE = /([\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]+)/g;

function normalizeChapterQuery(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function extractChapterSearchNumber(raw: string): number | null {
  const m = raw.trim().match(/^(?:chương|chuong|ch\.?|c|第)?\s*(\d+)\s*章?$/i);
  if (!m) return null;
  const num = Number.parseInt(m[1], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

interface QuickChapterSearchBarProps {
  chapters: Chapter[];
  activeChapterId: string;
  onJump: (chapterId: string) => void;
  compact?: boolean;
  zenTheme?: {
    surfaceBg: string;
    pageBg: string;
    border: string;
    heading: string;
    text: string;
    muted: string;
    accent: string;
  };
}

const QuickChapterSearchBar: React.FC<QuickChapterSearchBarProps> = ({
  chapters,
  activeChapterId,
  onJump,
  compact = false,
  zenTheme,
}) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && containerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside, true);
    return () => document.removeEventListener('pointerdown', handleOutside, true);
  }, [open]);

  const { items, totalMatches } = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return { items: [] as Chapter[], totalMatches: 0 };
    }
    const normQuery = normalizeChapterQuery(trimmed);
    const numQuery = extractChapterSearchNumber(trimmed);
    const exactNum: Chapter[] = [];
    const prefixNum: Chapter[] = [];
    const titleMatches: Chapter[] = [];

    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const numStr = String(ch.number || i + 1);
      if (numQuery !== null) {
        if ((ch.number || i + 1) === numQuery) {
          exactNum.push(ch);
          continue;
        }
        if (numStr.startsWith(String(numQuery))) {
          prefixNum.push(ch);
          continue;
        }
      }
      const normTitle = normalizeChapterQuery(ch.title || '');
      if (normTitle.includes(normQuery) || numStr.includes(normQuery)) {
        titleMatches.push(ch);
      }
    }

    const combined = [...exactNum, ...prefixNum, ...titleMatches];
    return { items: combined.slice(0, 12), totalMatches: combined.length };
  }, [chapters, query]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [query]);

  const handleSelect = (ch: Chapter) => {
    onJump(ch.id);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      inputRef.current?.blur();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setHighlightIdx((prev) => (items.length > 0 ? Math.min(items.length - 1, prev + 1) : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((prev) => Math.max(0, prev - 1));
      return;
    }
    if (e.key === 'Enter') {
      if (items.length > 0) {
        e.preventDefault();
        handleSelect(items[highlightIdx] || items[0]);
      }
    }
  };

  const showDropdown = open && query.trim().length > 0;

  return (
    <div
      ref={containerRef}
      className={`relative ${compact ? 'w-44 lg:w-52' : 'w-full md:w-64 lg:w-72'} min-w-0`}
    >
      <Search
        style={zenTheme ? { color: zenTheme.muted } : undefined}
        className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
          zenTheme ? '' : 'text-[var(--muted)]'
        }`}
      />
      <input
        ref={inputRef}
        type="search"
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          if (!open) setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        placeholder={compact ? 'Tìm số / tên chương...' : 'Tìm nhanh số hoặc tên chương...'}
        aria-label="Tìm nhanh chương truyện"
        style={
          zenTheme
            ? {
                backgroundColor: zenTheme.surfaceBg,
                borderColor: zenTheme.border,
                color: zenTheme.heading,
              }
            : undefined
        }
        className={`w-full pl-8 pr-7 text-xs rounded-full border focus:outline-none ${
          compact ? 'h-8' : 'h-9'
        } ${
          zenTheme
            ? ''
            : 'border-[var(--line-2)] bg-[var(--card-2)] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--accent)]'
        }`}
      />
      {query && (
        <button
          type="button"
          onClick={() => {
            setQuery('');
            inputRef.current?.focus();
          }}
          aria-label="Xóa từ khóa tìm chương"
          style={zenTheme ? { color: zenTheme.muted } : undefined}
          className={`absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded-full hover:opacity-100 opacity-70 cursor-pointer ${
            zenTheme ? '' : 'text-[var(--muted)]'
          }`}
        >
          <X className="w-3 h-3" />
        </button>
      )}

      {showDropdown && (
        <div
          role="listbox"
          aria-label="Kết quả tìm chương"
          style={
            zenTheme
              ? {
                  backgroundColor: zenTheme.pageBg,
                  borderColor: zenTheme.border,
                  color: zenTheme.text,
                }
              : undefined
          }
          className={`absolute left-0 right-0 mt-1.5 z-50 rounded-xl border shadow-xl overflow-hidden ${
            zenTheme
              ? ''
              : 'border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)]'
          }`}
        >
          {items.length === 0 ? (
            <div
              style={zenTheme ? { color: zenTheme.muted } : undefined}
              className={`px-3 py-3 text-xs text-center ${
                zenTheme ? '' : 'text-[var(--muted)]'
              }`}
            >
              Không tìm thấy chương phù hợp
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto py-1">
              {items.map((ch, idx) => {
                const isCurrent = ch.id === activeChapterId;
                const isHighlighted = idx === highlightIdx;
                const hasTrans = Boolean(ch.translatedText && ch.translatedText.trim().length > 0);
                return (
                  <button
                    key={ch.id}
                    type="button"
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => handleSelect(ch)}
                    style={
                      zenTheme && isHighlighted
                        ? { backgroundColor: zenTheme.surfaceBg, color: zenTheme.heading }
                        : undefined
                    }
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                      zenTheme
                        ? ''
                        : isHighlighted
                        ? 'bg-[var(--card-2)] text-[var(--ink)]'
                        : 'hover:bg-[var(--card-2)]/70'
                    }`}
                  >
                    <span className="min-w-0 flex items-center gap-2">
                      <span
                        style={zenTheme ? { color: zenTheme.accent } : undefined}
                        className={`font-mono-code text-[10.5px] font-semibold tabular-nums shrink-0 ${
                          zenTheme ? '' : 'text-[var(--accent-text)]'
                        }`}
                      >
                        Ch.{ch.number}
                      </span>
                      <span className="truncate font-medium">
                        {ch.title}
                      </span>
                    </span>
                    <span
                      style={zenTheme ? { color: zenTheme.muted } : undefined}
                      className={`text-[10px] whitespace-nowrap shrink-0 ${
                        zenTheme ? '' : isCurrent ? 'text-[var(--accent-text)] font-semibold' : 'text-[var(--muted)]'
                      }`}
                    >
                      {isCurrent ? 'Đang đọc' : hasTrans ? 'Đã dịch' : 'Chưa dịch'}
                    </span>
                  </button>
                );
              })}
              {totalMatches > items.length && (
                <div
                  style={zenTheme ? { color: zenTheme.muted, borderColor: zenTheme.border } : undefined}
                  className={`px-3 py-1.5 text-[10.5px] border-t text-center tabular-nums ${
                    zenTheme ? '' : 'border-[var(--line)] text-[var(--muted)]'
                  }`}
                >
                  Hiển thị {items.length}/{totalMatches} chương phù hợp — gõ cụ thể hơn để lọc tiếp
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const ReaderView: React.FC<ReaderViewProps> = ({
  isAdmin = false,
  canTranslate,
  novels,
  activeNovelId,
  activeChapterId,
  isDark,
  onToggleDark,
  autoNightMode = false,
  onToggleAutoNightMode,
  onSelectChapter,
  onUpdateChapterTranslation,
  onUpdateNovelTitle,
  onBatchUpdateChapters,
  onOpenAuditor,
  onExportNovel,
  aiConfig,
  glossary,
  onAddGlossaryEntry,
  onKeyAttempts,
  onSyncProgress,
  externalProgressRevision = 0,
  onDeleteChapter,
  loadingChapterKey = null,
  onEnsureChapterContent,
  onEnsureFullNovelLoaded,
  isHydratingNovel = false,
  hydratingNovelProgress = null,
}) => {
  const hasTranslatePerm = canTranslate ?? isAdmin;
  const novel = novels.find((n) => n.id === activeNovelId) || novels[0];
  const chapterIndex = novel ? novel.chapters.findIndex((c) => c.id === activeChapterId) : -1;
  const chapter = chapterIndex >= 0 ? novel.chapters[chapterIndex] : novel?.chapters[0];

  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isRevisionsOpen, setIsRevisionsOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [offlinePackProgress, setOfflinePackProgress] = useState<{
    done: number;
    total: number;
    running: boolean;
    message?: string;
  } | null>(null);
  const [viewMode, setViewMode] = useState<'translated' | 'bilingual' | 'raw'>('translated');

  // Tier 3 lazy loading: fetch active chapter immediately, then prefetch ch+1..ch+3 & ch-1 during idle time
  useEffect(() => {
    if (!novel?.id || !chapter?.id || !onEnsureChapterContent) return;
    const includeRaw = Boolean(isAdmin || hasTranslatePerm || viewMode !== 'translated');
    let cancelled = false;
    let idleTimer: number | null = null;
    const cancelIdle = (id: number | null) => {
      if (id === null) return;
      const win = window as Window & { cancelIdleCallback?: (h: number) => void };
      if (typeof win.cancelIdleCallback === 'function') {
        try {
          win.cancelIdleCallback(id);
        } catch {
          window.clearTimeout(id);
        }
      } else {
        window.clearTimeout(id);
      }
    };

    void onEnsureChapterContent(novel.id, chapter.id, { includeRaw }).then(() => {
      if (cancelled) return;
      const idx = novel.chapters.findIndex((c) => c.id === chapter.id);
      if (idx === -1) return;

      const targets = [
        novel.chapters[idx + 1],
        novel.chapters[idx - 1],
        novel.chapters[idx + 2],
        novel.chapters[idx + 3],
      ].filter((c): c is Chapter => Boolean(c));

      const runPrefetch = () => {
        if (cancelled) return;
        targets.forEach((targetCh, i) => {
          window.setTimeout(() => {
            if (cancelled) return;
            void onEnsureChapterContent(novel.id, targetCh.id, {
              includeRaw: false,
              silent: true,
            });
          }, i * 180);
        });
      };

      const win = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      };
      if (typeof win.requestIdleCallback === 'function') {
        idleTimer = win.requestIdleCallback(runPrefetch, { timeout: 1500 });
      } else {
        idleTimer = window.setTimeout(runPrefetch, 250);
      }
    });

    return () => {
      cancelled = true;
      cancelIdle(idleTimer);
    };
  }, [novel?.id, chapter?.id, isAdmin, hasTranslatePerm, viewMode, onEnsureChapterContent]);

  const handleDownloadOfflinePack = useCallback(
    async (count: number) => {
      if (!novel || !onEnsureChapterContent || offlinePackProgress?.running) return;
      const startIdx = Math.max(0, chapterIndex);
      const targets = novel.chapters.slice(startIdx, startIdx + count);
      if (targets.length === 0) return;

      setOfflinePackProgress({ done: 0, total: targets.length, running: true });
      let done = 0;
      const concurrency = 3;
      let cursor = 0;

      const worker = async () => {
        while (cursor < targets.length) {
          const currentIdx = cursor;
          cursor += 1;
          const targetCh = targets[currentIdx];
          if (!targetCh) continue;
          try {
            await onEnsureChapterContent(novel.id, targetCh.id, {
              includeRaw: false,
              silent: true,
            });
            await pinCachedChapter(novel.id, targetCh.id);
          } catch {
            // Keep downloading remaining chapters on transient error
          } finally {
            done += 1;
            setOfflinePackProgress({
              done,
              total: targets.length,
              running: done < targets.length,
            });
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, targets.length) }, () => worker())
      );
      setOfflinePackProgress({
        done,
        total: targets.length,
        running: false,
        message: `Đã lưu và ghim ${done} chương vào bộ nhớ máy để đọc offline.`,
      });
    },
    [novel, chapterIndex, onEnsureChapterContent, offlinePackProgress?.running]
  );

  // Trigger on-demand full novel hydration when opening cross-novel Search & Replace
  const isChapterBodyLoading = Boolean(
    novel &&
      chapter &&
      (loadingChapterKey === `${novel.id}::${chapter.id}` ||
        (!chapter.translatedLoaded &&
          !chapter.translatedText.trim() &&
          chapter.hasTranslated !== false &&
          novel.syncStatus !== 'local_only'))
  );
  const [settings, setSettings] = useState<ReaderSettings>(loadSettings);
  const [customFonts, setCustomFonts] = useState<CustomFontMeta[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, NovelReadingProgress>>(
    loadAllProgress
  );
  const lastEmittedProgressTsRef = useRef<Record<string, number>>((() => {
    const initial = loadAllProgress();
    const stamps: Record<string, number> = {};
    for (const [id, prog] of Object.entries(initial)) {
      stamps[id] = Number(prog?.updatedAt) || 0;
    }
    return stamps;
  })());
  const lastEmittedChapterByNovelRef = useRef<Record<string, string>>((() => {
    const initial = loadAllProgress();
    const chapters: Record<string, string> = {};
    for (const [id, prog] of Object.entries(initial)) {
      chapters[id] = prog?.lastChapterId || '';
    }
    return chapters;
  })());

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isChaptersOpen, setIsChaptersOpen] = useState(false);
  const [isBookmarksOpen, setIsBookmarksOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  useEffect(() => {
    if (!isSearchOpen || !novel?.id || !onEnsureFullNovelLoaded) return;
    void onEnsureFullNovelLoaded(novel.id);
  }, [isSearchOpen, novel?.id, onEnsureFullNovelLoaded]);
  const [showTranslateBar, setShowTranslateBar] = useState(false);
  const [mobileChromeHidden, setMobileChromeHidden] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [activeParaIdx, setActiveParaIdx] = useState<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; time: number; ignored: boolean } | null>(null);

  const handleCopyChapterLink = () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('view', 'reader');
      url.searchParams.set('novel', novel.id);
      url.searchParams.set('chapter', chapter.id);
      const shareUrl = url.toString();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        void navigator.clipboard.writeText(shareUrl);
      } else {
        const input = document.createElement('input');
        input.value = shareUrl;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleReadingTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    const ignored = Boolean(
      target?.closest('button, a, input, select, textarea, label, [role="region"], .overflow-x-auto')
    );
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now(),
      ignored,
    };
  };

  const handleReadingTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || start.ignored || e.changedTouches.length !== 1) return;
    const selection = window.getSelection?.();
    if (selection && selection.toString().trim().length > 0) return;

    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const dx = endX - start.x;
    const dy = endY - start.y;
    const dt = Date.now() - start.time;

    // Horizontal swipe to flip chapter (requires >= 72px horizontal, mostly horizontal, quick gesture)
    if (dt < 600 && Math.abs(dx) >= 72 && Math.abs(dx) > Math.abs(dy) * 1.8) {
      if (dx < 0 && nextChapter) {
        onSelectChapter(novel.id, nextChapter.id);
        setStatusMsg(`Đã chuyển sang ${nextChapter.title}`);
        window.setTimeout(() => setStatusMsg(null), 1600);
      } else if (dx > 0 && prevChapter) {
        onSelectChapter(novel.id, prevChapter.id);
        setStatusMsg(`Đã quay lại ${prevChapter.title}`);
        window.setTimeout(() => setStatusMsg(null), 1600);
      }
    }
  };

  const handleParagraphClick = (idx: number, e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('button, a, input, select, textarea, label, img, [data-para-actions="true"]')
    ) {
      return;
    }
    const selection = window.getSelection?.();
    if (selection && selection.toString().trim().length > 0) return;
    if (editingParaIdx === idx || noteComposerParaIdx === idx) return;
    setActiveParaIdx((prev) => (prev === idx ? null : idx));
  };

  const handleReadingBodyClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'button, a, input, select, textarea, label, img, [role="region"], [data-para-actions="true"]'
      )
    ) {
      return;
    }
    const selection = window.getSelection?.();
    if (selection && selection.toString().trim().length > 0) return;

    const clickedInsideParagraph = Boolean(target?.closest('[data-para-index]'));
    if (!clickedInsideParagraph && activeParaIdx !== null) {
      setActiveParaIdx(null);
    }

    if (window.innerWidth >= 768) return;
    if (clickedInsideParagraph) return;
    setMobileChromeHidden((prev) => !prev);
  };

  const [lookupTerm, setLookupTerm] = useState<string>('');
  const [lookupParaIdx, setLookupParaIdx] = useState<number>(0);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddHanzi, setQuickAddHanzi] = useState('');
  const [quickAddVi, setQuickAddVi] = useState('');
  const [quickAddCategory, setQuickAddCategory] = useState<GlossaryCategory>('Nhân Vật');
  const [quickAddGender, setQuickAddGender] = useState<GlossaryGender>('');
  const [quickAddNote, setQuickAddNote] = useState('');
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickNoteText, setQuickNoteText] = useState('');
  const [quickNoteCategory, setQuickNoteCategory] = useState<BookmarkCategory>('Tình tiết đắt giá');
  const [quickNoteSaved, setQuickNoteSaved] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportCategory, setReportCategory] = useState<TranslationReportCategory>('mistranslation');
  const [reportNote, setReportNote] = useState('');
  const [reportSaved, setReportSaved] = useState(false);
  const [lookupCopied, setLookupCopied] = useState(false);
  const [inlinePolishOpen, setInlinePolishOpen] = useState(false);
  const [inlinePolishBusy, setInlinePolishBusy] = useState(false);
  const [isFindReplaceOpen, setIsFindReplaceOpen] = useState(false);
  const [findReplaceInitialQuery, setFindReplaceInitialQuery] = useState('');
  const [findReplaceInitialTarget, setFindReplaceInitialTarget] = useState<'translated' | 'raw'>(
    'translated'
  );

  const openFindReplaceModal = useCallback(
    (seedQuery?: string, seedTarget?: 'translated' | 'raw') => {
      if (!isAdmin || !isEditMode || !onBatchUpdateChapters) return;
      setFindReplaceInitialQuery(typeof seedQuery === 'string' ? seedQuery : '');
      setFindReplaceInitialTarget(seedTarget ?? (viewMode === 'raw' ? 'raw' : 'translated'));
      setIsFindReplaceOpen(true);
    },
    [isAdmin, isEditMode, onBatchUpdateChapters, viewMode]
  );

  const lookupCardRef = useRef<HTMLDivElement>(null);
  const lookupTermRef = useRef<string>('');
  const isLookupSubpanelOpenRef = useRef<boolean>(false);
  const quickAddHanziInputRef = useRef<HTMLInputElement>(null);
  const quickAddViInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    lookupTermRef.current = lookupTerm;
  }, [lookupTerm]);

  useEffect(() => {
    isLookupSubpanelOpenRef.current =
      quickAddOpen || quickNoteOpen || inlinePolishOpen;
  }, [quickAddOpen, quickNoteOpen, inlinePolishOpen]);

  useEffect(() => {
    if (!quickAddOpen) return;
    const t = window.setTimeout(() => {
      if (quickAddHanzi && !quickAddVi) {
        quickAddViInputRef.current?.focus();
      } else if (!quickAddHanzi && quickAddVi) {
        quickAddHanziInputRef.current?.focus();
      } else {
        quickAddHanziInputRef.current?.focus();
      }
    }, 30);
    return () => window.clearTimeout(t);
  }, [quickAddOpen]);


  useEffect(() => {
    let timer: number | undefined;
    const handleSelectionChange = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        // Never collapse or overwrite the popup while user is interacting with a form inside it
        if (isLookupSubpanelOpenRef.current) return;
        const activeEl = document.activeElement;
        if (activeEl && lookupCardRef.current?.contains(activeEl)) return;

        const sel = window.getSelection?.();
        if (!sel || sel.isCollapsed) {
          if (lookupTermRef.current) {
            setLookupTerm('');
            setQuickAddOpen(false);
            setQuickNoteOpen(false);
            setInlinePolishOpen(false);
          }
          return;
        }
        const anchorNode = sel.anchorNode;
        if (!anchorNode) return;
        if (lookupCardRef.current?.contains(anchorNode)) return;
        if (!articleRef.current || !articleRef.current.contains(anchorNode)) {
          return;
        }
        const text = sel.toString().replace(/\s+/g, ' ').trim();
        if (!text || text.length < 1 || text.length > 240) return;
        // Ignore duplicate selectionchange events for the exact same selected text
        if (text === lookupTermRef.current) return;

        const anchorEl =
          anchorNode.nodeType === Node.ELEMENT_NODE
            ? (anchorNode as Element)
            : anchorNode.parentElement;
        const paraHost = anchorEl?.closest?.('[data-para-idx]');
        const parsedIdx = paraHost ? Number(paraHost.getAttribute('data-para-idx')) : 0;
        setLookupParaIdx(Number.isFinite(parsedIdx) && parsedIdx >= 0 ? parsedIdx : 0);
        setLookupTerm(text);
        setQuickAddOpen(false);
        setQuickNoteOpen(false);
        setQuickNoteSaved(false);
        setQuickNoteText('');
        setLookupCopied(false);
        if (/[\u4e00-\u9fff]/.test(text)) {
          setQuickAddHanzi(text.slice(0, 48));
          setQuickAddVi('');
        } else {
          setQuickAddHanzi('');
          setQuickAddVi(text.slice(0, 48));
        }
      }, 220);
    };
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (!lookupTermRef.current) return;
      const target = e.target as Node | null;
      if (target && lookupCardRef.current?.contains(target)) return;
      setLookupTerm('');
      setQuickAddOpen(false);
      setQuickNoteOpen(false);
      setInlinePolishOpen(false);
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    return () => {
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('selectionchange', handleSelectionChange);
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    };
  }, []);

  const [showTypographyBar, setShowTypographyBar] = useState(false);
  const [showTtsBar, setShowTtsBar] = useState(false);
  const [showAutoScrollBar, setShowAutoScrollBar] = useState(false);
  const [autoScrollActive, setAutoScrollActive] = useState(false);
  const [confirmDiffBeforeOverwrite, setConfirmDiffBeforeOverwrite] = useState(true);
  const [fontSizeDraft, setFontSizeDraft] = useState<string>(() => String(settings.fontSize));
  const [coverLightboxIdx, setCoverLightboxIdx] = useState<number | null>(null);
  const [coverNaturalDims, setCoverNaturalDims] = useState<
    Record<string, { width: number; height: number }>
  >({});

  const [novelProfile, setNovelProfile] = useState<NovelTranslationProfile>(() =>
    getNovelProfile(loadAllNovelProfiles(), activeNovelId)
  );
  const [style, setStyle] = useState<TranslationStyle>(() => {
    const initial = getNovelProfile(loadAllNovelProfiles(), activeNovelId).style;
    return initial === 'literary' ? 'chinh_van' : initial;
  });
  const [translating, setTranslating] = useState(false);
  const translateAbortRef = useRef<AbortController | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      translateAbortRef.current?.abort();
    };
  }, []);

  const [scrollPercent, setScrollPercent] = useState(0);
  const [resumePromptPct, setResumePromptPct] = useState<number | null>(null);
  const [resumePromptParaIdx, setResumePromptParaIdx] = useState<number | null>(null);
  const [editingParaIdx, setEditingParaIdx] = useState<number | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const [repairingParaIdx, setRepairingParaIdx] = useState<number | null>(null);
  const [inspectedHanzi, setInspectedHanzi] = useState<{
    paraIdx: number;
    text: string;
  } | null>(null);
  const [highlightedMatch, setHighlightedMatch] = useState<{
    chapterId: string;
    paraIdx: number;
    query: string;
  } | null>(null);
  const [pendingDiff, setPendingDiff] = useState<
    | {
        kind: 'chapter';
        oldText: string;
        newText: string;
        metaLabel: string;
        nextTitle?: string;
      }
    | {
        kind: 'paragraph';
        paraIdx: number;
        oldText: string;
        newText: string;
        metaLabel: string;
      }
    | {
        kind: 'selection';
        oldText: string;
        newText: string;
        metaLabel: string;
      }
    | null
  >(null);

  // Web Speech API TTS state
  const [ttsStatus, setTtsStatus] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [activeTtsParaIdx, setActiveTtsParaIdx] = useState<number | null>(null);
  const [ttsVoices, setTtsVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>('');
  const [ttsRate, setTtsRate] = useState<number>(1.0);
  const [ttsAutoNextChapter, setTtsAutoNextChapter] = useState<boolean>(true);
  const [ttsSleepMode, setTtsSleepMode] = useState<
    'off' | '15m' | '30m' | '45m' | '60m' | 'chapter_end'
  >('off');
  const [ttsSleepDeadline, setTtsSleepDeadline] = useState<number | null>(null);
  const [ttsSleepRemainingSec, setTtsSleepRemainingSec] = useState<number | null>(null);
  const [orientationLocked, setOrientationLocked] = useState<boolean>(false);
  const [ttsError, setTtsError] = useState<string | null>(null);

  const [noteComposerParaIdx, setNoteComposerParaIdx] = useState<number | null>(null);
  const [noteDraftExcerpt, setNoteDraftExcerpt] = useState('');
  const [noteDraftText, setNoteDraftText] = useState('');
  const [noteDraftCategory, setNoteDraftCategory] = useState<BookmarkCategory>('Tình tiết đắt giá');

  const zenScrollRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const chapterSheetRef = useRef<HTMLDivElement>(null);
  const paginatedRef = useRef<PaginatedBookReaderHandle>(null);
  const pendingChapterEdgeRef = useRef<'first' | 'last'>('first');
  const effectivePageMode = settings.pageMode ?? 'scroll';
  const isPaginated = effectivePageMode === 'single' || effectivePageMode === 'double';
  const ttsSessionRef = useRef(0);
  const ttsAutoContinueRef = useRef(false);
  const pendingJumpRef = useRef<{ chapterId: string; paraIdx: number } | null>(null);
  const autoScrollSpeedRef = useRef<number>(clampAutoScrollSpeed(settings.autoScrollSpeed));
  const autoScrollAutoNextRef = useRef<boolean>(Boolean(settings.autoScrollAutoNextChapter));
  const autoScrollCarryRef = useRef<number>(0);
  const autoScrollContinueNextRef = useRef<boolean>(false);

  const theme = useMemo(
    () => resolveReaderTheme(settings.theme, isDark),
    [settings.theme, isDark]
  );
  const fontCss = useMemo(
    () => resolveFontFamilyCss(settings.fontFamily, customFonts),
    [settings.fontFamily, customFonts]
  );

  // Hydrate custom fonts from IndexedDB once
  useEffect(() => {
    let active = true;
    loadAllCustomFonts().then((fonts) => {
      if (active) setCustomFonts(fonts);
    });
    return () => {
      active = false;
    };
  }, []);

  // Lazily load optional Google Font stylesheets only when selected
  useEffect(() => {
    ensureBuiltinFontLoaded(settings.fontFamily);
  }, [settings.fontFamily]);

  // Keep mobile screen awake when Wake Lock option is enabled or TTS is actively playing
  useEffect(() => {
    const shouldHold = Boolean(settings.keepScreenAwake || ttsStatus === 'playing');
    if (!shouldHold || typeof navigator === 'undefined') return;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock) return;

    let sentinel: { release: () => Promise<void> } | null = null;
    let cancelled = false;

    const acquire = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        sentinel = await nav.wakeLock!.request('screen');
      } catch {
        // Browser may deny Wake Lock on low battery or unsupported contexts
      }
    };

    void acquire();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, [settings.keepScreenAwake, ttsStatus]);

  // Persist reader settings & keep fontSizeDraft synced
  useEffect(() => {
    setFontSizeDraft(String(settings.fontSize));
    try {
      localStorage.setItem(STORAGE_READER_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  // Reload merged cloud reading progress when App finishes pulling from cloud
  useEffect(() => {
    if (!externalProgressRevision) return;
    const fresh = loadAllProgress();
    for (const [id, prog] of Object.entries(fresh)) {
      const ts = Number(prog?.updatedAt) || 0;
      if (ts > (lastEmittedProgressTsRef.current[id] || 0)) {
        lastEmittedProgressTsRef.current[id] = ts;
      }
      lastEmittedChapterByNovelRef.current[id] = prog?.lastChapterId || '';
    }
    setProgressMap(fresh);
  }, [externalProgressRevision]);

  const progressMapRef = useRef(progressMap);
  progressMapRef.current = progressMap;

  // Flush reading progress immediately (with keepalive) on mobile backgrounding or tab close
  useEffect(() => {
    const flushNow = () => {
      try {
        localStorage.setItem(STORAGE_READING_PROGRESS_KEY, JSON.stringify(progressMapRef.current));
      } catch {
        // ignore
      }
      if (!onSyncProgress || !novel?.id) return;
      const current = progressMapRef.current[novel.id];
      if (!current) return;
      onSyncProgress(novel.id, current, { immediate: true, keepalive: true });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [novel?.id, onSyncProgress]);

  // Persist reading progress locally and emit updates for cloud sync (immediate on chapter switch)
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_READING_PROGRESS_KEY, JSON.stringify(progressMap));
    } catch {
      // ignore
    }
    if (!onSyncProgress) return;
    const activeId = novel?.id;
    if (!activeId) return;
    const current = progressMap[activeId];
    if (!current) return;
    const currTs = Number(current.updatedAt) || 0;
    if (currTs <= (lastEmittedProgressTsRef.current[activeId] || 0)) return;
    const prevChapterId = lastEmittedChapterByNovelRef.current[activeId] || '';
    const chapterChanged = Boolean(current.lastChapterId && current.lastChapterId !== prevChapterId);
    lastEmittedProgressTsRef.current[activeId] = currTs;
    lastEmittedChapterByNovelRef.current[activeId] = current.lastChapterId || '';
    onSyncProgress(
      activeId,
      current,
      chapterChanged ? { immediate: true, keepalive: true } : undefined
    );
  }, [progressMap, novel?.id, onSyncProgress]);

  // Sync per-novel translation profile when switching novel or opening translate bar
  useEffect(() => {
    if (!novel?.id) return;
    const fresh = getNovelProfile(loadAllNovelProfiles(), novel.id);
    setNovelProfile(fresh);
    setStyle(fresh.style === 'literary' ? 'chinh_van' : fresh.style);
  }, [novel?.id, showTranslateBar]);

  const scopedGlossary = useMemo(
    () => getEffectiveGlossaryForNovel(glossary, novel?.id),
    [glossary, novel?.id]
  );

  const lookupMatches = useMemo(() => {
    const q = lookupTerm.trim().toLowerCase();
    if (!q) return [];
    const exact: GlossaryEntry[] = [];
    const partial: GlossaryEntry[] = [];
    for (const entry of scopedGlossary) {
      const h = entry.hanzi.toLowerCase();
      const v = entry.vietnamese.toLowerCase();
      if (h === q || v === q) {
        exact.push(entry);
      } else if (
        (q.length >= 2 && (h.includes(q) || v.includes(q))) ||
        (h.length >= 2 && q.includes(h)) ||
        (v.length >= 3 && q.includes(v))
      ) {
        partial.push(entry);
      }
    }
    return [...exact, ...partial].slice(0, 5);
  }, [lookupTerm, scopedGlossary]);

  const activeReferenceSample = useMemo(
    () => resolveReferenceStyleSample(novels, novelProfile),
    [novels, novelProfile]
  );

  const novelProgress: NovelReadingProgress | undefined = novel
    ? progressMap[novel.id]
    : undefined;

  const scanStats = useMemo(() => {
    if (!chapter?.translatedText) return null;
    return scanLeftoverHanzi(chapter.translatedText, false).stats;
  }, [chapter?.translatedText]);

  const translatedParagraphs = useMemo(
    () =>
      chapter?.translatedText
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean) || [],
    [chapter?.translatedText]
  );

  const rawParagraphs = useMemo(
    () =>
      chapter?.rawText
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean) || [],
    [chapter?.rawText]
  );

  const wordStats = useMemo(() => {
    const source = viewMode === 'raw' ? chapter?.rawText || '' : chapter?.translatedText || '';
    const words =
      viewMode === 'raw'
        ? source.replace(/\s+/g, '').length
        : source.trim().split(/\s+/).filter(Boolean).length;
    const minutes = Math.max(1, Math.round(words / (viewMode === 'raw' ? 450 : 230)));
    return { words, minutes };
  }, [chapter?.rawText, chapter?.translatedText, viewMode]);

  const prevChapter = novel && chapterIndex > 0 ? novel.chapters[chapterIndex - 1] : null;
  const nextChapter =
    novel && chapterIndex >= 0 && chapterIndex < novel.chapters.length - 1
      ? novel.chapters[chapterIndex + 1]
      : null;

  const stopTts = useCallback(() => {
    ttsSessionRef.current += 1;
    ttsAutoContinueRef.current = false;
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
    setTtsStatus('idle');
    setActiveTtsParaIdx(null);
  }, []);

  // Active countdown timer for TTS sleep mode (stops immediately even mid-paragraph)
  useEffect(() => {
    if (!ttsSleepDeadline) {
      setTtsSleepRemainingSec(null);
      return;
    }
    const tick = () => {
      const remMs = ttsSleepDeadline - Date.now();
      if (remMs <= 0) {
        stopTts();
        setTtsSleepMode('off');
        setTtsSleepDeadline(null);
        setTtsSleepRemainingSec(null);
        setStatusMsg('Đã hết thời gian hẹn giờ tắt nghe truyện.');
        return;
      }
      setTtsSleepRemainingSec(Math.ceil(remMs / 1000));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [ttsSleepDeadline, stopTts]);

  const syncReadingPositionForTtsParagraph = useCallback(
    (paraIdx: number, totalParas: number) => {
      if (!novel?.id || !chapter?.id || totalParas <= 0) return;
      const pct = Math.max(0, Math.min(100, Math.round(((paraIdx + 1) / totalParas) * 100)));
      setProgressMap((prev) => {
        const cur = prev[novel.id] || {
          novelId: novel.id,
          lastChapterId: chapter.id,
          scrollByChapter: {},
          readChapterIds: [],
          bookmarks: [],
          updatedAt: Date.now(),
        };
        if (cur.scrollByChapter?.[chapter.id] === pct && cur.lastChapterId === chapter.id) {
          return prev;
        }
        return {
          ...prev,
          [novel.id]: {
            ...cur,
            lastChapterId: chapter.id,
            scrollByChapter: {
              ...(cur.scrollByChapter || {}),
              [chapter.id]: pct,
            },
            updatedAt: Date.now(),
          },
        };
      });
    },
    [novel?.id, chapter?.id]
  );

  const handleToggleOrientationLock = useCallback(async () => {
    const orient =
      typeof screen !== 'undefined'
        ? (screen.orientation as ScreenOrientation & {
            lock?: (orientation: string) => Promise<void>;
            unlock?: () => void;
          })
        : undefined;
    if (!orient || typeof orient.lock !== 'function') {
      setStatusMsg('Trình duyệt hiện tại không hỗ trợ khóa xoay màn hình (hãy dùng xoay khóa của thiết bị).');
      return;
    }
    try {
      if (orientationLocked) {
        orient.unlock?.();
        setOrientationLocked(false);
        setStatusMsg('Đã mở khóa xoay màn hình.');
      } else {
        await orient.lock('portrait');
        setOrientationLocked(true);
        setStatusMsg('Đã khóa xoay màn hình dọc.');
      }
    } catch {
      setStatusMsg('Không thể khóa xoay màn hình ở chế độ hiện tại (cần toàn màn hình hoặc thiết bị di động).');
    }
  }, [orientationLocked]);

  // Load Web Speech voices & ensure strict cleanup on unmount (prioritizes natural Vietnamese voices)
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    const scoreVoice = (v: SpeechSynthesisVoice): number => {
      const lang = v.lang.toLowerCase();
      const name = v.name.toLowerCase();
      const isVi = lang.startsWith('vi');
      if (!isVi) return 0;
      let score = 100;
      if (/natural|neural|online/.test(name)) score += 60;
      if (/hoaimy|namminh|google|linh|\ban\b/.test(name)) score += 35;
      if (!v.localService) score += 10;
      return score;
    };
    const loadVoices = () => {
      const voices = synth.getVoices() || [];
      const sorted = [...voices].sort((a, b) => {
        const diff = scoreVoice(b) - scoreVoice(a);
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name);
      });
      setTtsVoices(sorted);
      setSelectedVoiceURI((cur) => {
        if (cur && sorted.some((v) => v.voiceURI === cur)) return cur;
        return sorted[0]?.voiceURI || '';
      });
    };
    loadVoices();
    synth.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      synth.removeEventListener?.('voiceschanged', loadVoices);
      ttsSessionRef.current += 1;
      try {
        synth.cancel();
      } catch {
        // ignore
      }
    };
  }, []);

  const speakParagraphAt = useCallback(
    (paraIdx: number, paragraphs: string[]) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setTtsError('Trình duyệt hiện tại không hỗ trợ Web Speech API để đọc truyện.');
        setTtsStatus('idle');
        return;
      }

      if (ttsSleepDeadline && Date.now() >= ttsSleepDeadline) {
        stopTts();
        setTtsSleepMode('off');
        setTtsSleepDeadline(null);
        setStatusMsg('Đã hết thời gian hẹn giờ tắt nghe truyện.');
        return;
      }

      const synth = window.speechSynthesis;
      ttsSessionRef.current += 1;
      const sessionId = ttsSessionRef.current;
      try {
        synth.cancel();
      } catch {
        // ignore
      }

      if (paraIdx < 0 || paraIdx >= paragraphs.length) {
        if (ttsSleepMode === 'chapter_end') {
          setTtsStatus('idle');
          setActiveTtsParaIdx(null);
          setTtsSleepMode('off');
          setTtsSleepDeadline(null);
          setStatusMsg('Đã đọc xong chương và tự dừng theo hẹn giờ.');
          return;
        }
        if (ttsAutoNextChapter && nextChapter && novel) {
          ttsAutoContinueRef.current = true;
          onSelectChapter(novel.id, nextChapter.id);
          return;
        }
        setTtsStatus('idle');
        setActiveTtsParaIdx(null);
        return;
      }

      const text = paragraphs[paraIdx];
      if (!text.trim()) {
        speakParagraphAt(paraIdx + 1, paragraphs);
        return;
      }

      setTtsError(null);
      const utterance = new SpeechSynthesisUtterance(text);
      const chosenVoice =
        ttsVoices.find((v) => v.voiceURI === selectedVoiceURI) ||
        ttsVoices.find((v) => v.lang.toLowerCase().startsWith('vi'));
      if (chosenVoice) {
        utterance.voice = chosenVoice;
        utterance.lang = chosenVoice.lang;
      } else {
        utterance.lang = 'vi-VN';
      }
      utterance.rate = ttsRate;

      utterance.onend = () => {
        if (ttsSessionRef.current !== sessionId) return;
        speakParagraphAt(paraIdx + 1, paragraphs);
      };
      utterance.onerror = (ev) => {
        if (ttsSessionRef.current !== sessionId) return;
        if (ev.error === 'interrupted' || ev.error === 'canceled') return;
        setTtsStatus('idle');
        setActiveTtsParaIdx(null);
        setTtsError('Không thể phát giọng đọc cho đoạn này.');
      };

      setActiveTtsParaIdx(paraIdx);
      setTtsStatus('playing');
      const el = articleRef.current?.querySelector(`[data-para-index="${paraIdx}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      synth.speak(utterance);
    },
    [
      nextChapter,
      novel,
      onSelectChapter,
      selectedVoiceURI,
      stopTts,
      ttsAutoNextChapter,
      ttsRate,
      ttsSleepDeadline,
      ttsSleepMode,
      ttsVoices,
    ]
  );

  // Scroll to cross-chapter search target when chapter opens
  useEffect(() => {
    if (!chapter || !pendingJumpRef.current) return;
    if (pendingJumpRef.current.chapterId !== chapter.id) return;
    const { paraIdx } = pendingJumpRef.current;
    pendingJumpRef.current = null;
    const timer = window.setTimeout(() => {
      const el = articleRef.current?.querySelector(`[data-para-index="${paraIdx}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 100);
    return () => window.clearTimeout(timer);
  }, [chapter, viewMode]);

  // Stop TTS or auto-continue to paragraph 0 when chapter changes
  useEffect(() => {
    if (!chapter) return;
    if (ttsAutoContinueRef.current) {
      ttsAutoContinueRef.current = false;
      const timer = window.setTimeout(() => {
        if (translatedParagraphs.length > 0) {
          speakParagraphAt(0, translatedParagraphs);
        } else {
          setTtsStatus('idle');
          setActiveTtsParaIdx(null);
        }
      }, 150);
      return () => window.clearTimeout(timer);
    }
    stopTts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter?.id]);

  // Record read chapter & check saved scroll progress when chapter changes
  useEffect(() => {
    if (!novel || !chapter) return;
    setEditingParaIdx(null);
    setNoteComposerParaIdx(null);
    setActiveParaIdx(null);
    setInspectedHanzi(null);
    setStatusMsg(null);
    setErrorMsg(null);

    const savedPct = progressMap[novel.id]?.scrollByChapter?.[chapter.id] || 0;
    const savedPara = progressMap[novel.id]?.paraByChapter?.[chapter.id];
    const hasValidPara = typeof savedPara === 'number' && savedPara > 0;
    if (savedPct >= 5 && savedPct <= 92) {
      setResumePromptPct(Math.round(savedPct));
      setResumePromptParaIdx(hasValidPara ? savedPara : null);
    } else if (hasValidPara && savedPct < 93) {
      setResumePromptPct(Math.round(savedPct));
      setResumePromptParaIdx(savedPara);
    } else {
      setResumePromptPct(null);
      setResumePromptParaIdx(null);
    }

    setProgressMap((prev) => {
      const existing = prev[novel.id] || {
        novelId: novel.id,
        lastChapterId: chapter.id,
        scrollByChapter: {},
        readChapterIds: [],
        bookmarks: [],
        updatedAt: Date.now(),
      };
      const alreadyRead = existing.readChapterIds.includes(chapter.id);
      if (existing.lastChapterId === chapter.id && alreadyRead) return prev;
      return {
        ...prev,
        [novel.id]: {
          ...existing,
          lastChapterId: chapter.id,
          readChapterIds: alreadyRead
            ? existing.readChapterIds
            : [...existing.readChapterIds, chapter.id],
          updatedAt: Date.now(),
        },
      };
    });

    const scrollToSheet = () => {
      if (settings.zenMode && zenScrollRef.current) {
        zenScrollRef.current.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }
      const sheet = chapterSheetRef.current;
      if (!sheet) {
        window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }
      const stickyHeader = document.querySelector('header.sticky');
      const headerHeight = stickyHeader
        ? Math.round(stickyHeader.getBoundingClientRect().height)
        : 64;
      const targetTop = Math.max(
        0,
        Math.round(sheet.getBoundingClientRect().top + window.scrollY - headerHeight - 8)
      );
      window.scrollTo({ top: targetTop, behavior: 'auto' });
    };

    scrollToSheet();
    const rafId = window.requestAnimationFrame(scrollToSheet);
    setScrollPercent(0);

    if (autoScrollContinueNextRef.current) {
      autoScrollContinueNextRef.current = false;
      autoScrollCarryRef.current = 0;
    } else {
      setAutoScrollActive(false);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novel?.id, chapter?.id]);

  // Keep auto-scroll refs synced with live slider/toggle settings
  useEffect(() => {
    autoScrollSpeedRef.current = clampAutoScrollSpeed(settings.autoScrollSpeed);
    autoScrollAutoNextRef.current = Boolean(settings.autoScrollAutoNextChapter);
  }, [settings.autoScrollSpeed, settings.autoScrollAutoNextChapter]);

  // Sub-pixel smooth auto-scroll loop using requestAnimationFrame
  const isAutoScrollBlocked =
    isSettingsOpen ||
    isChaptersOpen ||
    isBookmarksOpen ||
    isSearchOpen ||
    Boolean(pendingDiff) ||
    coverLightboxIdx !== null ||
    editingParaIdx !== null ||
    noteComposerParaIdx !== null;

  useEffect(() => {
    if (!autoScrollActive || isAutoScrollBlocked || !novel || !chapter) return;

    let rafId = 0;
    let nextChapterTimer: number | null = null;
    let lastTime: number | null = null;
    autoScrollCarryRef.current = 0;

    const tick = (now: number) => {
      if (lastTime !== null) {
        const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
        autoScrollCarryRef.current += autoScrollSpeedRef.current * dt;
        const wholePx = Math.floor(autoScrollCarryRef.current);

        if (wholePx >= 1) {
          autoScrollCarryRef.current -= wholePx;
          if (settings.zenMode && zenScrollRef.current) {
            zenScrollRef.current.scrollTop += wholePx;
          } else {
            window.scrollBy({ top: wholePx, behavior: 'auto' });
          }
        }
      }
      lastTime = now;

      let remaining = 0;
      if (settings.zenMode && zenScrollRef.current) {
        const el = zenScrollRef.current;
        remaining = el.scrollHeight - (el.scrollTop + el.clientHeight);
      } else {
        const doc = document.documentElement;
        remaining = doc.scrollHeight - (window.scrollY + window.innerHeight);
      }

      if (remaining <= 2) {
        if (autoScrollAutoNextRef.current && nextChapter && novel) {
          autoScrollContinueNextRef.current = true;
          nextChapterTimer = window.setTimeout(() => {
            onSelectChapter(novel.id, nextChapter.id);
          }, 1100);
          return;
        }
        setAutoScrollActive(false);
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (nextChapterTimer !== null) window.clearTimeout(nextChapterTimer);
    };
  }, [
    autoScrollActive,
    isAutoScrollBlocked,
    settings.zenMode,
    novel,
    chapter,
    nextChapter,
    onSelectChapter,
  ]);

  // Track real scroll progress & exact top-visible paragraph index within article
  useEffect(() => {
    if (!novel || !chapter) return;

    let rafId = 0;

    const findTopVisibleParaIdx = (): number | null => {
      const container = articleRef.current;
      if (!container) return null;
      const nodes = container.querySelectorAll<HTMLElement>('[data-para-index]');
      if (nodes.length === 0) return null;

      let thresholdTop = 80;
      if (settings.zenMode && zenScrollRef.current) {
        thresholdTop = zenScrollRef.current.getBoundingClientRect().top + 24;
      } else {
        const stickyHeader = document.querySelector('header.sticky');
        if (stickyHeader) {
          thresholdTop = stickyHeader.getBoundingClientRect().bottom + 12;
        }
      }

      // Binary search for the first paragraph whose bottom is past thresholdTop
      let low = 0;
      let high = nodes.length - 1;
      let best = 0;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const rect = nodes[mid].getBoundingClientRect();
        if (rect.bottom >= thresholdTop) {
          best = mid;
          high = mid - 1;
        } else {
          low = mid + 1;
        }
      }
      const attr = nodes[best]?.getAttribute('data-para-index');
      const parsed = attr !== null ? Number(attr) : NaN;
      return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
    };

    const computeScroll = () => {
      let pct = 0;
      if (settings.zenMode && zenScrollRef.current) {
        const el = zenScrollRef.current;
        const max = el.scrollHeight - el.clientHeight;
        pct = max > 0 ? Math.min(100, Math.max(0, (el.scrollTop / max) * 100)) : 0;
      } else {
        const doc = document.documentElement;
        const max = doc.scrollHeight - window.innerHeight;
        pct = max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0;
      }
      setScrollPercent(pct);

      const topParaIdx = findTopVisibleParaIdx();

      setProgressMap((prev) => {
        const cur = prev[novel.id] || {
          novelId: novel.id,
          lastChapterId: chapter.id,
          scrollByChapter: {},
          paraByChapter: {},
          readChapterIds: [chapter.id],
          bookmarks: [],
          updatedAt: Date.now(),
        };
        const prevSavedPct = cur.scrollByChapter[chapter.id] || 0;
        const prevSavedPara = cur.paraByChapter?.[chapter.id];
        const pctChanged = Math.abs(prevSavedPct - pct) >= 2;
        const paraChanged = topParaIdx !== null && topParaIdx !== prevSavedPara;
        if (!pctChanged && !paraChanged) return prev;
        return {
          ...prev,
          [novel.id]: {
            ...cur,
            scrollByChapter: pctChanged
              ? { ...cur.scrollByChapter, [chapter.id]: Math.round(pct) }
              : cur.scrollByChapter,
            paraByChapter:
              topParaIdx !== null
                ? { ...(cur.paraByChapter || {}), [chapter.id]: topParaIdx }
                : cur.paraByChapter,
            updatedAt: Date.now(),
          },
        };
      });
    };

    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        computeScroll();
      });
    };

    const target: Window | HTMLDivElement =
      settings.zenMode && zenScrollRef.current ? zenScrollRef.current : window;
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      target.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [novel, chapter, settings.zenMode]);

  const handlePaginatedProgress = useCallback(
    (pct: number, firstParaIdx: number | null) => {
      if (!novel || !chapter) return;
      setScrollPercent(pct);
      setProgressMap((prev) => {
        const cur = prev[novel.id] || {
          novelId: novel.id,
          lastChapterId: chapter.id,
          scrollByChapter: {},
          paraByChapter: {},
          readChapterIds: [chapter.id],
          bookmarks: [],
          updatedAt: Date.now(),
        };
        const prevSavedPct = cur.scrollByChapter[chapter.id] || 0;
        const prevSavedPara = cur.paraByChapter?.[chapter.id];
        const pctChanged = Math.abs(prevSavedPct - pct) >= 1;
        const paraChanged = firstParaIdx !== null && firstParaIdx !== prevSavedPara;
        if (!pctChanged && !paraChanged) return prev;
        return {
          ...prev,
          [novel.id]: {
            ...cur,
            scrollByChapter: pctChanged
              ? { ...cur.scrollByChapter, [chapter.id]: Math.round(pct) }
              : cur.scrollByChapter,
            paraByChapter:
              firstParaIdx !== null
                ? { ...(cur.paraByChapter || {}), [chapter.id]: firstParaIdx }
                : cur.paraByChapter,
            updatedAt: Date.now(),
          },
        };
      });
    },
    [novel, chapter]
  );

  const handlePaginatedPrevChapter = useCallback(() => {
    if (!prevChapter || !novel) return;
    pendingChapterEdgeRef.current = 'last';
    onSelectChapter(novel.id, prevChapter.id);
  }, [prevChapter, novel, onSelectChapter]);

  const handlePaginatedNextChapter = useCallback(() => {
    if (!nextChapter || !novel) return;
    pendingChapterEdgeRef.current = 'first';
    onSelectChapter(novel.id, nextChapter.id);
  }, [nextChapter, novel, onSelectChapter]);

  // Reset backward-edge marker once the target chapter has mounted & consumed it
  useEffect(() => {
    if (!chapter?.id) return;
    pendingChapterEdgeRef.current = 'first';
  }, [chapter?.id]);

  // Pause continuous auto-scroll automatically when switching to 1-page / 2-page book mode
  useEffect(() => {
    if (isPaginated && autoScrollActive) {
      setAutoScrollActive(false);
    }
  }, [isPaginated, autoScrollActive]);

  const toggleZenMode = useCallback(() => {
    setSettings((prev) => {
      const nextZen = !prev.zenMode;
      try {
        if (nextZen && document.documentElement.requestFullscreen) {
          document.documentElement.requestFullscreen().catch(() => {});
        } else if (!nextZen && document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
      } catch {
        // Ignore iframe fullscreen restrictions seamlessly
      }
      return { ...prev, zenMode: nextZen };
    });
  }, []);

  const handleToggleAutoScrollBar = useCallback(() => {
    setShowAutoScrollBar((currentlyShown) => {
      if (!currentlyShown) {
        setAutoScrollActive(true);
        return true;
      }
      setAutoScrollActive(false);
      return false;
    });
  }, []);

  // Keyboard shortcuts for chapter reading ergonomics
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === 'h' || e.key === 'H')) {
        if (isAdmin && onBatchUpdateChapters && novel) {
          e.preventDefault();
          openFindReplaceModal(lookupTermRef.current || '');
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        if (isFindReplaceOpen) setIsFindReplaceOpen(false);
        else if (pendingDiff) setPendingDiff(null);
        else if (isSearchOpen) setIsSearchOpen(false);
        else if (isSettingsOpen) setIsSettingsOpen(false);
        else if (isChaptersOpen) setIsChaptersOpen(false);
        else if (isBookmarksOpen) setIsBookmarksOpen(false);
        else if (activeParaIdx !== null && editingParaIdx === null && noteComposerParaIdx === null) {
          setActiveParaIdx(null);
        } else if (settings.zenMode) toggleZenMode();
        else if (showAutoScrollBar || autoScrollActive) {
          setAutoScrollActive(false);
          setShowAutoScrollBar(false);
        }
        return;
      }
      if (isSettingsOpen || isChaptersOpen || isBookmarksOpen || isSearchOpen || isFindReplaceOpen || pendingDiff) return;

      if (e.key === '/' && novel) {
        e.preventDefault();
        setIsSearchOpen(true);
      } else if (e.key === 'ArrowLeft') {
        if (isPaginated) {
          e.preventDefault();
          paginatedRef.current?.prevPage();
        } else if (prevChapter && novel) {
          e.preventDefault();
          onSelectChapter(novel.id, prevChapter.id);
        }
      } else if (e.key === 'ArrowRight') {
        if (isPaginated) {
          e.preventDefault();
          paginatedRef.current?.nextPage();
        } else if (nextChapter && novel) {
          e.preventDefault();
          onSelectChapter(novel.id, nextChapter.id);
        }
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        handleToggleAutoScrollBar();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleZenMode();
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        setIsSettingsOpen((v) => !v);
      } else if (e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        setIsChaptersOpen((v) => !v);
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        setIsBookmarksOpen((v) => !v);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        setActiveParaIdx(null);
        setViewMode((cur) =>
          cur === 'translated' ? 'bilingual' : cur === 'bilingual' ? 'raw' : 'translated'
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isSettingsOpen,
    isChaptersOpen,
    isBookmarksOpen,
    isSearchOpen,
    pendingDiff,
    activeParaIdx,
    editingParaIdx,
    noteComposerParaIdx,
    settings.zenMode,
    isPaginated,
    showAutoScrollBar,
    autoScrollActive,
    prevChapter,
    nextChapter,
    novel,
    onSelectChapter,
    toggleZenMode,
    handleToggleAutoScrollBar,
  ]);

  if (!novel || !chapter) {
    const waitingForToc = Boolean(novel && (novel.chapterCount ?? 0) > 0);
    return (
      <div className="mx-auto max-w-2xl px-6 py-20 text-center space-y-4">
        {waitingForToc ? (
          <div className="space-y-4 max-w-lg mx-auto">
            <div className="inline-flex items-center gap-2 text-sm text-[#78716C]">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Đang tải mục lục &ldquo;{novel?.title}&rdquo;...</span>
            </div>
            <div className="space-y-3 animate-pulse pt-4">
              <div className="h-5 rounded bg-black/10 dark:bg-white/10 w-3/4 mx-auto" />
              <div className="h-3.5 rounded bg-black/8 dark:bg-white/8 w-full" />
              <div className="h-3.5 rounded bg-black/8 dark:bg-white/8 w-5/6 mx-auto" />
            </div>
          </div>
        ) : (
          <p className="font-display text-2xl text-[var(--ink)]">
            Chưa có chương truyện nào được chọn.
          </p>
        )}
      </div>
    );
  }

  const chapterBookmarks = (novelProgress?.bookmarks || []).filter(
    (b) => b.chapterId === chapter.id
  );

  const scrollToTop = () => {
    if (settings.zenMode && zenScrollRef.current) {
      zenScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const sheet = chapterSheetRef.current;
    if (!sheet) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const stickyHeader = document.querySelector('header.sticky');
    const headerHeight = stickyHeader
      ? Math.round(stickyHeader.getBoundingClientRect().height)
      : 64;
    const targetTop = Math.max(
      0,
      Math.round(sheet.getBoundingClientRect().top + window.scrollY - headerHeight - 8)
    );
    window.scrollTo({ top: targetTop, behavior: 'smooth' });
  };

  const scrollToPercent = (pct: number) => {
    if (settings.zenMode && zenScrollRef.current) {
      const el = zenScrollRef.current;
      const max = el.scrollHeight - el.clientHeight;
      el.scrollTo({ top: (max * pct) / 100, behavior: 'smooth' });
    } else {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo({ top: (max * pct) / 100, behavior: 'smooth' });
    }
    setResumePromptPct(null);
    setResumePromptParaIdx(null);
  };

  const scrollToResumePosition = () => {
    if (isPaginated && resumePromptParaIdx !== null) {
      paginatedRef.current?.goToParagraph(resumePromptParaIdx);
      setResumePromptPct(null);
      setResumePromptParaIdx(null);
      return;
    }
    if (resumePromptParaIdx !== null) {
      const paraEl = articleRef.current?.querySelector<HTMLElement>(
        `[data-para-index="${resumePromptParaIdx}"]`
      );
      if (paraEl) {
        if (settings.zenMode && zenScrollRef.current) {
          const containerRect = zenScrollRef.current.getBoundingClientRect();
          const paraRect = paraEl.getBoundingClientRect();
          const target =
            zenScrollRef.current.scrollTop + (paraRect.top - containerRect.top) - 24;
          zenScrollRef.current.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
        } else {
          const stickyHeader = document.querySelector('header.sticky');
          const headerHeight = stickyHeader
            ? Math.round(stickyHeader.getBoundingClientRect().height)
            : 64;
          const target =
            paraEl.getBoundingClientRect().top + window.scrollY - headerHeight - 16;
          window.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
        }
        setResumePromptPct(null);
        setResumePromptParaIdx(null);
        return;
      }
    }
    if (resumePromptPct !== null) {
      scrollToPercent(resumePromptPct);
    }
  };

  const scrollToParagraph = (idx: number) => {
    const el = articleRef.current?.querySelector(`[data-para-index="${idx}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const toggleParagraphBookmark = (paraIdx: number, text: string) => {
    setProgressMap((prev) => {
      const cur = prev[novel.id] || {
        novelId: novel.id,
        lastChapterId: chapter.id,
        scrollByChapter: {},
        readChapterIds: [chapter.id],
        bookmarks: [],
        updatedAt: Date.now(),
      };
      const existing = cur.bookmarks.find(
        (b) => b.chapterId === chapter.id && b.paragraphIndex === paraIdx
      );
      const nextBookmarks: ReadingBookmark[] = existing
        ? cur.bookmarks.filter((b) => b.id !== existing.id)
        : [
            {
              id: `bm-${Date.now()}-${paraIdx}`,
              chapterId: chapter.id,
              paragraphIndex: paraIdx,
              excerpt: text.slice(0, 220),
              category: 'Tình tiết đắt giá',
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
            ...cur.bookmarks,
          ];
      return {
        ...prev,
        [novel.id]: {
          ...cur,
          bookmarks: nextBookmarks,
          updatedAt: Date.now(),
        },
      };
    });
  };

  const openNoteComposer = (paraIdx: number, defaultText: string) => {
    const existing = chapterBookmarks.find((b) => b.paragraphIndex === paraIdx);
    setNoteComposerParaIdx(paraIdx);
    setNoteDraftExcerpt(existing?.excerpt || defaultText);
    setNoteDraftText(existing?.note || '');
    setNoteDraftCategory(existing?.category || 'Tình tiết đắt giá');
  };

  const handleSaveBookmarkWithNote = (paraIdx: number, fallbackText: string) => {
    const excerptToSave = (noteDraftExcerpt.trim() || fallbackText).slice(0, 500);
    const noteToSave = noteDraftText.trim();
    const now = Date.now();

    setProgressMap((prev) => {
      const cur = prev[novel.id] || {
        novelId: novel.id,
        lastChapterId: chapter.id,
        scrollByChapter: {},
        readChapterIds: [chapter.id],
        bookmarks: [],
        updatedAt: now,
      };
      const existing = cur.bookmarks.find(
        (b) => b.chapterId === chapter.id && b.paragraphIndex === paraIdx
      );
      const nextBookmarks: ReadingBookmark[] = existing
        ? cur.bookmarks.map((b) =>
            b.id === existing.id
              ? {
                  ...b,
                  excerpt: excerptToSave,
                  note: noteToSave,
                  category: noteDraftCategory,
                  updatedAt: now,
                }
              : b
          )
        : [
            {
              id: `bm-${now}-${paraIdx}`,
              chapterId: chapter.id,
              paragraphIndex: paraIdx,
              excerpt: excerptToSave,
              note: noteToSave,
              category: noteDraftCategory,
              createdAt: now,
              updatedAt: now,
            },
            ...cur.bookmarks,
          ];

      return {
        ...prev,
        [novel.id]: {
          ...cur,
          bookmarks: nextBookmarks,
          updatedAt: now,
        },
      };
    });
    setNoteComposerParaIdx(null);
  };

  const handleUpdateBookmarkById = (
    bookmarkId: string,
    patch: { excerpt: string; note: string; category: BookmarkCategory }
  ) => {
    setProgressMap((prev) => {
      const cur = prev[novel.id];
      if (!cur) return prev;
      const now = Date.now();
      return {
        ...prev,
        [novel.id]: {
          ...cur,
          bookmarks: cur.bookmarks.map((b) =>
            b.id === bookmarkId
              ? {
                  ...b,
                  excerpt: patch.excerpt || b.excerpt,
                  note: patch.note,
                  category: patch.category,
                  updatedAt: now,
                }
              : b
          ),
          updatedAt: now,
        },
      };
    });
  };

  const handleDeleteBookmark = (bmId: string) => {
    setProgressMap((prev) => {
      const cur = prev[novel.id];
      if (!cur) return prev;
      return {
        ...prev,
        [novel.id]: {
          ...cur,
          bookmarks: cur.bookmarks.filter((b) => b.id !== bmId),
          updatedAt: Date.now(),
        },
      };
    });
    setNoteComposerParaIdx(null);
  };

  const handleSaveParagraphEdit = (paraIdx: number) => {
    if (!isAdmin) return;
    const nextParas = [...translatedParagraphs];
    const trimmed = editingDraft.trim();
    if (!trimmed) {
      nextParas.splice(paraIdx, 1);
    } else {
      nextParas[paraIdx] = trimmed;
    }
    onUpdateChapterTranslation(novel.id, chapter.id, nextParas.join('\n\n'));
    setEditingParaIdx(null);
    setInspectedHanzi(null);
  };

  const handleAIRepairParagraph = async (paraIdx: number) => {
    if (!isAdmin) return;
    const target = translatedParagraphs[paraIdx];
    if (!target) return;
    setRepairingParaIdx(paraIdx);
    setErrorMsg(null);
    try {
      const { systemInstruction, prompt } = buildContextualParagraphRepairPrompt({
        prevParagraph: translatedParagraphs[paraIdx - 1] || '',
        targetParagraph: stripParentheticalHanziNotes(target),
        nextParagraph: translatedParagraphs[paraIdx + 1] || '',
        glossary: scopedGlossary,
      });
      const res = await runAICompletion(prompt, systemInstruction, aiConfig, onKeyAttempts);
      const cleaned = stripParentheticalHanziNotes(res.text.trim()).trim();
      if (!cleaned) throw new Error('Model AI trả về đoạn rỗng.');
      if (confirmDiffBeforeOverwrite && target.trim() && cleaned !== target.trim()) {
        setPendingDiff({
          kind: 'paragraph',
          paraIdx,
          oldText: target,
          newText: cleaned,
          metaLabel: `Đoạn ${paraIdx + 1} · ${res.provider.toUpperCase()} (${res.model})`,
        });
      } else {
        const nextParas = [...translatedParagraphs];
        nextParas[paraIdx] = cleaned;
        onUpdateChapterTranslation(novel.id, chapter.id, nextParas.join('\n\n'));
        setInspectedHanzi(null);
        setStatusMsg(`Đã hiệu đính đoạn ${paraIdx + 1} bằng ${res.provider.toUpperCase()}.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể sửa đoạn bằng AI.');
    } finally {
      setRepairingParaIdx(null);
    }
  };

  const handleApplyGlossaryInline = (paraIdx: number, hanzi: string, vietnamese: string) => {
    if (!isAdmin) return;
    const nextParas = [...translatedParagraphs];
    nextParas[paraIdx] = nextParas[paraIdx].split(hanzi).join(vietnamese);
    onUpdateChapterTranslation(novel.id, chapter.id, nextParas.join('\n\n'));
    setInspectedHanzi(null);
  };

  const handleStyleChange = (nextStyle: TranslationStyle) => {
    setStyle(nextStyle);
    if (!novel?.id) return;
    const all = loadAllNovelProfiles();
    const updated: NovelTranslationProfile = {
      ...getNovelProfile(all, novel.id),
      style: nextStyle,
    };
    all[novel.id] = updated;
    saveAllNovelProfiles(all);
    setNovelProfile(updated);
  };

  const handleCancelTranslateChapter = () => {
    translateAbortRef.current?.abort();
    translateAbortRef.current = null;
    setStatusMsg('Đã hủy dịch chương.');
  };

  const handleTranslateChapter = async () => {
    if (!hasTranslatePerm) return;
    if (!chapter.rawText.trim()) {
      setErrorMsg('Chương này chưa có văn bản tiếng Trung gốc (Raw) để dịch.');
      return;
    }
    translateAbortRef.current?.abort();
    const controller = new AbortController();
    translateAbortRef.current = controller;
    setTranslating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const currentProfile: NovelTranslationProfile = {
        ...getNovelProfile(loadAllNovelProfiles(), novel.id),
        style,
      };
      const refSample = resolveReferenceStyleSample(novels, currentProfile);
      const shouldTranslateTitle = hasNonVietnameseChapterTitle(chapter.title);
      const shouldTranslateNovelTitle =
        Boolean(onUpdateNovelTitle) && needsNovelTitleTranslation(novel);

      const novelTitleTask = shouldTranslateNovelTitle
        ? (async () => {
            try {
              const validZh =
                novel.chineseTitle &&
                hasCjkChars(novel.chineseTitle) &&
                !isChapterTitleLike(novel.chineseTitle)
                  ? novel.chineseTitle.trim()
                  : '';
              const sourceZh =
                validZh ||
                (hasCjkChars(novel.title) && !isChapterTitleLike(novel.title) ? novel.title : '');
              const ntPrompt = buildNovelTitleTranslationPrompt({
                chineseTitle: sourceZh,
                currentTitle: novel.title,
                novelSlug: novel.novelSlug,
                synopsis: novel.synopsis,
                glossary: scopedGlossary,
              });
              const ntRes = await runAICompletion(
                ntPrompt.prompt,
                ntPrompt.systemInstruction,
                aiConfig,
                onKeyAttempts,
                { signal: controller.signal }
              );
              const cleanedNovelTitle = normalizeTranslatedNovelTitle(ntRes.text);
              if (
                cleanedNovelTitle &&
                !hasCjkChars(cleanedNovelTitle) &&
                !isChapterTitleLike(cleanedNovelTitle)
              ) {
                const preservedZh = validZh
                  ? validZh
                  : hasCjkChars(novel.title) && !isChapterTitleLike(novel.title)
                  ? novel.title
                  : '';
                onUpdateNovelTitle?.(novel.id, cleanedNovelTitle, preservedZh);
                return cleanedNovelTitle;
              }
            } catch {
              // Non-fatal: never block chapter translation if novel title call fails
            }
            return null;
          })()
        : Promise.resolve<string | null>(null);

      const activeProvider = aiConfig.primarySlot?.provider || aiConfig.activeProvider;
      const isIndexTranslate = activeProvider === 'index_translate';
      const idxCfg = normalizeIndexTranslateConfig(aiConfig.indexTranslate);
      const maxSplitDepth = isIndexTranslate ? (idxCfg.maxSplitDepth ?? 1) : 2;
      const indexContextChars = idxCfg.contextChars ?? 320;
      const indexConcurrency = Math.max(1, Math.min(8, idxCfg.maxConcurrency ?? 3));
      const indexChunkSize = resolveEffectiveIndexTranslateChunkChars(
        idxCfg.baseUrl,
        idxCfg.chunkChars,
        idxCfg.unlockSafetyCap
      );
      const chunks = isIndexTranslate
        ? splitRawIntoChunks(chapter.rawText, indexChunkSize)
        : [chapter.rawText.trim()];

      const translateReaderChunk = async (
        chunkText: string,
        contextTail: string,
        isFirstChunk: boolean,
        depth = 0
      ): Promise<{ body: string; title?: string; provider: string; model: string }> => {
        if (controller.signal.aborted) {
          throw new DOMException('Đã hủy dịch.', 'AbortError');
        }
        const useCompact = isIndexTranslate || depth > 0;
        const { systemInstruction, prompt } =
          isIndexTranslate && idxCfg.promptFormat === 'inst_trans'
            ? buildInstTransTranslationPrompt({
                rawText: chunkText,
                glossary: scopedGlossary,
                previousContext: contextTail || undefined,
                chapterTitle: isFirstChunk ? chapter.title : undefined,
                chapterNumber: isFirstChunk ? chapter.number : undefined,
                translateChapterTitle: isFirstChunk && shouldTranslateTitle,
                hanVietLevel: currentProfile.hanVietLevel,
                pronounMode: currentProfile.pronounMode,
                maxLeftoverHanzi: idxCfg.maxLeftoverHanzi ?? 0,
              })
            : buildXianxiaTranslationPrompt(chunkText, scopedGlossary, style, {
                chapterTitle: isFirstChunk ? chapter.title : undefined,
                chapterNumber: isFirstChunk ? chapter.number : undefined,
                translateChapterTitle: isFirstChunk && shouldTranslateTitle,
                previousContext: contextTail || undefined,
                pronounMode: currentProfile.pronounMode,
                hanVietLevel: currentProfile.hanVietLevel,
                pacingMode: currentProfile.pacingMode,
                characterVoices: currentProfile.characterVoices,
                customRules: currentProfile.customRules,
                referenceNovelTitle: refSample?.novelTitle,
                referenceTranslatedSample: refSample?.translatedSample,
                referenceRawSample: refSample?.rawSample,
                compactMode: useCompact,
              });

        try {
          const chunkRes = await runAICompletion(
            prompt,
            systemInstruction,
            aiConfig,
            onKeyAttempts,
            { signal: controller.signal }
          );
          let out = chunkRes.text.trim();
          let title: string | undefined;
          if (isFirstChunk && shouldTranslateTitle) {
            const extracted = extractTranslatedChapterTitle(out, chapter.number);
            out = extracted.body;
            if (extracted.title) {
              title = extracted.title;
            }
          }
          return {
            body: out,
            title,
            provider: chunkRes.provider,
            model: chunkRes.model,
          };
        } catch (err) {
          if (controller.signal.aborted || isAbortError(err)) {
            throw err;
          }
          if (depth < maxSplitDepth && isTimeoutError(err)) {
            const halves = splitTextForAdaptiveRetry(chunkText);
            if (halves) {
              setStatusMsg(
                depth === 0
                  ? 'Máy chủ chậm (504) — đang tự chia đôi đoạn để dịch tiếp...'
                  : 'Đang chia nhỏ hơn nữa để tránh hết thời gian chờ...'
              );
              const subBodies: string[] = [];
              let subTail = contextTail;
              let firstTitle: string | undefined;
              let lastProvider: string = activeProvider;
              let lastModel = aiConfig.primarySlot?.model || '';
              for (let sIdx = 0; sIdx < halves.length; sIdx++) {
                const sub = await translateReaderChunk(
                  halves[sIdx],
                  subTail,
                  isFirstChunk && sIdx === 0,
                  depth + 1
                );
                if (sub.title && !firstTitle) firstTitle = sub.title;
                if (sub.body.trim()) {
                  subBodies.push(sub.body.trim());
                  subTail = sub.body.trim().slice(-320);
                }
                lastProvider = sub.provider;
                lastModel = sub.model;
              }
              return {
                body: subBodies.join('\n\n'),
                title: firstTitle,
                provider: lastProvider,
                model: lastModel,
              };
            }
          }
          throw err;
        }
      };

      const translatedParts = new Array<string>(chunks.length).fill('');
      let translatedChapterTitle: string | undefined;
      let usedProvider: string = activeProvider;
      let usedModel = aiConfig.primarySlot?.model || '';

      if (isIndexTranslate && chunks.length > 1) {
        const laneCount = Math.min(indexConcurrency, chunks.length);
        let cursor = 0;
        let completedChunks = 0;
        setStatusMsg(`Đang dịch song song (0/${chunks.length} đoạn · ${laneCount} luồng)...`);

        const runParallelLane = async () => {
          while (!controller.signal.aborted) {
            const cIdx = cursor++;
            if (cIdx >= chunks.length) break;
            const rawPrevContext =
              cIdx > 0 && indexContextChars > 0
                ? `[Cuối đoạn trước để nối mạch câu]:\n${chunks[cIdx - 1].slice(-indexContextChars)}`
                : '';
            const chunkOut = await translateReaderChunk(chunks[cIdx], rawPrevContext, cIdx === 0);
            if (cIdx === 0 && chunkOut.title) {
              translatedChapterTitle = chunkOut.title;
            }
            if (chunkOut.body.trim()) {
              translatedParts[cIdx] = chunkOut.body.trim();
            }
            usedProvider = chunkOut.provider;
            usedModel = chunkOut.model;
            completedChunks += 1;
            if (!controller.signal.aborted) {
              setStatusMsg(
                `Đang dịch song song (${completedChunks}/${chunks.length} đoạn · ${laneCount} luồng)...`
              );
            }
          }
        };

        try {
          await Promise.all(Array.from({ length: laneCount }, () => runParallelLane()));
        } catch (laneErr) {
          if (!controller.signal.aborted) {
            controller.abort();
            throw laneErr;
          }
        }
        if (controller.signal.aborted) {
          throw new DOMException('Đã hủy dịch.', 'AbortError');
        }
      } else {
        let contextTail = '';
        for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
          if (controller.signal.aborted) {
            throw new DOMException('Đã hủy dịch.', 'AbortError');
          }
          if (chunks.length > 1) {
            setStatusMsg(`Đang dịch đoạn ${cIdx + 1}/${chunks.length}...`);
          }
          const chunkOut = await translateReaderChunk(chunks[cIdx], contextTail, cIdx === 0);
          if (cIdx === 0 && chunkOut.title) {
            translatedChapterTitle = chunkOut.title;
          }
          if (chunkOut.body.trim()) {
            translatedParts[cIdx] = chunkOut.body.trim();
            contextTail = chunkOut.body.trim().slice(-320);
          }
          usedProvider = chunkOut.provider;
          usedModel = chunkOut.model;
        }
      }

      const nextText = translatedParts.filter(Boolean).join('\n\n').trim();
      if (!nextText) {
        throw new Error('Model AI trả về nội dung rỗng.');
      }

      if (shouldTranslateTitle && !translatedChapterTitle && !controller.signal.aborted) {
        try {
          const ctPrompt = buildChapterTitleTranslationPrompt({
            chapterNumber: chapter.number,
            rawTitle: chapter.title,
            glossary: scopedGlossary,
          });
          const ctRes = await runAICompletion(
            ctPrompt.prompt,
            ctPrompt.systemInstruction,
            aiConfig,
            onKeyAttempts,
            { signal: controller.signal }
          );
          const fallbackTitle = normalizeTranslatedChapterTitle(ctRes.text, chapter.number);
          if (fallbackTitle && !hasCjkChars(fallbackTitle)) {
            translatedChapterTitle = fallbackTitle;
          }
        } catch {
          // Non-fatal fallback
        }
      }
      if (controller.signal.aborted) {
        throw new DOMException('Đã hủy dịch.', 'AbortError');
      }
      const nextNovelTitle = await novelTitleTask;
      const displayTitle = translatedChapterTitle || chapter.title;
      if (
        confirmDiffBeforeOverwrite &&
        chapter.translatedText.trim() &&
        nextText !== chapter.translatedText.trim()
      ) {
        setPendingDiff({
          kind: 'chapter',
          oldText: chapter.translatedText,
          newText: nextText,
          nextTitle: translatedChapterTitle,
          metaLabel: `${displayTitle} · ${usedProvider.toUpperCase()} (${usedModel})`,
        });
      } else {
        if (chapter.translatedText.trim()) {
          void saveChapterRevisionSnapshot({
            novelId: novel.id,
            chapterId: chapter.id,
            title: chapter.title,
            translatedText: chapter.translatedText,
            reason: 'ai_translate',
          });
        }
        onUpdateChapterTranslation(novel.id, chapter.id, nextText, translatedChapterTitle);
        setViewMode('translated');
        const notes: string[] = [];
        if (nextNovelTitle) notes.push(`tên truyện: "${nextNovelTitle}"`);
        if (translatedChapterTitle) notes.push(`tiêu đề: "${translatedChapterTitle}"`);
        const leftoverInfo = isIndexTranslate
          ? scanLeftoverHanzi(nextText, false).stats.hanziOccurrences
          : 0;
        const maxLeftover = idxCfg.maxLeftoverHanzi ?? 0;
        if (isIndexTranslate && leftoverInfo > maxLeftover) {
          notes.push(`còn ${leftoverInfo} Hán tự sót (> ngưỡng ${maxLeftover})`);
        }
        setStatusMsg(
          `Đã dịch xong bằng ${usedProvider.toUpperCase()} (${usedModel})${
            notes.length > 0 ? ` · ${notes.join(', ')}.` : '.'
          }`
        );
      }
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        setErrorMsg(null);
        setStatusMsg('Đã hủy dịch chương.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi dịch chương.');
      }
    } finally {
      if (translateAbortRef.current === controller) {
        translateAbortRef.current = null;
      }
      setTranslating(false);
    }
  };

  const renderTranslatedText = (text: string, paraIdx: number) => {
    if ((!isAdmin && !hasTranslatePerm) || !settings.highlightHanzi || !HANZI_SEGMENT_RE.test(text)) {
      return text;
    }
    HANZI_SEGMENT_RE.lastIndex = 0;
    const parts = text.split(HANZI_SEGMENT_RE);
    return parts.map((part, i) => {
      if (!part) return null;
      if (/^[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]+$/.test(part)) {
        return (
          <button
            key={i}
            type="button"
            onClick={() => setInspectedHanzi({ paraIdx, text: part })}
            style={{
              backgroundColor: theme.highlightBg,
              color: theme.highlightText,
            }}
            className="px-1 mx-0.5 rounded underline decoration-dotted underline-offset-4 cursor-pointer hover:opacity-85"
            title="Chữ Hán còn sót — Nhấn để sửa nhanh"
          >
            {part}
          </button>
        );
      }
      return <React.Fragment key={i}>{part}</React.Fragment>;
    });
  };

  const chapterOrderLabel = `${chapterIndex >= 0 ? chapterIndex + 1 : 1} / ${novel.chapters.length}`;

  const commitFontSizeDraft = (rawStr: string) => {
    const parsed = Number(rawStr);
    if (!rawStr.trim() || !Number.isFinite(parsed)) {
      setFontSizeDraft(String(settings.fontSize));
      return;
    }
    const clamped = clampReaderFontSize(parsed);
    setSettings((s) => ({ ...s, fontSize: clamped }));
    setFontSizeDraft(String(clamped));
  };

  const handleFontSizeInputChange = (rawStr: string) => {
    setFontSizeDraft(rawStr);
    const parsed = Number(rawStr);
    if (
      rawStr.trim() &&
      Number.isFinite(parsed) &&
      parsed >= MIN_READER_FONT_SIZE &&
      parsed <= MAX_READER_FONT_SIZE
    ) {
      setSettings((s) => ({ ...s, fontSize: Math.round(parsed) }));
    }
  };

  const handleToggleTtsPlayPause = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setTtsError('Trình duyệt hiện tại không hỗ trợ Web Speech API.');
      return;
    }
    const synth = window.speechSynthesis;
    if (ttsStatus === 'playing') {
      try {
        synth.pause();
        setTtsStatus('paused');
      } catch {
        stopTts();
      }
      return;
    }
    if (ttsStatus === 'paused' && synth.paused) {
      try {
        synth.resume();
        setTtsStatus('playing');
        return;
      } catch {
        // Fallback to re-speaking active paragraph
      }
    }
    const startIdx =
      activeTtsParaIdx !== null && activeTtsParaIdx < translatedParagraphs.length
        ? activeTtsParaIdx
        : 0;
    speakParagraphAt(startIdx, translatedParagraphs);
  };

  const handleSelectSleepMode = (
    mode: 'off' | '15m' | '30m' | '45m' | '60m' | 'chapter_end'
  ) => {
    setTtsSleepMode(mode);
    if (mode === '15m') {
      setTtsSleepDeadline(Date.now() + 15 * 60 * 1000);
    } else if (mode === '30m') {
      setTtsSleepDeadline(Date.now() + 30 * 60 * 1000);
    } else if (mode === '45m') {
      setTtsSleepDeadline(Date.now() + 45 * 60 * 1000);
    } else if (mode === '60m') {
      setTtsSleepDeadline(Date.now() + 60 * 60 * 1000);
    } else {
      setTtsSleepDeadline(null);
    }
  };

  const ttsDeck = showTtsBar ? (
    <div
      style={{
        backgroundColor: theme.surfaceBg,
        borderColor: theme.border,
        color: theme.text,
      }}
      className={`${
        settings.zenMode ? 'mx-auto max-w-[1160px] my-4' : ''
      } px-4 py-3 rounded-xl border text-xs space-y-2.5`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span
            style={{ color: theme.accent }}
            className="inline-flex items-center gap-1.5 font-medium"
          >
            <Volume2 className="w-4 h-4" />
            <span>Nghe truyện (Web Speech)</span>
          </span>
          {activeTtsParaIdx !== null && (
            <>
              <span aria-hidden="true" style={{ color: theme.muted }}>
                ·
              </span>
              <span style={{ color: theme.muted }} className="tabular-nums">
                Đang đọc đoạn {activeTtsParaIdx + 1}/{translatedParagraphs.length}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={translatedParagraphs.length === 0 || (activeTtsParaIdx ?? 0) <= 0}
            onClick={() => {
              const target = Math.max(0, (activeTtsParaIdx ?? 0) - 1);
              syncReadingPositionForTtsParagraph(target, translatedParagraphs.length);
              speakParagraphAt(target, translatedParagraphs);
            }}
            style={{ borderColor: theme.border }}
            className="p-1.5 rounded-md border disabled:opacity-40 cursor-pointer"
            title="Đọc đoạn trước"
            aria-label="Đoạn trước"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={translatedParagraphs.length === 0}
            onClick={handleToggleTtsPlayPause}
            style={{ backgroundColor: theme.accent, color: theme.accentText }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium disabled:opacity-45 cursor-pointer whitespace-nowrap"
          >
            {ttsStatus === 'playing' ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                <span>Tạm dừng</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                <span>{ttsStatus === 'paused' ? 'Đọc tiếp' : 'Phát giọng đọc'}</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={
              translatedParagraphs.length === 0 ||
              (activeTtsParaIdx !== null && activeTtsParaIdx >= translatedParagraphs.length - 1)
            }
            onClick={() => {
              const target = Math.min(
                translatedParagraphs.length - 1,
                (activeTtsParaIdx ?? -1) + 1
              );
              syncReadingPositionForTtsParagraph(target, translatedParagraphs.length);
              speakParagraphAt(target, translatedParagraphs);
            }}
            style={{ borderColor: theme.border }}
            className="p-1.5 rounded-md border disabled:opacity-40 cursor-pointer"
            title="Đọc đoạn sau"
            aria-label="Đoạn sau"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={ttsStatus === 'idle'}
            onClick={stopTts}
            style={{ borderColor: theme.border }}
            className="p-1.5 rounded-md border disabled:opacity-40 cursor-pointer"
            title="Dừng đọc"
            aria-label="Dừng đọc"
          >
            <Square className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              stopTts();
              setShowTtsBar(false);
            }}
            aria-label="Đóng thanh nghe truyện"
            className="p-1 opacity-65 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-black/10 dark:border-white/10">
        <label className="inline-flex items-center gap-1.5">
          <span style={{ color: theme.muted }}>Giọng:</span>
          <select
            aria-label="Chọn giọng đọc"
            value={selectedVoiceURI}
            onChange={(e) => setSelectedVoiceURI(e.target.value)}
            style={{
              backgroundColor: theme.pageBg,
              borderColor: theme.border,
              color: theme.text,
            }}
            className="max-w-[200px] px-2 py-1 rounded border text-xs"
          >
            {ttsVoices.length === 0 ? (
              <option value="">Giọng mặc định hệ thống</option>
            ) : (
              ttsVoices.map((v) => {
                const isNaturalVi =
                  v.lang.toLowerCase().startsWith('vi') &&
                  /natural|neural|online|hoaimy|namminh|google|linh/i.test(v.name);
                return (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {isNaturalVi ? '★ ' : ''}
                    {v.name} ({v.lang})
                  </option>
                );
              })
            )}
          </select>
        </label>

        <label className="inline-flex items-center gap-1.5">
          <span style={{ color: theme.muted }}>Tốc độ:</span>
          <select
            aria-label="Chọn tốc độ đọc"
            value={ttsRate}
            onChange={(e) => setTtsRate(Number(e.target.value))}
            style={{
              backgroundColor: theme.pageBg,
              borderColor: theme.border,
              color: theme.text,
            }}
            className="px-2 py-1 rounded border text-xs tabular-nums"
          >
            {[0.8, 0.9, 1.0, 1.15, 1.3, 1.5, 1.75, 2.0].map((r) => (
              <option key={r} value={r}>
                {r}x
              </option>
            ))}
          </select>
        </label>

        <label className="inline-flex items-center gap-1.5">
          <span style={{ color: theme.muted }}>Hẹn giờ tắt:</span>
          <select
            aria-label="Hẹn giờ tắt nghe truyện"
            value={ttsSleepMode}
            onChange={(e) =>
              handleSelectSleepMode(
                e.target.value as 'off' | '15m' | '30m' | '45m' | '60m' | 'chapter_end'
              )
            }
            style={{
              backgroundColor: theme.pageBg,
              borderColor: theme.border,
              color: theme.text,
            }}
            className="px-2 py-1 rounded border text-xs"
          >
            <option value="off">Tắt</option>
            <option value="15m">Sau 15 phút</option>
            <option value="30m">Sau 30 phút</option>
            <option value="45m">Sau 45 phút</option>
            <option value="60m">Sau 60 phút</option>
            <option value="chapter_end">Hết chương này</option>
          </select>
          {ttsSleepRemainingSec !== null && ttsSleepRemainingSec > 0 && (
            <span style={{ color: theme.accent }} className="text-[11px] font-semibold tabular-nums">
              {String(Math.floor(ttsSleepRemainingSec / 60)).padStart(2, '0')}:
              {String(ttsSleepRemainingSec % 60).padStart(2, '0')}
            </span>
          )}
        </label>

        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={ttsAutoNextChapter}
            onChange={(e) => setTtsAutoNextChapter(e.target.checked)}
            className="rounded accent-[var(--accent)]"
          />
          <span>Tự đọc sang chương sau</span>
        </label>
      </div>

      {ttsError && (
        <div style={{ color: theme.highlightText }} className="text-[11px]">
          {ttsError}
        </div>
      )}
    </div>
  ) : null;

  const chapterSheet = (
    <div
      ref={chapterSheetRef}
      onTouchStart={handleReadingTouchStart}
      onTouchEnd={handleReadingTouchEnd}
      onClick={handleReadingBodyClick}
      style={
        settings.zenMode
          ? { backgroundColor: theme.pageBg, color: theme.text }
          : { backgroundColor: theme.pageBg, color: theme.text, borderColor: theme.border }
      }
      className={
        settings.zenMode
          ? 'min-h-full pb-24 md:pb-8 transition-colors duration-200'
          : 'rounded-md border transition-colors duration-200 px-4 sm:px-10 lg:px-14 py-6 sm:py-12'
      }
    >
      <article
        ref={articleRef}
        style={{
          maxWidth:
            viewMode === 'bilingual' && settings.bilingualLayout === 'side-by-side'
              ? settings.maxWidth === 0
                ? '100%'
                : `${Math.max(settings.maxWidth, 980)}px`
              : settings.maxWidth === 0
              ? '100%'
              : `${settings.maxWidth}px`,
        }}
        className={`mx-auto ${settings.zenMode ? 'px-4 sm:px-10 py-6 sm:py-10' : ''} space-y-6 sm:space-y-8`}
      >

        {/* Chapter Header — Pure editorial header (actions live in the top toolbar) */}
        <header
          style={{ borderColor: theme.border }}
          className="space-y-3 pb-6 border-b"
        >
          <div
            style={{ color: theme.muted }}
            className="text-xs flex flex-wrap items-center gap-2 tabular-nums"
          >
            <span>{novel.title}</span>
            <span aria-hidden="true">·</span>
            <span>{novel.author}</span>
            {wordStats.words > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{wordStats.words.toLocaleString('vi-VN')} chữ</span>
                <span aria-hidden="true">·</span>
                <span>~{wordStats.minutes} phút đọc</span>
              </>
            )}
            {hasTranslatePerm && scanStats && scanStats.hanziOccurrences > 0 && viewMode !== 'raw' && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={onOpenAuditor}
                  style={{ color: theme.highlightText }}
                  className="hover:underline cursor-pointer"
                >
                  Còn {scanStats.hanziOccurrences} Hán tự sót
                </button>
              </>
            )}
          </div>

          <h1
            style={{ color: theme.heading }}
            className="font-display text-2xl sm:text-4xl font-semibold leading-tight text-balance"
          >
            {chapter.title}
          </h1>
          <div
            style={{ color: theme.muted }}
            className="md:hidden text-[11px] font-sans-ui opacity-75"
          >
            Chạm đoạn để đánh dấu &amp; ghi chú · Vuốt trái/phải đổi chương
          </div>

          {/* Inline chapter bookmarks index (if any) */}
          {chapterBookmarks.length > 0 && (
            <div
              style={{ color: theme.muted }}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs pt-1"
            >
              <span className="inline-flex items-center gap-1">
                <Bookmark className="w-3 h-3" style={{ color: theme.accent }} />
                <span>Dấu trang chương này:</span>
              </span>
              {chapterBookmarks.map((bm) => (
                <button
                  key={bm.id}
                  type="button"
                  onClick={() => scrollToParagraph(bm.paragraphIndex)}
                  style={{ color: theme.accent }}
                  className="inline-flex items-center gap-1 hover:underline cursor-pointer tabular-nums"
                  title={bm.note ? `${bm.category || 'Ghi chú'}: ${bm.note}` : bm.excerpt}
                >
                  <span>Đoạn {bm.paragraphIndex + 1}</span>
                  {bm.note?.trim() && <StickyNote className="w-3 h-3" />}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setIsBookmarksOpen(true)}
                style={{ color: theme.muted }}
                className="hover:underline cursor-pointer"
              >
                · Mở sổ tay ({novelProgress?.bookmarks.length || 0})
              </button>
            </div>
          )}
        </header>

        {/* Adaptive Editorial Cover Plate on Opening Chapter */}
        {chapterIndex <= 0 && novel.coverImage && (() => {
          const measured = coverNaturalDims[novel.coverImage];
          const w = novel.coverWidth ?? measured?.width;
          const h = novel.coverHeight ?? measured?.height;
          const orientation = classifyImageOrientation(w, h);
          const ratio = getClampedAspectRatio(
            w,
            h,
            orientation === 'landscape' ? 1.65 : 0.75
          );
          const galleryCount = Array.isArray(novel.media) ? novel.media.length : 1;

          return orientation === 'landscape' ? (
            <div
              style={{ borderColor: theme.border, backgroundColor: theme.surfaceBg }}
              className="rounded-md border overflow-hidden cursor-zoom-in group"
              onClick={() => setCoverLightboxIdx(0)}
            >
              <div
                className="w-full overflow-hidden"
                style={{ aspectRatio: String(ratio) }}
              >
                <img
                  src={novel.coverImage}
                  alt={novel.title}
                  referrerPolicy="no-referrer"
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (novel.coverImage && (!w || !h) && img.naturalWidth > 0) {
                      const key = novel.coverImage;
                      setCoverNaturalDims((prev) =>
                        prev[key]
                          ? prev
                          : {
                              ...prev,
                              [key]: { width: img.naturalWidth, height: img.naturalHeight },
                            }
                      );
                    }
                  }}
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.015]"
                />
              </div>
              {novel.synopsis && (
                <div
                  style={{ borderColor: theme.border, color: theme.muted }}
                  className="px-4 py-2.5 border-t text-xs flex items-center justify-between gap-3"
                >
                  <span className="line-clamp-1">{novel.synopsis}</span>
                  <span className="shrink-0 tabular-nums">
                    {galleryCount > 1 ? `Xem album (${galleryCount} ảnh)` : 'Phóng to'}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div
              style={{ borderColor: theme.border, backgroundColor: theme.surfaceBg }}
              className="p-4 rounded-md border flex flex-col sm:flex-row items-start gap-5"
            >
              <button
                type="button"
                onClick={() => setCoverLightboxIdx(0)}
                style={{ aspectRatio: String(ratio), borderColor: theme.border }}
                className="w-28 sm:w-32 shrink-0 rounded border overflow-hidden cursor-zoom-in group"
              >
                <img
                  src={novel.coverImage}
                  alt={novel.title}
                  referrerPolicy="no-referrer"
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (novel.coverImage && (!w || !h) && img.naturalWidth > 0) {
                      const key = novel.coverImage;
                      setCoverNaturalDims((prev) =>
                        prev[key]
                          ? prev
                          : {
                              ...prev,
                              [key]: { width: img.naturalWidth, height: img.naturalHeight },
                            }
                      );
                    }
                  }}
                  className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                />
              </button>
              <div className="space-y-1.5 min-w-0">
                <div style={{ color: theme.muted }} className="text-xs">
                  {novel.author} · {novel.realmTag}
                </div>
                <div
                  style={{ color: theme.heading }}
                  className="font-display text-lg font-semibold leading-snug"
                >
                  {novel.title}
                </div>
                {novel.synopsis && (
                  <p style={{ color: theme.muted }} className="text-xs leading-relaxed line-clamp-3">
                    {novel.synopsis}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => setCoverLightboxIdx(0)}
                  style={{ color: theme.accent }}
                  className="text-xs font-medium hover:underline cursor-pointer pt-0.5"
                >
                  {galleryCount > 1 ? `Xem album ảnh (${galleryCount})` : 'Xem ảnh bìa kích thước đầy đủ'}
                </button>
              </div>
            </div>
          );
        })()}

        {/* Saved Scroll Position Resume Prompt */}
        {(resumePromptPct !== null || resumePromptParaIdx !== null) && (
          <div
            style={{
              backgroundColor: theme.surfaceBg,
              borderColor: theme.border,
            }}
            className="flex items-center justify-between gap-4 px-4 py-2.5 rounded-xl border text-xs"
          >
            <span>
              {resumePromptParaIdx !== null ? (
                <>
                  Bạn đã đọc dở tới <strong className="tabular-nums">đoạn {resumePromptParaIdx + 1}</strong>
                  {resumePromptPct !== null && resumePromptPct > 0 ? (
                    <>
                      {' '}
                      (<span className="tabular-nums">{resumePromptPct}%</span>)
                    </>
                  ) : null}{' '}
                  chương này.
                </>
              ) : (
                <>
                  Bạn đã đọc dở tới <strong className="tabular-nums">{resumePromptPct}%</strong>{' '}
                  chương này.
                </>
              )}
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={scrollToResumePosition}
                style={{ color: theme.accent }}
                className="font-medium hover:underline cursor-pointer"
              >
                Đọc tiếp vị trí cũ
              </button>
              <button
                type="button"
                onClick={() => {
                  setResumePromptPct(null);
                  setResumePromptParaIdx(null);
                }}
                aria-label="Ẩn thông báo"
                className="opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Translated Reading Mode */}
        {viewMode === 'translated' && (
          <>
            {isChapterBodyLoading ? (
              <div
                className="py-10 space-y-5"
                aria-label="Đang tải nội dung chương"
              >
                <div
                  style={{ color: theme.muted }}
                  className="inline-flex items-center gap-2 text-xs mb-1"
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Đang mở trang sách…</span>
                </div>
                <div
                  style={{ backgroundColor: theme.surfaceBg, borderColor: theme.border }}
                  className="h-6 rounded-md w-2/3 border/0 vmc-skeleton-line mb-4"
                />
                {[100, 96, 92, 84, 100, 94, 88, 76, 98, 91].map((pct, i) => (
                  <div
                    key={i}
                    style={{
                      backgroundColor: theme.surfaceBg,
                      width: `${pct}%`,
                    }}
                    className={`h-4 rounded vmc-skeleton-line ${i === 4 || i === 8 ? 'mt-5' : ''}`}
                  />
                ))}
              </div>
            ) : translatedParagraphs.length === 0 ? (
              <div
                style={{ borderColor: theme.border }}
                className="py-16 text-center space-y-4 border border-dashed rounded-xl px-6"
              >
                <p
                  style={{ color: theme.heading }}
                  className="font-display text-2xl"
                >
                  Chương này chưa có bản dịch tiếng Việt
                </p>
                <p
                  style={{ color: theme.muted }}
                  className="text-sm max-w-md mx-auto"
                >
                  {hasTranslatePerm
                    ? `Bản gốc tiếng Trung đã sẵn sàng (${rawParagraphs.length} đoạn). Nhấn nút bên dưới để dịch ngay hoặc chuyển sang chế độ Bản gốc để xem.`
                    : `Chương này hiện chưa có bản dịch tiếng Việt (${rawParagraphs.length} đoạn bản gốc). Bạn có thể chuyển sang chế độ Bản gốc để xem.`}
                </p>
                {hasTranslatePerm && (
                  <button
                    onClick={handleTranslateChapter}
                    disabled={translating}
                    style={{ backgroundColor: theme.accent, color: theme.accentText }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Dịch ngay bằng AI</span>
                  </button>
                )}
              </div>
            ) : (
              <div
                style={{
                  fontFamily: fontCss,
                  fontSize: `${settings.fontSize}px`,
                  lineHeight: settings.lineHeight,
                  letterSpacing: `${settings.letterSpacing}em`,
                  fontWeight: settings.fontWeight,
                  textAlign: settings.textAlign,
                }}
                className="reader-prose"
              >
                {translatedParagraphs.map((para, idx) => {
                  const bookmark = chapterBookmarks.find((b) => b.paragraphIndex === idx);
                  const isBookmarked = Boolean(bookmark);
                  const isEditing = editingParaIdx === idx;
                  const isComposingNote = noteComposerParaIdx === idx;
                  const isRepairing = repairingParaIdx === idx;
                  const isTtsActive = activeTtsParaIdx === idx;
                  const isSearchTarget =
                    highlightedMatch?.chapterId === chapter.id &&
                    highlightedMatch.paraIdx === idx;
                  const isActivePara = activeParaIdx === idx;
                  const showParaActions = isActivePara || isComposingNote || isRepairing;
                  const matchedGlossary =
                    inspectedHanzi?.paraIdx === idx
                      ? scopedGlossary.find((g) => g.hanzi === inspectedHanzi.text)
                      : undefined;

                  return (
                    <div
                      key={idx}
                      data-para-index={idx}
                      onClick={(e) => handleParagraphClick(idx, e)}
                      style={{
                        marginBottom: `${settings.paragraphSpacing}px`,
                        ...(isActivePara || isTtsActive || isSearchTarget
                          ? { backgroundColor: theme.surfaceBg, borderColor: theme.border }
                          : {}),
                      }}
                      className={`vmc-reader-paragraph relative transition-colors duration-150 ${
                        isActivePara
                          ? 'rounded-lg px-3 py-2 -mx-3 border cursor-text'
                          : isTtsActive || isSearchTarget
                          ? 'rounded-lg px-3 py-2 -mx-3'
                          : 'cursor-pointer'
                      }`}
                    >
                      {isAdmin && isEditing ? (
                        <div
                          style={{
                            backgroundColor: theme.surfaceBg,
                            borderColor: theme.border,
                          }}
                          className="p-4 rounded-xl border space-y-3 font-sans-ui text-sm"
                        >
                          <div className="flex items-center justify-between text-xs opacity-75">
                            <span>Chỉnh sửa đoạn {idx + 1}</span>
                            <span>Ctrl + Enter để lưu</span>
                          </div>
                          <textarea
                            value={editingDraft}
                            onChange={(e) => setEditingDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveParagraphEdit(idx);
                              }
                            }}
                            rows={Math.min(8, Math.max(3, Math.ceil(editingDraft.length / 80)))}
                            style={{
                              backgroundColor: theme.pageBg,
                              color: theme.text,
                              borderColor: theme.border,
                            }}
                            className="w-full p-3 rounded-lg border text-sm leading-relaxed focus:outline-none"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingParaIdx(null)}
                              style={{ borderColor: theme.border }}
                              className="px-3 py-1.5 text-xs rounded-lg border cursor-pointer"
                            >
                              Hủy
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveParagraphEdit(idx)}
                              style={{ backgroundColor: theme.accent, color: theme.accentText }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Lưu đoạn</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p
                            style={{
                              textIndent:
                                settings.textIndent && !(settings.dropCap && idx === 0)
                                  ? '2em'
                                  : undefined,
                            }}
                            className={
                              settings.dropCap && idx === 0
                                ? 'first-letter:text-[3.1em] first-letter:font-display first-letter:font-semibold first-letter:mr-2 first-letter:float-left first-letter:leading-[0.88]'
                                : ''
                            }
                          >
                            {isBookmarked && (
                              <button
                                type="button"
                                onClick={() => openNoteComposer(idx, para)}
                                title={
                                  bookmark?.note
                                    ? `${bookmark.category || 'Ghi chú'}: ${bookmark.note}`
                                    : 'Đã đánh dấu đoạn — nhấn để thêm ghi chú'
                                }
                                className="inline-flex items-center mr-1.5 -mt-0.5 align-middle cursor-pointer"
                              >
                                <Bookmark
                                  className="w-3.5 h-3.5"
                                  style={{ color: theme.accent, fill: theme.accent }}
                                />
                              </button>
                            )}
                            {renderTranslatedText(para, idx)}
                          </p>

                          {/* Click-to-reveal paragraph actions (hidden while reading) */}
                          {showParaActions && (
                            <div
                              data-para-actions="true"
                              style={{ borderColor: theme.border }}
                              className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-2 pt-2 border-t font-sans-ui text-[11px]"
                            >
                              <button
                                type="button"
                                onClick={() => toggleParagraphBookmark(idx, para)}
                                style={{ color: isBookmarked ? theme.accent : theme.muted }}
                                className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                              >
                                <Bookmark className="w-3 h-3" />
                                <span>{isBookmarked ? 'Bỏ dấu trang' : 'Đánh dấu'}</span>
                              </button>
                              <span aria-hidden="true" style={{ color: theme.muted }}>
                                ·
                              </span>
                              <button
                                type="button"
                                onClick={() => openNoteComposer(idx, para)}
                                style={{ color: bookmark?.note ? theme.accent : theme.muted }}
                                className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                              >
                                <StickyNote className="w-3 h-3" />
                                <span>{bookmark?.note ? 'Sửa ghi chú' : 'Ghi chú'}</span>
                              </button>
                              {isAdmin && (
                                <>
                                  <span aria-hidden="true" style={{ color: theme.muted }}>
                                    ·
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingParaIdx(idx);
                                      setEditingDraft(para);
                                    }}
                                    style={{ color: theme.muted }}
                                    className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span>Sửa đoạn</span>
                                  </button>
                                  <span aria-hidden="true" style={{ color: theme.muted }}>
                                    ·
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isRepairing}
                                    onClick={() => handleAIRepairParagraph(idx)}
                                    style={{ color: theme.accent }}
                                    className="inline-flex items-center gap-1 hover:underline cursor-pointer disabled:opacity-50"
                                  >
                                    {isRepairing ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Sparkles className="w-3 h-3" />
                                    )}
                                    <span>{isRepairing ? 'Đang sửa...' : 'Hiệu đính AI'}</span>
                                  </button>
                                </>
                              )}
                              <span aria-hidden="true" style={{ color: theme.muted }}>
                                ·
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowTtsBar(true);
                                  speakParagraphAt(idx, translatedParagraphs);
                                }}
                                style={{ color: isTtsActive ? theme.accent : theme.muted }}
                                className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                              >
                                <Headphones className="w-3 h-3" />
                                <span>Nghe từ đây</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setActiveParaIdx(null)}
                                aria-label="Ẩn thanh thao tác đoạn"
                                title="Thu gọn"
                                style={{ color: theme.muted }}
                                className="ml-auto inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded hover:opacity-80 cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                                <span>Đóng</span>
                              </button>
                            </div>
                          )}

                          {/* Saved Personal Note Display Card under paragraph */}
                          {bookmark && !isComposingNote && bookmark.note?.trim() && (
                            <div
                              style={{
                                backgroundColor: theme.surfaceBg,
                                borderColor: theme.border,
                              }}
                              className="mt-2.5 px-4 py-3 rounded-xl border font-sans-ui text-xs space-y-1.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span
                                  style={{ color: theme.accent }}
                                  className="inline-flex items-center gap-1.5 font-medium"
                                >
                                  <StickyNote className="w-3.5 h-3.5" />
                                  <span>{bookmark.category || 'Ghi chú cá nhân'}</span>
                                </span>
                                <div className="flex items-center gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => openNoteComposer(idx, para)}
                                    style={{ color: theme.muted }}
                                    className="hover:underline cursor-pointer"
                                  >
                                    Sửa ghi chú
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setIsBookmarksOpen(true)}
                                    style={{ color: theme.accent }}
                                    className="hover:underline cursor-pointer"
                                  >
                                    Sổ tay
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteBookmark(bookmark.id)}
                                    aria-label="Xóa dấu trang và ghi chú"
                                    style={{ color: theme.muted }}
                                    className="hover:opacity-100 opacity-75 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                              {bookmark.excerpt.trim() !== para.trim() &&
                                bookmark.excerpt.trim().length > 0 && (
                                  <p
                                    style={{ color: theme.muted }}
                                    className="font-display text-sm italic"
                                  >
                                    “{bookmark.excerpt}”
                                  </p>
                                )}
                              <p style={{ color: theme.text }} className="text-[13px] leading-relaxed">
                                {bookmark.note}
                              </p>
                            </div>
                          )}

                          {/* Inline Bookmark & Personal Note Composer */}
                          {isComposingNote && (
                            <div
                              style={{
                                backgroundColor: theme.surfaceBg,
                                borderColor: theme.border,
                              }}
                              className="mt-3 p-4 rounded-xl border font-sans-ui text-xs space-y-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium inline-flex items-center gap-1.5">
                                  <Bookmark className="w-3.5 h-3.5" style={{ color: theme.accent }} />
                                  <span>Đánh dấu &amp; ghi chú đoạn {idx + 1}</span>
                                </span>
                                <div className="flex flex-wrap items-center gap-1">
                                  {BOOKMARK_CATEGORIES.map((cat) => (
                                    <button
                                      key={cat}
                                      type="button"
                                      onClick={() => setNoteDraftCategory(cat)}
                                      style={
                                        noteDraftCategory === cat
                                          ? {
                                              backgroundColor: theme.accent,
                                              color: theme.accentText,
                                            }
                                          : {
                                              borderColor: theme.border,
                                              color: theme.muted,
                                            }
                                      }
                                      className={`px-2 py-1 rounded-md text-[11px] cursor-pointer ${
                                        noteDraftCategory === cat ? 'font-medium' : 'border'
                                      }`}
                                    >
                                      {cat}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              <div className="space-y-1">
                                <label style={{ color: theme.muted }} className="block">
                                  Câu thơ hoặc trích đoạn muốn giữ lại (có thể rút gọn)
                                </label>
                                <textarea
                                  value={noteDraftExcerpt}
                                  onChange={(e) => setNoteDraftExcerpt(e.target.value)}
                                  rows={2}
                                  style={{
                                    backgroundColor: theme.pageBg,
                                    color: theme.text,
                                    borderColor: theme.border,
                                  }}
                                  className="w-full p-2.5 rounded-lg border text-xs leading-relaxed focus:outline-none"
                                />
                              </div>

                              <div className="space-y-1">
                                <label style={{ color: theme.muted }} className="block">
                                  Ghi chú cá nhân (Ctrl + Enter để lưu)
                                </label>
                                <textarea
                                  value={noteDraftText}
                                  onChange={(e) => setNoteDraftText(e.target.value)}
                                  onKeyDown={(e) => {
                                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                      e.preventDefault();
                                      handleSaveBookmarkWithNote(idx, para);
                                    }
                                  }}
                                  rows={3}
                                  placeholder="Ghi lại cảm nhận, tình tiết phục bút, cảnh giới tu luyện hoặc ý nghĩa câu thơ..."
                                  style={{
                                    backgroundColor: theme.pageBg,
                                    color: theme.text,
                                    borderColor: theme.border,
                                  }}
                                  className="w-full p-2.5 rounded-lg border text-xs leading-relaxed focus:outline-none"
                                />
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  {bookmark && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteBookmark(bookmark.id)}
                                      style={{ color: theme.highlightText }}
                                      className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>Xóa dấu trang</span>
                                    </button>
                                  )}
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setNoteComposerParaIdx(null)}
                                    style={{ borderColor: theme.border }}
                                    className="px-3 py-1.5 rounded-lg border cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveBookmarkWithNote(idx, para)}
                                    style={{
                                      backgroundColor: theme.accent,
                                      color: theme.accentText,
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg cursor-pointer"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>Lưu dấu &amp; ghi chú</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Inline Quick Fix Bar when clicking highlighted leftover Hanzi */}
                          {(isAdmin || hasTranslatePerm) && inspectedHanzi?.paraIdx === idx && (
                            <div
                              style={{
                                backgroundColor: theme.surfaceBg,
                                borderColor: theme.border,
                              }}
                              className="mt-2 p-3 rounded-xl border font-sans-ui text-xs flex flex-wrap items-center justify-between gap-3"
                            >
                              <div className="space-y-0.5">
                                <div>
                                  Phát hiện chữ Hán sót:{' '}
                                  <strong style={{ color: theme.highlightText }}>
                                    {inspectedHanzi.text}
                                  </strong>
                                </div>
                                {matchedGlossary && (
                                  <div style={{ color: theme.muted }}>
                                    Gợi ý từ điển: <strong>{matchedGlossary.vietnamese}</strong>
                                  </div>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                {matchedGlossary && (isAdmin || hasTranslatePerm) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleApplyGlossaryInline(
                                        idx,
                                        inspectedHanzi.text,
                                        matchedGlossary.vietnamese
                                      )
                                    }
                                    style={{
                                      backgroundColor: theme.accent,
                                      color: theme.accentText,
                                    }}
                                    className="px-2.5 py-1 rounded-md font-medium cursor-pointer"
                                  >
                                    Thay bằng “{matchedGlossary.vietnamese}”
                                  </button>
                                )}
                                {hasTranslatePerm && (
                                  <button
                                    type="button"
                                    disabled={isRepairing}
                                    onClick={() => handleAIRepairParagraph(idx)}
                                    style={{ borderColor: theme.border }}
                                    className="px-2.5 py-1 rounded-md border cursor-pointer"
                                  >
                                    Dịch lại đoạn bằng AI
                                  </button>
                                )}
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingParaIdx(idx);
                                      setEditingDraft(para);
                                      setInspectedHanzi(null);
                                    }}
                                    style={{ borderColor: theme.border }}
                                    className="px-2.5 py-1 rounded-md border cursor-pointer"
                                  >
                                    Sửa tay
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setInspectedHanzi(null)}
                                  aria-label="Đóng"
                                  className="p-1 opacity-60 hover:opacity-100 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* Raw Chinese Mode */}
        {viewMode === 'raw' && (
          <div
            style={{
              fontSize: `${settings.fontSize}px`,
              lineHeight: Math.max(1.8, settings.lineHeight),
              textAlign: settings.textAlign,
            }}
          >
            {rawParagraphs.length === 0 ? (
              <p style={{ color: theme.muted }} className="text-sm">
                Chưa có văn bản gốc tiếng Trung cho chương này.
              </p>
            ) : (
              rawParagraphs.map((para, idx) => {
                const bookmark = chapterBookmarks.find((b) => b.paragraphIndex === idx);
                const isActivePara = activeParaIdx === idx;
                const showParaActions = isActivePara || noteComposerParaIdx === idx;
                return (
                  <div
                    key={idx}
                    data-para-index={idx}
                    onClick={(e) => handleParagraphClick(idx, e)}
                    style={{
                      marginBottom: `${settings.paragraphSpacing}px`,
                      ...(isActivePara
                        ? { backgroundColor: theme.surfaceBg, borderColor: theme.border }
                        : {}),
                    }}
                    className={`transition-colors duration-150 ${
                      isActivePara
                        ? 'rounded-lg px-3 py-2 -mx-3 border cursor-text'
                        : 'cursor-pointer'
                    }`}
                  >
                    <p>
                      {bookmark && (
                        <Bookmark
                          className="inline-block w-3.5 h-3.5 mr-1.5 -mt-0.5 align-middle"
                          style={{ color: theme.accent, fill: theme.accent }}
                        />
                      )}
                      {para}
                    </p>
                    {showParaActions && (
                      <div
                        data-para-actions="true"
                        style={{ borderColor: theme.border }}
                        className="flex flex-wrap items-center gap-2 mt-2 pt-2 border-t font-sans-ui text-[11px]"
                      >
                        <button
                          type="button"
                          onClick={() => toggleParagraphBookmark(idx, para)}
                          style={{ color: bookmark ? theme.accent : theme.muted }}
                          className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                        >
                          <Bookmark className="w-3 h-3" />
                          <span>{bookmark ? 'Bỏ dấu trang' : 'Đánh dấu'}</span>
                        </button>
                        <span aria-hidden="true" style={{ color: theme.muted }}>
                          ·
                        </span>
                        <button
                          type="button"
                          onClick={() => openNoteComposer(idx, para)}
                          style={{ color: bookmark?.note ? theme.accent : theme.muted }}
                          className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                        >
                          <StickyNote className="w-3 h-3" />
                          <span>{bookmark?.note ? 'Sửa ghi chú' : 'Ghi chú'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveParaIdx(null)}
                          aria-label="Ẩn thanh thao tác đoạn"
                          title="Thu gọn"
                          style={{ color: theme.muted }}
                          className="ml-auto inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded hover:opacity-80 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                          <span>Đóng</span>
                        </button>
                      </div>
                    )}

                    {bookmark?.note?.trim() && noteComposerParaIdx !== idx && (
                      <div
                        style={{
                          backgroundColor: theme.surfaceBg,
                          borderColor: theme.border,
                        }}
                        className="mt-2.5 px-4 py-3 rounded-xl border font-sans-ui text-xs space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            style={{ color: theme.accent }}
                            className="inline-flex items-center gap-1.5 font-medium"
                          >
                            <StickyNote className="w-3.5 h-3.5" />
                            <span>{bookmark.category || 'Ghi chú cá nhân'}</span>
                          </span>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => openNoteComposer(idx, para)}
                              style={{ color: theme.muted }}
                              className="hover:underline cursor-pointer"
                            >
                              Sửa ghi chú
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteBookmark(bookmark.id)}
                              aria-label="Xóa dấu trang"
                              style={{ color: theme.muted }}
                              className="opacity-75 hover:opacity-100 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <p style={{ color: theme.text }} className="text-[13px] leading-relaxed">
                          {bookmark.note}
                        </p>
                      </div>
                    )}

                    {noteComposerParaIdx === idx && (
                      <div
                        style={{
                          backgroundColor: theme.surfaceBg,
                          borderColor: theme.border,
                        }}
                        className="mt-3 p-4 rounded-xl border font-sans-ui text-xs space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium inline-flex items-center gap-1.5">
                            <Bookmark className="w-3.5 h-3.5" style={{ color: theme.accent }} />
                            <span>Đánh dấu &amp; ghi chú đoạn {idx + 1}</span>
                          </span>
                          <div className="flex flex-wrap items-center gap-1">
                            {BOOKMARK_CATEGORIES.map((cat) => (
                              <button
                                key={cat}
                                type="button"
                                onClick={() => setNoteDraftCategory(cat)}
                                style={
                                  noteDraftCategory === cat
                                    ? {
                                        backgroundColor: theme.accent,
                                        color: theme.accentText,
                                      }
                                    : {
                                        borderColor: theme.border,
                                        color: theme.muted,
                                      }
                                }
                                className={`px-2 py-1 rounded-md text-[11px] cursor-pointer ${
                                  noteDraftCategory === cat ? 'font-medium' : 'border'
                                }`}
                              >
                                {cat}
                              </button>
                            ))}
                          </div>
                        </div>
                        <textarea
                          value={noteDraftText}
                          onChange={(e) => setNoteDraftText(e.target.value)}
                          onKeyDown={(e) => {
                            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveBookmarkWithNote(idx, para);
                            }
                          }}
                          rows={3}
                          placeholder="Ghi chú cá nhân cho đoạn này..."
                          style={{
                            backgroundColor: theme.pageBg,
                            color: theme.text,
                            borderColor: theme.border,
                          }}
                          className="w-full p-2.5 rounded-lg border text-xs leading-relaxed focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setNoteComposerParaIdx(null)}
                            style={{ borderColor: theme.border }}
                            className="px-3 py-1.5 rounded-lg border cursor-pointer"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveBookmarkWithNote(idx, para)}
                            style={{
                              backgroundColor: theme.accent,
                              color: theme.accentText,
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Lưu dấu &amp; ghi chú</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Bilingual Mode (Side-by-Side OR Interleaved) */}
        {viewMode === 'bilingual' && (
          <div className="space-y-4">
            {Array.from({
              length: Math.max(rawParagraphs.length, translatedParagraphs.length),
            }).map((_, idx) => {
              const transText = translatedParagraphs[idx] || '';
              const rawText = rawParagraphs[idx] || '';
              const bookmark = chapterBookmarks.find((b) => b.paragraphIndex === idx);
              const snippetSource = transText || rawText;

              const isActivePara = activeParaIdx === idx;
              const showParaActions = Boolean(snippetSource) && (isActivePara || noteComposerParaIdx === idx);

              return (
                <div
                  key={idx}
                  data-para-index={idx}
                  onClick={(e) => handleParagraphClick(idx, e)}
                  style={{
                    borderColor: theme.border,
                    ...(isActivePara ? { backgroundColor: theme.surfaceBg } : {}),
                  }}
                  className={`py-4 border-b space-y-2.5 transition-colors duration-150 ${
                    isActivePara ? 'rounded-lg px-3 -mx-3 cursor-text' : 'cursor-pointer'
                  }`}
                >
                  {settings.bilingualLayout === 'side-by-side' ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <p
                        style={{
                          color: theme.muted,
                          fontSize: `${Math.max(14, settings.fontSize - 2)}px`,
                          lineHeight: settings.lineHeight,
                        }}
                      >
                        {rawText || '—'}
                      </p>
                      <p
                        style={{
                          fontFamily: fontCss,
                          fontSize: `${settings.fontSize}px`,
                          lineHeight: settings.lineHeight,
                          letterSpacing: `${settings.letterSpacing}em`,
                          fontWeight: settings.fontWeight,
                          color: theme.heading,
                        }}
                      >
                        {bookmark && (
                          <Bookmark
                            className="inline-block w-3.5 h-3.5 mr-1.5 -mt-0.5 align-middle"
                            style={{ color: theme.accent, fill: theme.accent }}
                          />
                        )}
                        {transText ? (
                          renderTranslatedText(transText, idx)
                        ) : (
                          <span className="text-xs italic opacity-60">(Chưa dịch đoạn này)</span>
                        )}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p
                        style={{
                          color: theme.muted,
                          fontSize: `${Math.max(13, settings.fontSize - 3)}px`,
                          lineHeight: 1.7,
                        }}
                      >
                        {rawText || '—'}
                      </p>
                      <p
                        style={{
                          fontFamily: fontCss,
                          fontSize: `${settings.fontSize}px`,
                          lineHeight: settings.lineHeight,
                          letterSpacing: `${settings.letterSpacing}em`,
                          fontWeight: settings.fontWeight,
                          color: theme.heading,
                        }}
                      >
                        {bookmark && (
                          <Bookmark
                            className="inline-block w-3.5 h-3.5 mr-1.5 -mt-0.5 align-middle"
                            style={{ color: theme.accent, fill: theme.accent }}
                          />
                        )}
                        {transText ? (
                          renderTranslatedText(transText, idx)
                        ) : (
                          <span className="text-xs italic opacity-60">(Chưa dịch đoạn này)</span>
                        )}
                      </p>
                    </div>
                  )}

                  {showParaActions && snippetSource && (
                    <div
                      data-para-actions="true"
                      style={{ borderColor: theme.border }}
                      className="flex flex-wrap items-center gap-2 pt-2 border-t font-sans-ui text-[11px]"
                    >
                      <button
                        type="button"
                        onClick={() => toggleParagraphBookmark(idx, snippetSource)}
                        style={{ color: bookmark ? theme.accent : theme.muted }}
                        className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                      >
                        <Bookmark className="w-3 h-3" />
                        <span>{bookmark ? 'Bỏ dấu trang' : 'Đánh dấu'}</span>
                      </button>
                      <span aria-hidden="true" style={{ color: theme.muted }}>
                        ·
                      </span>
                      <button
                        type="button"
                        onClick={() => openNoteComposer(idx, snippetSource)}
                        style={{ color: bookmark?.note ? theme.accent : theme.muted }}
                        className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                      >
                        <StickyNote className="w-3 h-3" />
                        <span>{bookmark?.note ? 'Sửa ghi chú' : 'Ghi chú'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveParaIdx(null)}
                        aria-label="Ẩn thanh thao tác đoạn"
                        title="Thu gọn"
                        style={{ color: theme.muted }}
                        className="ml-auto inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded hover:opacity-80 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>Đóng</span>
                      </button>
                    </div>
                  )}

                  {bookmark?.note?.trim() && noteComposerParaIdx !== idx && (
                    <div
                      style={{
                        backgroundColor: theme.surfaceBg,
                        borderColor: theme.border,
                      }}
                      className="px-3.5 py-2.5 rounded-xl border font-sans-ui text-xs space-y-1"
                    >
                      <span style={{ color: theme.accent }} className="font-medium block">
                        {bookmark.category || 'Ghi chú cá nhân'}
                      </span>
                      <p style={{ color: theme.text }} className="text-[13px]">
                        {bookmark.note}
                      </p>
                    </div>
                  )}

                  {noteComposerParaIdx === idx && (
                    <div
                      style={{
                        backgroundColor: theme.surfaceBg,
                        borderColor: theme.border,
                      }}
                      className="p-3.5 rounded-xl border font-sans-ui text-xs space-y-2.5"
                    >
                      <textarea
                        value={noteDraftText}
                        onChange={(e) => setNoteDraftText(e.target.value)}
                        rows={2}
                        placeholder="Ghi chú cá nhân cho đoạn song ngữ này..."
                        style={{
                          backgroundColor: theme.pageBg,
                          color: theme.text,
                          borderColor: theme.border,
                        }}
                        className="w-full p-2.5 rounded-lg border text-xs focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setNoteComposerParaIdx(null)}
                          style={{ borderColor: theme.border }}
                          className="px-2.5 py-1 rounded-md border cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveBookmarkWithNote(idx, snippetSource)}
                          style={{ backgroundColor: theme.accent, color: theme.accentText }}
                          className="px-2.5 py-1 rounded-md font-medium cursor-pointer"
                        >
                          Lưu ghi chú
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Chapter Footer Navigation */}
        <footer
          style={{ borderColor: theme.border }}
          className="pt-8 border-t flex items-center justify-between gap-2 sm:gap-3 font-sans-ui"
        >
          <button
            disabled={!prevChapter}
            onClick={() => prevChapter && onSelectChapter(novel.id, prevChapter.id)}
            style={{ borderColor: theme.border, color: theme.heading }}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-xs sm:text-sm font-medium rounded-lg border disabled:opacity-35 hover:opacity-80 transition-opacity cursor-pointer whitespace-nowrap"
          >
            <ChevronLeft className="w-4 h-4 shrink-0" />
            <span>Chương trước</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setIsChaptersOpen(true)}
              style={{ borderColor: theme.border, color: theme.heading }}
              className="px-2.5 sm:px-3.5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-xs font-medium rounded-lg border tabular-nums hover:opacity-80 cursor-pointer whitespace-nowrap"
              title="Mở mục lục nhảy chương (Phím J)"
            >
              {chapterOrderLabel}
            </button>
            <button
              type="button"
              onClick={scrollToTop}
              style={{ borderColor: theme.border, color: theme.muted }}
              className="p-2.5 sm:p-2 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center rounded-lg border hover:opacity-80 cursor-pointer"
              title="Cuộn lên đầu chương"
              aria-label="Lên đầu trang"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>

          <button
            disabled={!nextChapter}
            onClick={() => nextChapter && onSelectChapter(novel.id, nextChapter.id)}
            style={{ borderColor: theme.border, color: theme.heading }}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-xs sm:text-sm font-medium rounded-lg border disabled:opacity-35 hover:opacity-80 transition-opacity cursor-pointer whitespace-nowrap"
          >
            <span>Chương sau</span>
            <ChevronRight className="w-4 h-4 shrink-0" />
          </button>
        </footer>

        {/* Moderated Chapter Comments & Ratings (3.1) */}
        <ChapterCommunitySection
          novelId={novel.id}
          novelTitle={novel.title}
          chapterId={chapter.id}
          chapterNumber={chapter.number}
          textColor={theme.text}
          mutedColor={theme.muted}
          borderColor={theme.border}
          surfaceBg={theme.surfaceBg}
          accentColor={theme.accent}
        />

      </article>
    </div>
  );

  const paginatedLayoutKey = `${effectivePageMode}|${viewMode}|${settings.fontFamily}|${settings.fontSize}|${settings.lineHeight}|${settings.paragraphSpacing}|${settings.letterSpacing}|${settings.fontWeight}|${settings.textAlign}|${settings.textIndent}|${settings.dropCap}|${chapter.updatedAt}|${translatedParagraphs.length}|${rawParagraphs.length}|${chapter.translatedText?.length || 0}|${chapter.rawText?.length || 0}`;

  const paginatedEdgeToUse = pendingChapterEdgeRef.current;

  const paginatedProse = isPaginated ? (
    <div
      style={{
        fontFamily: fontCss,
        fontSize: `${settings.fontSize}px`,
        lineHeight: settings.lineHeight,
        letterSpacing: `${settings.letterSpacing}em`,
        fontWeight: settings.fontWeight,
        textAlign: settings.textAlign,
      }}
    >
      {/* Chapter Opening Heading inside first column */}
      <div
        style={{ borderColor: theme.border, breakInside: 'avoid' }}
        className="mb-6 pb-4 border-b space-y-1.5"
      >
        <div
          style={{ color: theme.muted }}
          className="font-sans-ui text-[11px] flex flex-wrap items-center gap-1.5 tabular-nums opacity-80"
        >
          <span>{novel.author}</span>
          {wordStats.words > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{wordStats.words.toLocaleString('vi-VN')} chữ</span>
              <span aria-hidden="true">·</span>
              <span>~{wordStats.minutes} phút</span>
            </>
          )}
        </div>
        <h2
          style={{ color: theme.heading }}
          className="font-display text-2xl sm:text-3xl font-semibold leading-tight text-balance"
        >
          {chapter.title}
        </h2>
      </div>

      {viewMode === 'raw' ? (
        rawParagraphs.length === 0 ? (
          <p style={{ color: theme.muted }} className="text-sm italic">
            Chương này chưa có văn bản gốc tiếng Trung.
          </p>
        ) : (
          rawParagraphs.map((para, idx) => (
            <p
              key={`raw-${idx}`}
              data-para-index={idx}
              style={{
                marginBottom: `${settings.paragraphSpacing}px`,
                textIndent: settings.textIndent ? '2em' : undefined,
              }}
              className="leading-relaxed"
            >
              {para}
            </p>
          ))
        )
      ) : viewMode === 'bilingual' ? (
        Array.from({
          length: Math.max(translatedParagraphs.length, rawParagraphs.length),
        }).map((_, idx) => {
          const vi = translatedParagraphs[idx] || '';
          const zh = rawParagraphs[idx] || '';
          return (
            <div
              key={`bi-${idx}`}
              data-para-index={idx}
              style={{
                marginBottom: `${settings.paragraphSpacing}px`,
                breakInside: 'avoid',
              }}
              className="space-y-1"
            >
              {vi && <p>{renderTranslatedText(vi, idx)}</p>}
              {zh && (
                <p
                  style={{ color: theme.muted }}
                  className="text-[0.86em] opacity-80 leading-relaxed"
                >
                  {zh}
                </p>
              )}
            </div>
          );
        })
      ) : translatedParagraphs.length === 0 ? (
        <div
          style={{ borderColor: theme.border, breakInside: 'avoid' }}
          className="py-10 text-center space-y-3 border border-dashed rounded-xl px-4 font-sans-ui"
        >
          <p style={{ color: theme.heading }} className="font-display text-xl">
            Chương này chưa có bản dịch tiếng Việt
          </p>
          {hasTranslatePerm && (
            <button
              type="button"
              onClick={handleTranslateChapter}
              disabled={translating}
              style={{ backgroundColor: theme.accent, color: theme.accentText }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Dịch ngay bằng AI</span>
            </button>
          )}
        </div>
      ) : (
        translatedParagraphs.map((para, idx) => {
          const bookmark = chapterBookmarks.find((b) => b.paragraphIndex === idx);
          return (
            <p
              key={`vi-${idx}`}
              data-para-index={idx}
              style={{
                marginBottom: `${settings.paragraphSpacing}px`,
                textIndent:
                  settings.textIndent && !(settings.dropCap && idx === 0) ? '2em' : undefined,
              }}
              className={
                settings.dropCap && idx === 0
                  ? 'first-letter:text-[2.9em] first-letter:font-display first-letter:font-semibold first-letter:mr-2 first-letter:float-left first-letter:leading-[0.88]'
                  : ''
              }
            >
              {bookmark && (
                <button
                  type="button"
                  onClick={() => openNoteComposer(idx, para)}
                  title={bookmark.note ? `Ghi chú: ${bookmark.note}` : 'Đã đánh dấu đoạn này'}
                  style={{ color: theme.accent }}
                  className="inline-flex items-center mr-1.5 align-middle cursor-pointer hover:opacity-80"
                >
                  <Bookmark className="w-3.5 h-3.5 fill-current" />
                </button>
              )}
              {renderTranslatedText(para, idx)}
            </p>
          );
        })
      )}

      {/* Subtle end-of-chapter marker */}
      {(viewMode === 'raw' ? rawParagraphs.length : Math.max(translatedParagraphs.length, rawParagraphs.length)) > 0 && (
        <div
          style={{ borderColor: theme.border, color: theme.muted, breakInside: 'avoid' }}
          className="mt-8 pt-4 border-t text-center font-sans-ui text-xs space-y-2 opacity-80"
        >
          <div>Hết {chapter.title}</div>
          {nextChapter && (
            <button
              type="button"
              onClick={handlePaginatedNextChapter}
              style={{ color: theme.accent }}
              className="font-semibold hover:underline cursor-pointer"
            >
              Sang chương sau: {nextChapter.title} →
            </button>
          )}
        </div>
      )}
    </div>
  ) : null;

  const readingBody = isPaginated ? (
    <PaginatedBookReader
      ref={paginatedRef}
      pageMode={effectivePageMode as 'single' | 'double'}
      chapterId={chapter.id}
      novelTitle={novel.title}
      chapterTitle={chapter.title}
      theme={theme}
      zenMode={settings.zenMode}
      isLoading={isChapterBodyLoading}
      hasPrevChapter={Boolean(prevChapter)}
      hasNextChapter={Boolean(nextChapter)}
      initialEdge={paginatedEdgeToUse}
      initialParaIndex={
        paginatedEdgeToUse === 'last'
          ? null
          : novelProgress?.paraByChapter?.[chapter.id] ?? null
      }
      layoutKey={paginatedLayoutKey}
      onRequestPrevChapter={handlePaginatedPrevChapter}
      onRequestNextChapter={handlePaginatedNextChapter}
      onPageProgress={handlePaginatedProgress}
    >
      {paginatedProse}
    </PaginatedBookReader>
  ) : (
    chapterSheet
  );

  return (
    <>
      {/* Reading Progress Bar */}
      {settings.showProgressBar && (
        <div
          className={`fixed left-0 right-0 h-[2px] pointer-events-none ${
            settings.zenMode ? 'top-0 z-[60]' : 'top-16 z-30'
          }`}
        >
          <div
            style={{ width: `${scrollPercent}%`, backgroundColor: theme.accent }}
            className="h-full transition-[width] duration-100"
          />
        </div>
      )}

      {settings.zenMode ? (
        /* Distraction-Free Fullscreen Zen Reading Mode */
        <div
          ref={zenScrollRef}
          style={{ backgroundColor: theme.pageBg, color: theme.text }}
          className={`fixed inset-0 z-50 ${
            isPaginated ? 'overflow-hidden flex flex-col' : 'overflow-y-auto'
          }`}
        >
          <div
            style={{
              backgroundColor: theme.pageBg,
              borderColor: theme.border,
              color: theme.heading,
            }}
            className="sticky top-0 z-20 border-b backdrop-blur-sm/95"
          >
            <div className="mx-auto max-w-[1200px] px-5 h-13 flex items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setIsChaptersOpen(true)}
                  style={{ borderColor: theme.border }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium tabular-nums cursor-pointer shrink-0"
                  title="Nhảy chương (J)"
                >
                  <ListOrdered className="w-3.5 h-3.5" />
                  <span>{chapterOrderLabel}</span>
                </button>
                <span className="truncate font-medium opacity-85">{chapter.title}</span>
              </div>

              <div className="hidden lg:block shrink-0">
                <QuickChapterSearchBar
                  chapters={novel.chapters}
                  activeChapterId={chapter.id}
                  onJump={(cId) => onSelectChapter(novel.id, cId)}
                  compact
                  zenTheme={theme}
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span style={{ color: theme.muted }} className="hidden sm:inline tabular-nums">
                  {Math.round(scrollPercent)}%
                  {chapter?.translatedText
                    ? ` · ~${Math.max(
                        1,
                        Math.ceil(
                          ((chapter.translatedText.trim().split(/\s+/).length || 0) *
                            (1 - Math.min(0.99, scrollPercent / 100))) /
                            230
                        )
                      )} phút`
                    : ''}
                </span>

                <div
                  style={{ backgroundColor: theme.surfaceBg }}
                  className="hidden sm:inline-flex items-center p-0.5 rounded-lg"
                >
                  {(
                    [
                      { id: 'translated', label: 'Dịch' },
                      { id: 'bilingual', label: 'Song ngữ' },
                      { id: 'raw', label: 'Gốc' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setViewMode(tab.id)}
                      style={
                        viewMode === tab.id
                          ? { backgroundColor: theme.pageBg, color: theme.heading }
                          : { color: theme.muted }
                      }
                      className="px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer"
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Chọn phông chữ đọc"
                  value={settings.fontFamily}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, fontFamily: e.target.value }))
                  }
                  style={{
                    backgroundColor: theme.surfaceBg,
                    borderColor: theme.border,
                    color: theme.heading,
                  }}
                  className="hidden md:inline-block px-2 py-1 rounded-lg border text-xs max-w-[165px] cursor-pointer focus:outline-none"
                  title="Đổi phông chữ đọc truyện"
                >
                  {BUILTIN_READER_FONTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                  {customFonts.map((cf) => (
                    <option key={cf.id} value={cf.id}>
                      {cf.name}
                    </option>
                  ))}
                </select>

                <div
                  style={{ borderColor: theme.border }}
                  className="inline-flex items-center rounded-lg border px-1 py-0.5 gap-0.5"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSettings((s) => ({
                        ...s,
                        fontSize: clampReaderFontSize(s.fontSize - 1),
                      }))
                    }
                    className="px-1.5 py-0.5 rounded hover:opacity-75 cursor-pointer"
                    title="Giảm cỡ chữ"
                  >
                    A-
                  </button>
                  <input
                    type="number"
                    min={MIN_READER_FONT_SIZE}
                    max={MAX_READER_FONT_SIZE}
                    value={fontSizeDraft}
                    onChange={(e) => handleFontSizeInputChange(e.target.value)}
                    onBlur={(e) => commitFontSizeDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitFontSizeDraft(fontSizeDraft);
                        e.currentTarget.blur();
                      }
                    }}
                    aria-label="Nhập cỡ chữ tùy ý"
                    title={`Nhập cỡ chữ (${MIN_READER_FONT_SIZE}–${MAX_READER_FONT_SIZE}px)`}
                    className="w-8 text-center font-mono-code text-xs tabular-nums bg-transparent focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setSettings((s) => ({
                        ...s,
                        fontSize: clampReaderFontSize(s.fontSize + 1),
                      }))
                    }
                    className="px-1.5 py-0.5 rounded hover:opacity-75 cursor-pointer"
                    title="Tăng cỡ chữ"
                  >
                    A+
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsSearchOpen(true)}
                  style={{ borderColor: theme.border }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer"
                  title="Tìm kiếm xuyên chương (/)"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Tìm</span>
                </button>

                {isAdmin && onBatchUpdateChapters && (
                  <button
                    type="button"
                    onClick={() => openFindReplaceModal('')}
                    style={{ borderColor: theme.border }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer"
                    title="Tìm và thay thế toàn truyện (Ctrl+H)"
                  >
                    <Replace className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">Thay thế</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowTtsBar((v) => !v)}
                  style={
                    showTtsBar || ttsStatus !== 'idle'
                      ? { backgroundColor: theme.accent, color: theme.accentText }
                      : { borderColor: theme.border }
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg cursor-pointer ${
                    showTtsBar || ttsStatus !== 'idle' ? 'font-medium' : 'border'
                  }`}
                  title="Nghe truyện bằng giọng đọc"
                >
                  <Headphones className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Nghe</span>
                </button>

                <div
                  style={{ backgroundColor: theme.surfaceBg }}
                  className="hidden sm:inline-flex items-center p-0.5 rounded-lg"
                  title="Kiểu đọc: Cuộn dọc / 1 trang / 2 trang sách mở"
                >
                  {(
                    [
                      { id: 'scroll', label: 'Cuộn', Icon: ScrollText },
                      { id: 'single', label: '1T', Icon: BookOpen },
                      { id: 'double', label: '2T', Icon: BookOpenText },
                    ] as const
                  ).map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        pendingChapterEdgeRef.current = 'first';
                        setSettings((s) => ({ ...s, pageMode: id }));
                      }}
                      style={
                        effectivePageMode === id
                          ? { backgroundColor: theme.pageBg, color: theme.heading }
                          : { color: theme.muted }
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer"
                      title={
                        id === 'scroll'
                          ? 'Cuộn dọc liên tục'
                          : id === 'single'
                          ? 'Lật 1 trang'
                          : 'Sách mở 2 trang'
                      }
                    >
                      <Icon className="w-3 h-3" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {!isPaginated && (
                  <button
                    type="button"
                    onClick={handleToggleAutoScrollBar}
                    style={
                      showAutoScrollBar || autoScrollActive
                        ? { backgroundColor: theme.accent, color: theme.accentText }
                        : { borderColor: theme.border }
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap ${
                      showAutoScrollBar || autoScrollActive ? 'font-medium' : 'border'
                    }`}
                    title="Cuộn trang tự động (Phím A)"
                  >
                    <ChevronsDown className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">
                      {autoScrollActive ? 'Đang cuộn' : 'Cuộn'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsBookmarksOpen(true)}
                  style={{ borderColor: theme.border }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer tabular-nums"
                  title="Sổ tay dấu trang & ghi chú (B)"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">
                    Sổ tay
                    {(novelProgress?.bookmarks.length || 0) > 0
                      ? ` (${novelProgress?.bookmarks.length})`
                      : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyChapterLink}
                  style={{
                    borderColor: theme.border,
                    color: linkCopied ? theme.accent : theme.text,
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer whitespace-nowrap"
                  title="Sao chép đường dẫn chia sẻ chương này"
                >
                  {linkCopied ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                  <span className="hidden md:inline">{linkCopied ? 'Đã chép' : 'Chép link'}</span>
                </button>

                {isAdmin && isEditMode && onDeleteChapter && (
                  <button
                    type="button"
                    onClick={() => setIsDeleteModalOpen(true)}
                    style={{ borderColor: theme.border }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[#9A3412] dark:text-[#E07A5F] hover:bg-[#9A3412]/10 dark:hover:bg-[#E07A5F]/15 cursor-pointer whitespace-nowrap"
                    title="Xóa chương, bản dịch hoặc bản Raw"
                    aria-label="Xóa chương hiện tại"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">Xóa</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsSettingsOpen(true)}
                  style={{ borderColor: theme.border }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer"
                  title="Cài đặt đọc truyện (S)"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Cài đặt</span>
                </button>

                <button
                  type="button"
                  onClick={toggleZenMode}
                  style={{ backgroundColor: theme.accent, color: theme.accentText }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer"
                  title="Thoát toàn màn hình (Esc / F)"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Thoát</span>
                </button>
              </div>
            </div>
          </div>

          {ttsDeck}
          {readingBody}
        </div>
      ) : (
        /* Standard Integrated Reader View */
        <div className="mx-auto max-w-[1440px] px-2.5 sm:px-7 pt-3 pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:py-8 md:pb-8 space-y-4 sm:space-y-6">
          {/* Reader Workspace Toolbar */}
          <div className="tendly-card p-3 sm:p-4 flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-2.5 sm:gap-3.5">
            <div className="flex items-center gap-2 w-full md:w-auto min-w-0">
              <select
                aria-label="Chọn truyện"
                value={novel.id}
                onChange={(e) => {
                  const target = novels.find((n) => n.id === e.target.value);
                  if (target && target.chapters[0]) {
                    onSelectChapter(target.id, target.chapters[0].id);
                  }
                }}
                className="h-9 px-3 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card-2)] text-[var(--ink)] min-w-0 flex-1 md:flex-none max-w-[42vw] md:max-w-none truncate focus:outline-none focus:border-[var(--accent)]"
              >
                {novels.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ))}
              </select>

              <select
                aria-label="Chọn chương"
                value={chapter.id}
                onChange={(e) => onSelectChapter(novel.id, e.target.value)}
                className="h-9 px-3 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card-2)] text-[var(--ink)] min-w-0 flex-1 md:flex-none md:max-w-[240px] truncate focus:outline-none focus:border-[var(--accent)]"
              >
                {novel.chapters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setIsChaptersOpen(true)}
                className="hidden md:inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] hover:bg-[var(--card-2)] tabular-nums whitespace-nowrap shrink-0 cursor-pointer"
                title="Mục lục & nhảy chương (Phím J)"
              >
                <ListOrdered className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                <span>{chapterOrderLabel}</span>
              </button>
            </div>

            <QuickChapterSearchBar
              chapters={novel.chapters}
              activeChapterId={chapter.id}
              onJump={(cId) => onSelectChapter(novel.id, cId)}
            />

            {/* Reading Mode & Ergonomic Controls (horizontally scrollable on mobile) */}
            <div className="flex flex-nowrap md:flex-wrap items-center gap-2 overflow-x-auto md:overflow-visible pb-0.5 md:pb-0 -mx-1 px-1 md:mx-0 md:px-0">
              <div className="inline-flex items-center p-1 rounded-full border border-[var(--line)] bg-[var(--card-2)]">
                {(
                  [
                    { id: 'translated', label: 'Bản dịch' },
                    { id: 'bilingual', label: 'Song ngữ' },
                    { id: 'raw', label: 'Bản gốc' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setViewMode(tab.id);
                      setActiveParaIdx(null);
                    }}
                    className={`px-3 py-1 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      viewMode === tab.id
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-xs'
                        : 'text-[var(--muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div
                className="inline-flex items-center p-1 rounded-full border border-[var(--line)] bg-[var(--card-2)] shrink-0"
                role="group"
                aria-label="Kiểu đọc trang"
              >
                {(
                  [
                    { id: 'scroll', label: 'Cuộn', title: 'Cuộn dọc liên tục', Icon: ScrollText },
                    { id: 'single', label: '1 trang', title: 'Đọc lật 1 trang', Icon: BookOpen },
                    { id: 'double', label: '2 trang', title: 'Sách mở 2 trang lật qua phải', Icon: BookOpenText },
                  ] as const
                ).map(({ id, label, title, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    title={title}
                    onClick={() => {
                      pendingChapterEdgeRef.current = 'first';
                      setSettings((s) => ({ ...s, pageMode: id }));
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      effectivePageMode === id
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-xs'
                        : 'text-[var(--muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{label}</span>
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-1.5 h-9 border border-[var(--line-2)] rounded-full px-3 bg-[var(--card-2)]">
                <Type className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                <select
                  aria-label="Phông chữ đọc truyện"
                  value={settings.fontFamily}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, fontFamily: e.target.value }))
                  }
                  className="bg-transparent text-xs font-medium text-[var(--ink)] max-w-[155px] focus:outline-none cursor-pointer"
                  title="Chọn phông chữ đọc truyện"
                >
                  {BUILTIN_READER_FONTS.map((f) => (
                    <option
                      key={f.id}
                      value={f.id}
                      className="bg-[var(--card)]"
                    >
                      {f.label}
                    </option>
                  ))}
                  {customFonts.map((cf) => (
                    <option
                      key={cf.id}
                      value={cf.id}
                      className="bg-[var(--card)]"
                    >
                      {cf.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="inline-flex items-center gap-1 border border-[var(--line-2)] rounded-lg px-2 py-1 bg-[var(--card)]">
                <button
                  type="button"
                  onClick={() =>
                    setSettings((s) => ({
                      ...s,
                      fontSize: clampReaderFontSize(s.fontSize - 1),
                    }))
                  }
                  className="px-1.5 text-xs font-medium text-[var(--muted)] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                  title="Giảm cỡ chữ"
                >
                  A-
                </button>
                <div className="inline-flex items-center">
                  <input
                    type="number"
                    min={MIN_READER_FONT_SIZE}
                    max={MAX_READER_FONT_SIZE}
                    value={fontSizeDraft}
                    onChange={(e) => handleFontSizeInputChange(e.target.value)}
                    onBlur={(e) => commitFontSizeDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitFontSizeDraft(fontSizeDraft);
                        e.currentTarget.blur();
                      }
                    }}
                    aria-label="Cỡ chữ tùy ý (px)"
                    title={`Nhập cỡ chữ tùy ý (${MIN_READER_FONT_SIZE}–${MAX_READER_FONT_SIZE}px)`}
                    className="w-9 text-center text-xs font-mono-code text-[var(--ink)] bg-transparent tabular-nums focus:outline-none"
                  />
                  <span className="text-[11px] text-[var(--muted)] pr-0.5">
                    px
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setSettings((s) => ({
                      ...s,
                      fontSize: clampReaderFontSize(s.fontSize + 1),
                    }))
                  }
                  className="px-1.5 text-xs font-medium text-[var(--muted)] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                  title="Tăng cỡ chữ"
                >
                  A+
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowTypographyBar((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showTypographyBar
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'border border-[var(--accent)]/35 text-[var(--accent-text)] hover:bg-[var(--accent)]/18'
                }`}
                title="Mở bảng tùy chỉnh phông chữ & cỡ chữ nhanh ngay trên trang đọc"
              >
                <Type className="w-3.5 h-3.5" />
                <span>Chữ &amp; Cỡ</span>
              </button>

              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Cài đặt nâng cao giao diện đọc (Phím S)"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Cài đặt</span>
              </button>

              <button
                type="button"
                onClick={toggleZenMode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Đọc toàn màn hình tập trung (Phím F)"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Toàn màn hình</span>
              </button>

              <button
                type="button"
                onClick={onToggleDark}
                aria-label="Chuyển chế độ Tuyên Chỉ / Đêm Mặc Thạch"
                className="p-2 rounded-lg border border-[var(--line-2)] text-[var(--muted)] hover:bg-[var(--card-2)] transition-colors cursor-pointer"
                title={isDark ? 'Chuyển sang giấy Tuyên Chỉ sáng' : 'Chuyển sang Mặc Thạch tối'}
              >
                {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              {onToggleAutoNightMode && (
                <button
                  type="button"
                  onClick={onToggleAutoNightMode}
                  aria-pressed={autoNightMode}
                  aria-label="Tự động chế độ đêm (21:00–06:00)"
                  title={
                    autoNightMode
                      ? 'Đang bật tự động chế độ đêm (21:00–06:00)'
                      : 'Tự động chuyển sang tối lúc 21:00–06:00'
                  }
                  className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                    autoNightMode
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--line-2)] text-[var(--muted)] hover:bg-[var(--card-2)]'
                  }`}
                >
                  <Clock className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleToggleOrientationLock()}
                aria-pressed={orientationLocked}
                aria-label={orientationLocked ? 'Mở khóa xoay màn hình' : 'Khóa xoay màn hình dọc'}
                title={orientationLocked ? 'Mở khóa xoay màn hình' : 'Khóa xoay màn hình dọc khi đọc'}
                className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                  orientationLocked
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'border-[var(--line-2)] text-[var(--muted)] hover:bg-[var(--card-2)]'
                }`}
              >
                {orientationLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => setIsSearchOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Tìm kiếm từ khóa xuyên suốt toàn bộ chương (Phím /)"
              >
                <Search className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                <span>Tìm trong truyện</span>
              </button>

              {(isAdmin || hasTranslatePerm) && (
                <button
                  type="button"
                  onClick={() => {
                    setIsEditMode((v) => {
                      const next = !v;
                      if (!next) setShowTranslateBar(false);
                      return next;
                    });
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isEditMode
                      ? 'border-[#B45309]/60 bg-[#FEF3C7] text-[#92400E] dark:bg-[#451A03]/50 dark:text-[#FCD34D]'
                      : 'border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)]'
                  }`}
                  title={
                    isEditMode
                      ? 'Quay lại Chế độ Đọc (ẩn các công cụ chỉnh sửa / xóa)'
                      : 'Bật Chế độ Chỉnh sửa để hiện nút Dịch AI, Tìm & Thay, Rà soát và Xóa chương'
                  }
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{isEditMode ? 'Đang chỉnh sửa' : 'Chỉnh sửa'}</span>
                </button>
              )}

              {isAdmin && isEditMode && onBatchUpdateChapters && (
                <button
                  type="button"
                  onClick={() => openFindReplaceModal('')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="Tìm và thay thế cụm từ xuyên suốt toàn bộ truyện (Phím Ctrl+H)"
                >
                  <Replace className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                  <span>Tìm &amp; Thay</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowTtsBar((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showTtsBar || ttsStatus !== 'idle'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)]'
                }`}
                title="Nghe truyện bằng giọng đọc trình duyệt (Web Speech API)"
              >
                <Headphones className="w-3.5 h-3.5" />
                <span>{ttsStatus === 'playing' ? 'Đang phát' : 'Nghe truyện'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleAutoScrollBar}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showAutoScrollBar || autoScrollActive
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)]'
                }`}
                title="Cuộn trang tự động với thanh chỉnh tốc độ đọc (Phím A)"
              >
                <ChevronsDown className="w-3.5 h-3.5" />
                <span>{autoScrollActive ? 'Đang cuộn' : 'Cuộn tự động'}</span>
              </button>

              {hasTranslatePerm && isEditMode && (
                <button
                  type="button"
                  onClick={onOpenAuditor}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#9A3412]/30 dark:border-[#E07A5F]/40 text-[#9A3412] dark:text-[#E07A5F] hover:bg-[#9A3412]/5 dark:hover:bg-[#E07A5F]/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <SearchCheck className="w-3.5 h-3.5" />
                  <span className="tabular-nums">
                    {scanStats && scanStats.totalOccurrences > 0
                      ? `Rà soát (${scanStats.totalOccurrences} sót)`
                      : 'Rà soát Hán tự'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsBookmarksOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
                title="Mở Sổ tay dấu trang & ghi chú cá nhân (Phím B)"
              >
                <Bookmark className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                <span>
                  Dấu trang
                  {(novelProgress?.bookmarks.length || 0) > 0
                    ? ` (${novelProgress?.bookmarks.length})`
                    : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={handleCopyChapterLink}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  linkCopied
                    ? 'border-[var(--accent)] text-[var(--accent-text)] bg-[var(--accent)]/12'
                    : 'border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)]'
                }`}
                title="Sao chép đường dẫn chia sẻ chương này"
              >
                {linkCopied ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                <span>{linkCopied ? 'Đã chép link' : 'Chép link'}</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => onExportNovel(novel.id, chapter.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Xuất file</span>
                </button>
              )}

              {(isAdmin || hasTranslatePerm) && isEditMode && (
                <button
                  type="button"
                  onClick={() => setIsRevisionsOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--muted)] hover:bg-[var(--card-2)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="Xem & khôi phục 5 bản lưu gần nhất của chương"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Bản lưu</span>
                </button>
              )}

              {hasTranslatePerm && isEditMode && (
                <button
                  type="button"
                  onClick={() => setShowTranslateBar((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    showTranslateBar
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'border border-[var(--line-2)] text-[var(--muted)] hover:bg-[var(--card-2)]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Dịch AI</span>
                </button>
              )}

              {isAdmin && isEditMode && onDeleteChapter && (
                <button
                  type="button"
                  onClick={() => setIsDeleteModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#9A3412]/35 dark:border-[#E07A5F]/40 text-[#9A3412] dark:text-[#E07A5F] hover:bg-[#9A3412]/10 dark:hover:bg-[#E07A5F]/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="Xóa chương, bản dịch hoặc bản Raw"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa chương</span>
                </button>
              )}
            </div>
          </div>

          {isEditMode && (isAdmin || hasTranslatePerm) && (
            <div className="px-4 py-2 rounded-xl border border-[#B45309]/45 bg-[#FEF3C7]/65 dark:bg-[#451A03]/35 text-xs text-[#92400E] dark:text-[#FCD34D] flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Edit3 className="w-3.5 h-3.5 shrink-0" />
                <span>Đang bật Chế độ chỉnh sửa — hãy cẩn trọng khi xóa hoặc thay thế hàng loạt.</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setIsEditMode(false);
                  setShowTranslateBar(false);
                }}
                className="px-2.5 py-1 rounded-md border border-[#B45309]/40 bg-white/70 dark:bg-black/25 text-[11px] font-semibold cursor-pointer hover:opacity-85"
              >
                Về Chế độ Đọc
              </button>
            </div>
          )}

          {/* Inline Quick Font & Arbitrary Font Size Customizer Bar */}
          {showTypographyBar && (
            <div className="p-4 sm:p-5 rounded-xl border border-[var(--line)] bg-[var(--card-2)]/80 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-[var(--muted)]">
                  Xem trước trực tiếp trên trang truyện · Chọn phông chữ &amp; cỡ chữ tùy ý
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setIsSettingsOpen(true)}
                    className="text-xs text-[var(--accent-text)] hover:underline cursor-pointer"
                  >
                    Mở cài đặt nâng cao (Màu giấy, lề, Drop Cap...) →
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTypographyBar(false)}
                    aria-label="Đóng thanh tùy chỉnh chữ"
                    className="text-[#6B655E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Font family visual cards */}
                <div className="lg:col-span-7 space-y-2">
                  <div className="text-xs font-medium text-[var(--muted)]">
                    Phông chữ đọc truyện
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {BUILTIN_READER_FONTS.map((f) => {
                      const active = settings.fontFamily === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setSettings((s) => ({ ...s, fontFamily: f.id }))}
                          style={{ fontFamily: f.cssFamily }}
                          className={`px-3 py-1.5 rounded-lg border text-sm transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--ink)] font-semibold'
                              : 'border-[var(--line-2)] bg-[var(--page)] text-[var(--muted)] hover:border-[var(--accent)]/50'
                          }`}
                          title={f.note}
                        >
                          {f.label}
                        </button>
                      );
                    })}
                    {customFonts.map((cf) => {
                      const active = settings.fontFamily === cf.id;
                      return (
                        <button
                          key={cf.id}
                          type="button"
                          onClick={() => setSettings((s) => ({ ...s, fontFamily: cf.id }))}
                          style={{ fontFamily: `"${cf.family}", serif` }}
                          className={`px-3 py-1.5 rounded-lg border text-sm transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--ink)] font-semibold'
                              : 'border-[var(--line-2)] bg-[var(--page)] text-[var(--muted)]'
                          }`}
                        >
                          {cf.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Arbitrary font size slider + direct input + quick sizes */}
                <div className="lg:col-span-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--muted)]">
                      Cỡ chữ tùy ý ({MIN_READER_FONT_SIZE}–{MAX_READER_FONT_SIZE}px)
                    </span>
                    <div className="inline-flex items-center gap-1 rounded-md border border-[var(--line-2)] bg-[var(--page)] px-2 py-0.5">
                      <input
                        type="number"
                        min={MIN_READER_FONT_SIZE}
                        max={MAX_READER_FONT_SIZE}
                        value={fontSizeDraft}
                        onChange={(e) => handleFontSizeInputChange(e.target.value)}
                        onBlur={(e) => commitFontSizeDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            commitFontSizeDraft(fontSizeDraft);
                            e.currentTarget.blur();
                          }
                        }}
                        aria-label="Nhập số cỡ chữ tùy ý"
                        className="w-10 text-center font-mono-code text-xs text-[var(--ink)] bg-transparent tabular-nums focus:outline-none"
                      />
                      <span className="text-[11px] text-[var(--muted)]">px</span>
                    </div>
                  </div>

                  <input
                    type="range"
                    min={MIN_READER_FONT_SIZE}
                    max={MAX_READER_FONT_SIZE}
                    step={1}
                    value={settings.fontSize}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, fontSize: Number(e.target.value) }))
                    }
                    aria-label="Thanh trượt cỡ chữ"
                    className="w-full accent-[var(--accent)] dark:accent-[#4D8B76] cursor-pointer"
                  />

                  <div className="flex flex-wrap items-center gap-1.5">
                    {[15, 17, 19, 22, 26, 30, 36].map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setSettings((s) => ({ ...s, fontSize: sz }))}
                        className={`px-2 py-0.5 text-[11px] font-mono-code rounded border tabular-nums cursor-pointer transition-colors ${
                          settings.fontSize === sz
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]'
                            : 'border-[var(--line-2)] text-[var(--muted)] hover:text-[#1C1917] dark:hover:text-[#EAE6DF]'
                        }`}
                      >
                        {sz}px
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Collapsible Translation Bar (Translator permission) */}
          {hasTranslatePerm && (showTranslateBar || !chapter.translatedText.trim()) && (
            <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 rounded-xl border border-[var(--line)] bg-[var(--card-2)]/70">
              <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
                <Languages className="w-4 h-4 text-[var(--accent-text)]" />
                <span>
                  Nguồn dịch:{' '}
                  <strong className="font-medium text-[var(--ink)]">
                    {aiConfig.primarySlot.provider === 'gemini'
                      ? `Gemini (${aiConfig.primarySlot.model})`
                      : aiConfig.primarySlot.provider === 'index_translate'
                      ? `Index-Translate (${aiConfig.primarySlot.model})`
                      : `XingchiAPI (${aiConfig.primarySlot.model})`}
                    {aiConfig.autoFallback && aiConfig.secondarySlot?.model
                      ? ` · Phụ: ${
                          aiConfig.secondarySlot.provider === 'gemini'
                            ? 'Gemini'
                            : aiConfig.secondarySlot.provider === 'index_translate'
                            ? 'Index-Translate'
                            : 'XingchiAPI'
                        } (${aiConfig.secondarySlot.model})`
                      : ''}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <select
                  aria-label="Văn phong dịch"
                  value={style === 'literary' ? 'chinh_van' : style}
                  onChange={(e) => handleStyleChange(e.target.value as TranslationStyle)}
                  className="bg-transparent border-b border-[var(--line-2)] py-0.5 text-xs text-[var(--ink)] focus:outline-none cursor-pointer"
                >
                  {TRANSLATION_STYLE_META.map((item) => (
                    <option key={item.id} value={item.id} className="bg-[var(--card)]">
                      {item.label}
                    </option>
                  ))}
                </select>
                {activeReferenceSample && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[var(--accent-text)]">
                      Mẫu: {activeReferenceSample.novelTitle}
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={confirmDiffBeforeOverwrite}
                    onChange={(e) => setConfirmDiffBeforeOverwrite(e.target.checked)}
                    className="rounded accent-[var(--accent)]"
                  />
                  <span>Xem Diff trước khi ghi đè</span>
                </label>

                <button
                  type="button"
                  onClick={handleTranslateChapter}
                  disabled={translating || !chapter.rawText.trim()}
                  className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-medium rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-50 dark:bg-[#4D8B76]  transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {translating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Đang chuyển ngữ...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {chapter.translatedText.trim()
                          ? 'Dịch lại chương bằng AI'
                          : 'Dịch chương này bằng AI'}
                      </span>
                    </>
                  )}
                </button>
                {translating && (
                  <button
                    type="button"
                    onClick={handleCancelTranslateChapter}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#9A3412]/40 text-[var(--bad)] hover:bg-[#9A3412]/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Hủy</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {ttsDeck}

          {statusMsg && (
            <div className="px-4 py-2.5 text-xs rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/5 text-[var(--accent-text)] flex items-center justify-between gap-2">
              <span>{statusMsg}</span>
              <button
                type="button"
                onClick={() => setStatusMsg(null)}
                aria-label="Đóng thông báo"
                className="cursor-pointer opacity-70 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="px-4 py-2.5 text-xs rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/5 text-[var(--bad)] flex items-center justify-between gap-2">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                aria-label="Đóng thông báo lỗi"
                className="cursor-pointer opacity-70 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Reading Paper Canvas */}
          {readingBody}
        </div>
      )}

      {/* Floating Auto-Scroll Speed Control Bar */}
      {showAutoScrollBar && (
        <div
          role="region"
          aria-label="Thanh điều chỉnh tốc độ cuộn trang tự động"
          style={{
            backgroundColor: theme.surfaceBg,
            borderColor: theme.border,
            color: theme.text,
          }}
          className={`fixed bottom-[72px] md:bottom-4 left-1/2 -translate-x-1/2 w-[min(94vw,660px)] px-3.5 py-2.5 rounded-xl border shadow-lg text-xs flex flex-wrap items-center justify-between gap-2.5 ${
            settings.zenMode ? 'z-[55]' : 'z-40'
          }`}
        >
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAutoScrollActive((v) => !v)}
              style={{
                backgroundColor: theme.accent,
                color: theme.accentText,
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium whitespace-nowrap shrink-0 cursor-pointer"
              title={autoScrollActive ? 'Tạm dừng cuộn (Phím A để tắt)' : 'Tiếp tục cuộn tự động'}
            >
              {autoScrollActive ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Tạm dừng</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Tiếp tục</span>
                </>
              )}
            </button>

            <span
              style={{ color: theme.muted }}
              className="hidden sm:inline tabular-nums whitespace-nowrap"
            >
              {Math.round(scrollPercent)}%
            </span>
          </div>

          <div className="flex-1 min-w-[180px] flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setSettings((s) => ({
                  ...s,
                  autoScrollSpeed: clampAutoScrollSpeed((s.autoScrollSpeed || 45) - 5),
                }))
              }
              style={{ borderColor: theme.border }}
              className="p-1.5 rounded-md border hover:opacity-80 cursor-pointer shrink-0"
              title="Giảm tốc độ cuộn"
              aria-label="Giảm tốc độ cuộn"
            >
              <Minus className="w-3 h-3" />
            </button>

            <input
              type="range"
              aria-label="Tốc độ cuộn trang tự động"
              min={MIN_AUTO_SCROLL_SPEED}
              max={MAX_AUTO_SCROLL_SPEED}
              step={5}
              value={clampAutoScrollSpeed(settings.autoScrollSpeed)}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  autoScrollSpeed: clampAutoScrollSpeed(Number(e.target.value)),
                }))
              }
              style={{ accentColor: theme.accent }}
              className="flex-1 min-w-[80px] cursor-pointer"
            />

            <button
              type="button"
              onClick={() =>
                setSettings((s) => ({
                  ...s,
                  autoScrollSpeed: clampAutoScrollSpeed((s.autoScrollSpeed || 45) + 5),
                }))
              }
              style={{ borderColor: theme.border }}
              className="p-1.5 rounded-md border hover:opacity-80 cursor-pointer shrink-0"
              title="Tăng tốc độ cuộn"
              aria-label="Tăng tốc độ cuộn"
            >
              <Plus className="w-3 h-3" />
            </button>

            <span className="font-mono-code tabular-nums whitespace-nowrap shrink-0 text-[11px] min-w-[84px] text-right">
              {clampAutoScrollSpeed(settings.autoScrollSpeed)} px/s ·{' '}
              {settings.autoScrollSpeed <= 30
                ? 'Chậm'
                : settings.autoScrollSpeed <= 75
                ? 'Vừa'
                : settings.autoScrollSpeed <= 135
                ? 'Nhanh'
                : 'Rất nhanh'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap"
              title="Tự chuyển sang chương tiếp theo khi cuộn hết chương"
            >
              <input
                type="checkbox"
                checked={Boolean(settings.autoScrollAutoNextChapter)}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    autoScrollAutoNextChapter: e.target.checked,
                  }))
                }
                style={{ accentColor: theme.accent }}
                className="rounded cursor-pointer"
              />
              <span>Qua chương</span>
            </label>

            <button
              type="button"
              onClick={() => {
                setAutoScrollActive(false);
                setShowAutoScrollBar(false);
              }}
              aria-label="Đóng thanh cuộn tự động"
              title="Đóng thanh cuộn tự động"
              className="p-1.5 rounded-md opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Inline Glossary Lookup Card on Text Selection */}
      {lookupTerm && !showAutoScrollBar && (
        <div
          ref={lookupCardRef}
          role="region"
          aria-label="Tra cứu nhanh từ điển"
          style={{
            backgroundColor: theme.surfaceBg,
            borderColor: theme.border,
            color: theme.text,
          }}
          className={`fixed bottom-[76px] md:bottom-5 left-1/2 -translate-x-1/2 w-[min(94vw,540px)] max-h-[75vh] overflow-y-auto rounded-xl border shadow-xl p-3.5 space-y-2.5 font-sans-ui text-xs ${
            settings.zenMode ? 'z-[56]' : 'z-40'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div style={{ color: theme.muted }} className="text-[10.5px] uppercase tracking-wider font-semibold">
                Tra nhanh từ điển
              </div>
              <div style={{ color: theme.heading }} className="text-sm font-semibold truncate">
                “{lookupTerm}”
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1 shrink-0">
              {isAdmin && onBatchUpdateChapters && (
                <button
                  type="button"
                  onClick={() => {
                    const selected = lookupTerm;
                    setQuickNoteOpen(false);
                    setQuickAddOpen(false);
                    setInlinePolishOpen(false);
                    setLookupTerm('');
                    openFindReplaceModal(selected, viewMode === 'raw' ? 'raw' : 'translated');
                  }}
                  style={{
                    borderColor: theme.border,
                    color: theme.heading,
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border hover:opacity-80 cursor-pointer text-[11px]"
                  title="Mở Tìm & Thay thế toàn truyện với cụm từ đã bôi đen (Ctrl+H)"
                >
                  <Replace className="w-3 h-3" />
                  <span>Thay thế</span>
                </button>
              )}
              {hasTranslatePerm && chapter?.translatedText && (
                <button
                  type="button"
                  onClick={() => {
                    setInlinePolishOpen((v) => !v);
                    setQuickNoteOpen(false);
                    setQuickAddOpen(false);
                  }}
                  style={{
                    borderColor: inlinePolishOpen ? theme.accent : theme.border,
                    color: inlinePolishOpen ? theme.accent : theme.heading,
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border hover:opacity-80 cursor-pointer text-[11px]"
                  title="Chỉnh mượt đoạn bôi đen bằng AI"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Chỉnh mượt</span>
                </button>
              )}
              {isAdmin && onAddGlossaryEntry && (
                <button
                  type="button"
                  onClick={() => {
                    setQuickAddOpen((v) => !v);
                    setQuickNoteOpen(false);
                    setInlinePolishOpen(false);
                  }}
                  style={{
                    borderColor: quickAddOpen ? theme.accent : theme.border,
                    color: quickAddOpen ? theme.accent : theme.heading,
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border hover:opacity-80 cursor-pointer text-[11px]"
                  title="Thêm hoặc sửa nhanh thuật ngữ này trong từ điển"
                >
                  <Plus className="w-3 h-3" />
                  <span>Từ điển</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setQuickNoteOpen((v) => !v);
                  setQuickAddOpen(false);
                  setInlinePolishOpen(false);
                  setReportOpen(false);
                  setQuickNoteSaved(false);
                }}
                style={{
                  borderColor: quickNoteSaved || quickNoteOpen ? theme.accent : theme.border,
                  color: quickNoteSaved || quickNoteOpen ? theme.accent : theme.heading,
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border hover:opacity-80 cursor-pointer text-[11px]"
                title="Đánh dấu & ghi chú đoạn đã bôi đen"
              >
                <Bookmark className="w-3 h-3" />
                <span>{quickNoteSaved ? 'Đã lưu' : 'Ghi chú'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setReportOpen((v) => !v);
                  setQuickNoteOpen(false);
                  setQuickAddOpen(false);
                  setInlinePolishOpen(false);
                  setReportSaved(false);
                }}
                style={{
                  borderColor: reportSaved || reportOpen ? '#b4432f' : theme.border,
                  color: reportSaved || reportOpen ? '#b4432f' : theme.muted,
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border hover:opacity-80 cursor-pointer text-[11px]"
                title="Báo lỗi dịch ở đoạn văn này"
              >
                <Flag className="w-3 h-3" />
                <span>{reportSaved ? 'Đã báo' : 'Báo lỗi'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    void navigator.clipboard?.writeText(lookupTerm);
                    setLookupCopied(true);
                    window.setTimeout(() => setLookupCopied(false), 1500);
                  } catch {
                    // ignore
                  }
                }}
                style={{ borderColor: theme.border, color: lookupCopied ? theme.accent : theme.muted }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border hover:opacity-80 cursor-pointer text-[11px]"
                title="Sao chép từ đã chọn"
              >
                {lookupCopied && <Check className="w-3 h-3" />}
                <span>{lookupCopied ? 'Đã chép' : 'Chép'}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsSearchOpen(true)}
                style={{ borderColor: theme.border, color: theme.heading }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border hover:opacity-80 cursor-pointer text-[11px]"
                title="Tìm xuyên suốt truyện"
              >
                <Search className="w-3 h-3" />
                <span>Tìm</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setLookupTerm('');
                  setQuickAddOpen(false);
                  setQuickNoteOpen(false);
                  setInlinePolishOpen(false);
                }}
                aria-label="Đóng tra cứu"
                className="p-1 rounded-md opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>


          {inlinePolishOpen && hasTranslatePerm && novel && chapter && (
            <div
              style={{ borderColor: theme.border }}
              className="rounded-lg border p-2.5 space-y-2 bg-black/[0.02] dark:bg-white/[0.03]"
            >
              <div style={{ color: theme.heading }} className="text-[11px] font-semibold">
                Chọn giọng văn AI chỉnh mượt đoạn đang bôi đen:
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { tone: 'smooth', label: 'Mượt thuần Việt' },
                    { tone: 'classical', label: 'Cổ phong' },
                    { tone: 'concise', label: 'Súc tích' },
                  ] as Array<{ tone: InlinePolishTone; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.tone}
                    type="button"
                    disabled={inlinePolishBusy}
                    onClick={async () => {
                      const targetText = lookupTerm.trim();
                      if (!targetText || !chapter.translatedText) return;
                      setInlinePolishBusy(true);
                      setErrorMsg(null);
                      try {
                        const { systemInstruction, prompt } = buildInlinePolishPrompt({
                          selectedText: targetText,
                          tone: opt.tone,
                        });
                        const res = await runAICompletion(
                          prompt,
                          systemInstruction,
                          aiConfig,
                          onKeyAttempts
                        );
                        const polished = res.text.trim().replace(/^["“]|["”]$/g, '');
                        if (!polished) {
                          setErrorMsg('AI không trả về văn bản hiệu đính.');
                          return;
                        }
                        setPendingDiff({
                          kind: 'selection',
                          oldText: targetText,
                          newText: polished,
                          metaLabel: `${opt.label} · ${res.provider.toUpperCase()} (${res.model})`,
                        });
                        setInlinePolishOpen(false);
                      } catch (err) {
                        setErrorMsg(
                          err instanceof Error ? err.message : 'Lỗi khi chỉnh mượt bằng AI.'
                        );
                      } finally {
                        setInlinePolishBusy(false);
                      }
                    }}
                    style={{ borderColor: theme.accent, color: theme.accent }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium hover:opacity-85 disabled:opacity-50 cursor-pointer"
                  >
                    {inlinePolishBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {quickNoteOpen && novel && chapter && (
            <div
              style={{ borderColor: theme.border }}
              className="rounded-lg border p-2.5 space-y-2 bg-black/[0.02] dark:bg-white/[0.03]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span style={{ color: theme.heading }} className="font-semibold text-[11px]">
                  Đánh dấu &amp; ghi chú đoạn trích
                </span>
                <select
                  aria-label="Phân loại ghi chú"
                  value={quickNoteCategory}
                  onChange={(e) => setQuickNoteCategory(e.target.value as BookmarkCategory)}
                  style={{
                    borderColor: theme.border,
                    backgroundColor: theme.surfaceBg,
                    color: theme.text,
                  }}
                  className="px-2 py-0.5 rounded border text-[11px]"
                >
                  {BOOKMARK_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={2}
                value={quickNoteText}
                onChange={(e) => setQuickNoteText(e.target.value)}
                placeholder="Ghi chú ngắn (có thể để trống nếu chỉ lưu trích dẫn)..."
                style={{
                  borderColor: theme.border,
                  backgroundColor: theme.surfaceBg,
                  color: theme.text,
                }}
                className="w-full px-2 py-1.5 rounded border text-[11.5px] resize-none"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setQuickNoteOpen(false)}
                  style={{ color: theme.muted }}
                  className="px-2 py-1 rounded text-[11px] hover:opacity-80 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const now = Date.now();
                    const bookmark: ReadingBookmark = {
                      id: `bm-${now}-${lookupParaIdx}`,
                      chapterId: chapter.id,
                      paragraphIndex: lookupParaIdx,
                      excerpt: lookupTerm.slice(0, 500),
                      note: quickNoteText.trim(),
                      category: quickNoteCategory,
                      createdAt: now,
                      updatedAt: now,
                    };
                    setProgressMap((prev) => {
                      const cur = prev[novel.id] || {
                        novelId: novel.id,
                        lastChapterId: chapter.id,
                        scrollByChapter: {},
                        readChapterIds: [chapter.id],
                        bookmarks: [],
                        updatedAt: now,
                      };
                      return {
                        ...prev,
                        [novel.id]: {
                          ...cur,
                          bookmarks: [bookmark, ...cur.bookmarks],
                          updatedAt: now,
                        },
                      };
                    });
                    setQuickNoteOpen(false);
                    setQuickNoteSaved(true);
                    setQuickNoteText('');
                    setStatusMsg('Đã lưu trích dẫn & ghi chú vào mục Đánh dấu.');
                  }}
                  style={{ backgroundColor: theme.accent, color: '#FBF9F5' }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold hover:opacity-90 cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  <span>Lưu đánh dấu</span>
                </button>
              </div>
            </div>
          )}

          {reportOpen && novel && chapter && (
            <div
              style={{ borderColor: theme.border }}
              className="rounded-lg border p-2.5 space-y-2 bg-black/[0.02] dark:bg-white/[0.03]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span style={{ color: '#b4432f' }} className="font-semibold text-[11px]">
                  Báo lỗi dịch cho biên tập viên
                </span>
                <select
                  aria-label="Loại lỗi dịch"
                  value={reportCategory}
                  onChange={(e) => setReportCategory(e.target.value as TranslationReportCategory)}
                  style={{
                    borderColor: theme.border,
                    backgroundColor: theme.surfaceBg,
                    color: theme.text,
                  }}
                  className="px-2 py-0.5 rounded border text-[11px]"
                >
                  {(Object.keys(REPORT_CATEGORY_LABEL) as TranslationReportCategory[]).map((k) => (
                    <option key={k} value={k}>
                      {REPORT_CATEGORY_LABEL[k]}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={2}
                value={reportNote}
                onChange={(e) => setReportNote(e.target.value)}
                placeholder="Mô tả lỗi hoặc gợi ý sửa ngắn gọn (không bắt buộc)..."
                style={{
                  borderColor: theme.border,
                  backgroundColor: theme.surfaceBg,
                  color: theme.text,
                }}
                className="w-full px-2 py-1.5 rounded border text-[11.5px] resize-none"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  style={{ color: theme.muted }}
                  className="px-2 py-1 rounded text-[11px] hover:opacity-80 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    addTranslationReport({
                      novelId: novel.id,
                      novelTitle: novel.title,
                      chapterId: chapter.id,
                      chapterNumber: chapter.number,
                      chapterTitle: chapter.title,
                      paragraphIndex: lookupParaIdx,
                      excerpt: lookupTerm,
                      note: reportNote,
                      category: reportCategory,
                    });
                    setReportOpen(false);
                    setReportSaved(true);
                    setReportNote('');
                    setStatusMsg('Đã gửi báo lỗi dịch vào hàng chờ Rà soát.');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#b4432f] text-white text-[11px] font-semibold hover:opacity-90 cursor-pointer"
                >
                  <Flag className="w-3 h-3" />
                  <span>Gửi báo lỗi</span>
                </button>
              </div>
            </div>
          )}

          {lookupMatches.length > 0 ? (
            <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
              {lookupMatches.map((entry) => (
                <div
                  key={entry.id}
                  style={{ borderColor: theme.border }}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border bg-black/[0.02] dark:bg-white/[0.03]"
                >
                  <div className="min-w-0">
                    <span style={{ color: theme.heading }} className="font-semibold">
                      {entry.vietnamese}
                    </span>
                    <span style={{ color: theme.muted }} className="mx-1.5">
                      ↔
                    </span>
                    <span style={{ color: theme.accent }} className="font-medium">
                      {entry.hanzi}
                    </span>
                  </div>
                  <span
                    style={{ borderColor: theme.border, color: theme.muted }}
                    className="shrink-0 text-[10px] px-1.5 py-0.5 rounded border"
                  >
                    {entry.category}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: theme.muted }} className="text-[11.5px]">
              Chưa có mục khớp trong từ điển của truyện này.
            </div>
          )}

          {isAdmin && onAddGlossaryEntry && (
            <div style={{ borderColor: theme.border }} className="pt-2 border-t">
              {!quickAddOpen ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuickAddOpen(true);
                    setQuickNoteOpen(false);
                    setInlinePolishOpen(false);
                  }}
                  style={{ color: theme.accent }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Thêm nhanh thuật ngữ này vào từ điển</span>
                </button>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!quickAddHanzi.trim() || !quickAddVi.trim()) return;
                    onAddGlossaryEntry(
                      quickAddHanzi.trim(),
                      quickAddVi.trim(),
                      quickAddCategory,
                      novel.id,
                      'exact',
                      {
                        status: 'approved',
                        source: 'manual',
                        ...(quickAddCategory === 'Nhân Vật' && quickAddGender
                          ? { gender: quickAddGender }
                          : {}),
                        ...(quickAddNote.trim() ? { note: quickAddNote.trim() } : {}),
                      }
                    );
                    setStatusMsg(`Đã thêm "${quickAddVi.trim()}" (${quickAddHanzi.trim()}) vào từ điển.`);
                    window.setTimeout(() => setStatusMsg(null), 2400);
                    setQuickAddGender('');
                    setQuickAddNote('');
                    setQuickAddOpen(false);
                  }}
                  className="space-y-1.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                    <input
                      ref={quickAddHanziInputRef}
                      type="text"
                      value={quickAddHanzi}
                      onChange={(e) => setQuickAddHanzi(e.target.value)}
                      placeholder="Hán tự"
                      style={{
                        borderColor: theme.border,
                        backgroundColor: theme.surfaceBg,
                        color: theme.heading,
                      }}
                      className="sm:col-span-4 h-8 px-2 rounded-md border text-[11px] focus:outline-none"
                    />
                    <input
                      ref={quickAddViInputRef}
                      type="text"
                      value={quickAddVi}
                      onChange={(e) => setQuickAddVi(e.target.value)}
                      placeholder="Nghĩa / Tên Việt"
                      style={{
                        borderColor: theme.border,
                        backgroundColor: theme.surfaceBg,
                        color: theme.heading,
                      }}
                      className="sm:col-span-4 h-8 px-2 rounded-md border text-[11px] focus:outline-none"
                    />
                    <select
                      aria-label="Phân loại từ điển"
                      value={quickAddCategory}
                      onChange={(e) =>
                        setQuickAddCategory(e.target.value as GlossaryCategory)
                      }
                      style={{
                        borderColor: theme.border,
                        color: theme.heading,
                        backgroundColor: theme.surfaceBg,
                      }}
                      className="sm:col-span-4 h-8 px-1.5 rounded-md border text-[11px] focus:outline-none"
                    >
                      {GLOSSARY_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                    {quickAddCategory === 'Nhân Vật' && (
                      <select
                        aria-label="Giới tính nhân vật"
                        value={quickAddGender}
                        onChange={(e) => setQuickAddGender(e.target.value as GlossaryGender)}
                        style={{
                          borderColor: theme.border,
                          color: theme.heading,
                          backgroundColor: theme.surfaceBg,
                        }}
                        className="sm:col-span-4 h-8 px-1.5 rounded-md border text-[11px] focus:outline-none"
                      >
                        <option value="">Giới tính (tùy chọn)</option>
                        <option value="nam">Nam</option>
                        <option value="nu">Nữ</option>
                        <option value="khac">Khác</option>
                      </select>
                    )}
                    <input
                      type="text"
                      value={quickAddNote}
                      onChange={(e) => setQuickAddNote(e.target.value)}
                      placeholder="Ghi chú ngắn (vai vế, xưng hô...)"
                      style={{
                        borderColor: theme.border,
                        backgroundColor: theme.surfaceBg,
                        color: theme.heading,
                      }}
                      className={`${
                        quickAddCategory === 'Nhân Vật' ? 'sm:col-span-8' : 'sm:col-span-12'
                      } h-8 px-2 rounded-md border text-[11px] focus:outline-none`}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setQuickAddGender('');
                        setQuickAddNote('');
                        setQuickAddOpen(false);
                      }}
                      style={{ color: theme.muted }}
                      className="px-2 py-1 rounded text-[11px] hover:opacity-80 cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={!quickAddHanzi.trim() || !quickAddVi.trim()}
                      style={{ backgroundColor: theme.accent, color: theme.accentText }}
                      className="h-7 px-3 rounded-md font-semibold text-[11px] disabled:opacity-45 cursor-pointer"
                    >
                      Lưu
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* Mobile Sticky Bottom Chapter Navigation Bar */}
      <nav
        aria-label="Điều hướng chương trên di động"
        style={{
          backgroundColor: theme.surfaceBg,
          borderColor: theme.border,
          color: theme.text,
        }}
        className={`md:hidden fixed inset-x-0 bottom-0 border-t shadow-[0_-4px_20px_rgba(0,0,0,0.08)] pb-[env(safe-area-inset-bottom)] font-sans-ui transition-transform duration-200 ${
          mobileChromeHidden ? 'translate-y-full pointer-events-none' : 'translate-y-0'
        } ${settings.zenMode ? 'z-[54]' : 'z-30'}`}
      >
        <div className="h-[2px] w-full bg-black/5 dark:bg-white/5 overflow-hidden">
          <div
            style={{ width: `${scrollPercent}%`, backgroundColor: theme.accent }}
            className="h-full transition-[width] duration-150"
          />
        </div>
        <div className="grid grid-cols-5 items-stretch">
          <button
            type="button"
            disabled={!prevChapter}
            onClick={() => prevChapter && onSelectChapter(novel.id, prevChapter.id)}
            style={{ color: theme.heading }}
            className="min-h-[52px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium disabled:opacity-30 active:opacity-70 transition-opacity cursor-pointer"
            aria-label="Chương trước"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Trước</span>
          </button>

          <button
            type="button"
            onClick={() => setIsChaptersOpen(true)}
            style={{ color: theme.heading }}
            className="min-h-[52px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:opacity-70 transition-opacity cursor-pointer px-1"
            aria-label="Mở mục lục chương"
          >
            <ListOrdered className="w-4 h-4" style={{ color: theme.accent }} />
            <span className="tabular-nums truncate max-w-full">
              {Math.round(scrollPercent)}% · Mục
            </span>
          </button>

          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            style={{ color: theme.heading }}
            className="min-h-[52px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:opacity-70 transition-opacity cursor-pointer"
            aria-label="Tùy chỉnh chữ và giao diện đọc"
          >
            <Type className="w-4 h-4" />
            <span>Cỡ chữ</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setViewMode((prev) =>
                prev === 'translated' ? 'bilingual' : prev === 'bilingual' ? 'raw' : 'translated'
              )
            }
            style={{ color: theme.heading }}
            className="min-h-[52px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:opacity-70 transition-opacity cursor-pointer"
            aria-label="Đổi chế độ đọc Bản dịch, Song ngữ hoặc Bản gốc"
          >
            <Languages className="w-4 h-4" />
            <span>
              {viewMode === 'translated'
                ? 'Bản dịch'
                : viewMode === 'bilingual'
                ? 'Song ngữ'
                : 'Bản gốc'}
            </span>
          </button>

          <button
            type="button"
            disabled={!nextChapter}
            onClick={() => nextChapter && onSelectChapter(novel.id, nextChapter.id)}
            style={{ color: theme.heading }}
            className="min-h-[52px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium disabled:opacity-30 active:opacity-70 transition-opacity cursor-pointer"
            aria-label="Chương sau"
          >
            <ChevronRight className="w-4 h-4" />
            <span>Sau</span>
          </button>
        </div>
      </nav>

      {/* Reader Settings Drawer */}
      <ReaderSettingsDrawer
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onChange={setSettings}
        customFonts={customFonts}
        onCustomFontsChange={setCustomFonts}
        onDownloadOfflinePack={onEnsureChapterContent ? handleDownloadOfflinePack : undefined}
        offlinePackProgress={offlinePackProgress}
        remainingChaptersAhead={novel ? Math.max(0, novel.chapters.length - Math.max(0, chapterIndex)) : 0}
      />

      {/* Chapter Revision Snapshots Modal */}
      {(isAdmin || hasTranslatePerm) && (
        <ChapterRevisionsModal
          isOpen={isRevisionsOpen}
          novelId={novel.id}
          chapterId={chapter.id}
          chapterTitle={chapter.title}
          currentText={chapter.translatedText || ''}
          onClose={() => setIsRevisionsOpen(false)}
          onRestore={(record) => {
            if (chapter.translatedText.trim()) {
              void saveChapterRevisionSnapshot({
                novelId: novel.id,
                chapterId: chapter.id,
                title: chapter.title,
                translatedText: chapter.translatedText,
                reason: 'restore',
              });
            }
            onUpdateChapterTranslation(novel.id, chapter.id, record.translatedText);
            setStatusMsg('Đã khôi phục bản lưu chương thành công.');
          }}
        />
      )}

      {/* Chapter Jump & Bookmarks Modal */}
      <ChapterJumpModal
        isOpen={isChaptersOpen}
        onClose={() => setIsChaptersOpen(false)}
        novel={novel}
        activeChapterId={chapter.id}
        readChapterIds={novelProgress?.readChapterIds || []}
        bookmarks={novelProgress?.bookmarks || []}
        onSelectChapter={(cId) => onSelectChapter(novel.id, cId)}
        onJumpToBookmark={(bm) => {
          if (bm.chapterId !== chapter.id) {
            onSelectChapter(novel.id, bm.chapterId);
          }
          setTimeout(() => scrollToParagraph(bm.paragraphIndex), 80);
        }}
        onDeleteBookmark={handleDeleteBookmark}
      />

      {/* Dedicated Bookmarks & Personal Notes Notebook Modal */}
      <BookmarksNotesModal
        isOpen={isBookmarksOpen}
        onClose={() => setIsBookmarksOpen(false)}
        novel={novel}
        activeChapterId={chapter.id}
        bookmarks={novelProgress?.bookmarks || []}
        onJumpToBookmark={(bm) => {
          if (bm.chapterId !== chapter.id) {
            onSelectChapter(novel.id, bm.chapterId);
          }
          setTimeout(() => scrollToParagraph(bm.paragraphIndex), 80);
        }}
        onUpdateBookmark={handleUpdateBookmarkById}
        onDeleteBookmark={handleDeleteBookmark}
      />

      {/* Cross-Chapter Full-Text Search Modal */}
      <NovelSearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        novel={novel}
        activeChapterId={chapter.id}
        onJumpToMatch={(targetChapterId, paraIdx, query, targetField) => {
          if (targetField === 'raw' && viewMode === 'translated') {
            setViewMode('bilingual');
          } else if (targetField === 'translated' && viewMode === 'raw') {
            setViewMode('translated');
          }
          setHighlightedMatch({ chapterId: targetChapterId, paraIdx, query });
          pendingJumpRef.current = { chapterId: targetChapterId, paraIdx };
          if (targetChapterId !== chapter.id) {
            onSelectChapter(novel.id, targetChapterId);
          } else {
            window.setTimeout(() => scrollToParagraph(paraIdx), 80);
          }
        }}
      />

      {/* Full-Novel Find & Replace Modal */}
      {isAdmin && onBatchUpdateChapters && (
        <FindReplaceModal
          isOpen={isFindReplaceOpen}
          onClose={() => setIsFindReplaceOpen(false)}
          novel={novel}
          activeChapter={chapter}
          initialQuery={findReplaceInitialQuery}
          initialTarget={findReplaceInitialTarget}
          theme={theme}
          isHydratingNovel={isHydratingNovel}
          hydratingNovelProgress={hydratingNovelProgress}
          onEnsureFullNovelLoaded={onEnsureFullNovelLoaded}
          onJumpToChapter={(targetChapterId, query, targetField) => {
            if (targetField === 'raw' && viewMode === 'translated') {
              setViewMode('bilingual');
            } else if (targetField === 'translated' && viewMode === 'raw') {
              setViewMode('translated');
            }
            setHighlightedMatch({ chapterId: targetChapterId, paraIdx: 0, query });
            if (targetChapterId !== chapter.id) {
              onSelectChapter(novel.id, targetChapterId);
            }
          }}
          onUpdateSingleChapter={(novelId, chapterId, targetField, nextText) => {
            if (targetField === 'raw') {
              onBatchUpdateChapters(novelId, 'raw', { [chapterId]: nextText }, [chapter]);
            } else {
              onUpdateChapterTranslation(novelId, chapterId, nextText);
            }
          }}
          onBatchUpdateChapters={onBatchUpdateChapters}
          onNotify={(message, durationMs = 4000) => {
            setStatusMsg(message);
            window.setTimeout(() => setStatusMsg(null), durationMs);
          }}
        />
      )}

      {/* Diff Review Modal before overwriting chapter/paragraph (Admin only) */}
      <DiffReviewModal
        isOpen={isAdmin && Boolean(pendingDiff)}
        title={
          pendingDiff?.kind === 'paragraph'
            ? `Kiểm tra thay đổi hiệu đính đoạn ${pendingDiff.paraIdx + 1}`
            : pendingDiff?.kind === 'selection'
            ? 'Kiểm tra bản chỉnh mượt AI cho đoạn đã chọn'
            : 'Kiểm tra thay đổi trước khi ghi đè bản dịch chương'
        }
        subtitle={pendingDiff?.metaLabel}
        oldText={pendingDiff?.oldText || ''}
        newText={pendingDiff?.newText || ''}
        confirmLabel={
          pendingDiff?.kind === 'paragraph'
            ? 'Áp dụng đoạn mới'
            : pendingDiff?.kind === 'selection'
            ? 'Thay đoạn đã chọn'
            : 'Áp dụng bản dịch mới'
        }
        onAccept={(finalText) => {
          if (!pendingDiff) return;
          if (chapter.translatedText) {
            void saveChapterRevisionSnapshot({
              novelId: novel.id,
              chapterId: chapter.id,
              title: chapter.title,
              translatedText: chapter.translatedText,
              reason: pendingDiff.kind === 'chapter' ? 'ai_translate' : 'ai_repair',
            });
            saveBulkEditSnapshot({
              novelId: novel.id,
              novelTitle: novel.title,
              target: 'translated',
              label:
                pendingDiff.kind === 'selection'
                  ? `Chỉnh mượt AI (${chapter.title})`
                  : pendingDiff.kind === 'paragraph'
                  ? `Hiệu đính đoạn ${pendingDiff.paraIdx + 1} (${chapter.title})`
                  : `Ghi đè bản dịch (${chapter.title})`,
              previousTexts: { [chapter.id]: chapter.translatedText },
            });
          }
          if (pendingDiff.kind === 'paragraph') {
            const nextParas = [...translatedParagraphs];
            nextParas[pendingDiff.paraIdx] = finalText;
            onUpdateChapterTranslation(novel.id, chapter.id, nextParas.join('\n\n'));
            setInspectedHanzi(null);
            setStatusMsg(`Đã áp dụng bản hiệu đính mới cho đoạn ${pendingDiff.paraIdx + 1}.`);
          } else if (pendingDiff.kind === 'selection') {
            const sourceText = chapter.translatedText || '';
            if (sourceText.includes(pendingDiff.oldText)) {
              onUpdateChapterTranslation(
                novel.id,
                chapter.id,
                sourceText.replace(pendingDiff.oldText, finalText)
              );
              setLookupTerm('');
              setStatusMsg('Đã áp dụng bản chỉnh mượt AI vào chương.');
            } else {
              setErrorMsg('Không tìm thấy nguyên văn đoạn đã chọn để thay thế (văn bản có thể đã đổi).');
            }
          } else {
            onUpdateChapterTranslation(novel.id, chapter.id, finalText, pendingDiff.nextTitle);
            setViewMode('translated');
            setStatusMsg(
              `Đã cập nhật bản dịch mới cho ${pendingDiff.nextTitle || chapter.title}.`
            );
          }
          setPendingDiff(null);
        }}
        onReject={() => {
          setPendingDiff(null);
          setStatusMsg('Đã giữ nguyên bản dịch hiện tại.');
        }}
      />

      <ImageLightboxModal
        isOpen={coverLightboxIdx !== null}
        title={novel.title}
        items={(() => {
          const gallery: NovelMediaItem[] = Array.isArray(novel.media) ? [...novel.media] : [];
          if (novel.coverImage && !gallery.some((m) => m.url === novel.coverImage)) {
            const measured = coverNaturalDims[novel.coverImage];
            gallery.unshift({
              id: `cover-${novel.id}`,
              url: novel.coverImage,
              ...(novel.coverWidth || measured?.width
                ? { width: novel.coverWidth ?? measured?.width }
                : {}),
              ...(novel.coverHeight || measured?.height
                ? { height: novel.coverHeight ?? measured?.height }
                : {}),
              isCover: true,
              createdAt: novel.updatedAt || Date.now(),
            });
          }
          return gallery;
        })()}
        initialIndex={coverLightboxIdx ?? 0}
        onClose={() => setCoverLightboxIdx(null)}
        onSelectIndex={(idx) => setCoverLightboxIdx(idx)}
      />

      {isAdmin && onDeleteChapter && (
        <ChapterDeleteModal
          isOpen={isDeleteModalOpen}
          novelTitle={novel.title}
          chapters={[chapter]}
          initialMode="chapter"
          onCancel={() => setIsDeleteModalOpen(false)}
          onConfirm={(mode) => {
            onDeleteChapter(novel.id, chapter.id, mode);
            setIsDeleteModalOpen(false);
            if (mode === 'translated' && viewMode === 'translated' && chapter.rawText.trim()) {
              setViewMode('raw');
              setStatusMsg('Đã xóa bản dịch chương này — có thể Hoàn tác trong 20 giây.');
            } else if (mode === 'raw' && viewMode === 'raw' && chapter.translatedText.trim()) {
              setViewMode('translated');
              setStatusMsg('Đã xóa bản Raw chương này — có thể Hoàn tác trong 20 giây.');
            }
          }}
        />
      )}
    </>
  );
};
