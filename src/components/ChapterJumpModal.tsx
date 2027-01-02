import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, Check, Search, Trash2, X } from 'lucide-react';
import type { Novel, ReadingBookmark } from '../types/xianxia';
import { countQuickHanziOccurrences } from '../utils/hanziScanner';
import {
  chapterHasTranslated,
  getActiveChapters,
  getEffectiveChapterStatus,
} from '../utils/novelMetrics';

const ROW_HEIGHT = 64;
const OVERSCAN = 8;

interface ChapterJumpModalProps {
  isOpen: boolean;
  onClose: () => void;
  novel: Novel;
  activeChapterId: string;
  readChapterIds: string[];
  bookmarks: ReadingBookmark[];
  onSelectChapter: (chapterId: string) => void;
  onJumpToBookmark: (bookmark: ReadingBookmark) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
}

export const ChapterJumpModal: React.FC<ChapterJumpModalProps> = ({
  isOpen,
  onClose,
  novel,
  activeChapterId,
  readChapterIds,
  bookmarks,
  onSelectChapter,
  onJumpToBookmark,
  onDeleteBookmark,
}) => {
  const [tab, setTab] = useState<'chapters' | 'bookmarks'>('chapters');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'translated' | 'untranslated' | 'approved'>('all');
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(460);

  const activeChapters = useMemo(() => getActiveChapters(novel.chapters), [novel.chapters]);
  const readSet = useMemo(() => new Set(readChapterIds), [readChapterIds]);

  const chapterRows = useMemo(() => {
    if (!isOpen) return [];
    const q = query.trim().toLowerCase();
    return activeChapters
      .map((ch, idx) => {
        const hasTranslation = chapterHasTranslated(ch);
        const status = getEffectiveChapterStatus(ch);
        return {
          chapter: ch,
          order: idx + 1,
          hasTranslation,
          status,
          isRead: readSet.has(ch.id),
          isActive: ch.id === activeChapterId,
        };
      })
      .filter((row) => {
        if (filter === 'translated' && !row.hasTranslation) return false;
        if (filter === 'untranslated' && row.hasTranslation) return false;
        if (filter === 'approved' && row.status !== 'approved') return false;
        if (!q) return true;
        return (
          row.chapter.title.toLowerCase().includes(q) ||
          String(row.chapter.number).includes(q) ||
          String(row.order).includes(q)
        );
      });
  }, [isOpen, activeChapters, query, filter, readSet, activeChapterId]);

  useEffect(() => {
    if (!isOpen || tab !== 'chapters') return;
    const el = listRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight || 460);
    const activeIdx = chapterRows.findIndex((r) => r.isActive);
    if (activeIdx >= 0 && !query.trim() && filter === 'all') {
      const targetTop = Math.max(0, activeIdx * ROW_HEIGHT - (el.clientHeight || 460) / 3);
      el.scrollTop = targetTop;
      setScrollTop(targetTop);
    } else {
      el.scrollTop = 0;
      setScrollTop(0);
    }
  }, [isOpen, tab, query, filter, activeChapterId, chapterRows.length]);

  const totalHeight = chapterRows.length * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(
    chapterRows.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN
  );
  const visibleRows = chapterRows.slice(startIndex, endIndex);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1C1917]/45 dark:bg-black/65 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Mục lục & dấu trang"
    >
      <div
        className="w-full max-w-2xl max-h-[84vh] flex flex-col rounded-2xl border border-[var(--line)] bg-[var(--card)] dark:bg-[#111413] text-[var(--ink)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-[var(--line)]">
          <div className="min-w-0">
            <h2 className="font-display text-2xl font-semibold truncate">{novel.title}</h2>
            <p className="text-xs text-[var(--muted)] tabular-nums">
              {activeChapters.length} chương · {readChapterIds.length} đã đọc · {bookmarks.length} dấu trang
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng mục lục"
            className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--card-2)] dark:hover:bg-[#1A1F1D] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs & Search */}
        <div className="px-6 py-3.5 border-b border-[var(--line)] space-y-3 bg-[#F7F4EE]/70 dark:bg-[#151917]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center p-1 rounded-lg bg-[var(--card-2)] dark:bg-[#1D2220]">
              <button
                type="button"
                onClick={() => setTab('chapters')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  tab === 'chapters'
                    ? 'bg-[var(--card)] dark:bg-[#272D2A] text-[var(--ink)] shadow-xs'
                    : 'text-[var(--muted)]'
                }`}
              >
                Danh sách chương ({activeChapters.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('bookmarks')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  tab === 'bookmarks'
                    ? 'bg-[var(--card)] dark:bg-[#272D2A] text-[var(--ink)] shadow-xs'
                    : 'text-[var(--muted)]'
                }`}
              >
                Dấu trang ({bookmarks.length})
              </button>
            </div>

            {tab === 'chapters' && (
              <div className="inline-flex flex-wrap items-center gap-1 text-xs">
                {(
                  [
                    { id: 'all', label: 'Tất cả' },
                    { id: 'translated', label: 'Đã dịch' },
                    { id: 'untranslated', label: 'Chưa dịch' },
                    { id: 'approved', label: 'Đã duyệt' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFilter(item.id)}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      filter === item.id
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                        : 'text-[var(--muted)] hover:bg-[var(--card-2)] dark:hover:bg-[#1D2220]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {tab === 'chapters' && (
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm theo số chương hoặc tên chương..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[var(--line-2)] bg-[var(--page)] focus:outline-none focus:ring-2 focus:ring-[#2C5E4F]"
              />
            </div>
          )}
        </div>

        {/* Content List (Virtualized for large novels) */}
        <div
          ref={listRef}
          onScroll={(e) => {
            if (tab === 'chapters') setScrollTop(e.currentTarget.scrollTop);
          }}
          className="flex-1 overflow-y-auto"
        >
          {tab === 'chapters' ? (
            chapterRows.length === 0 ? (
              <div className="py-12 text-center text-sm text-[var(--muted)]">
                Không tìm thấy chương phù hợp.
              </div>
            ) : (
              <div style={{ height: totalHeight, position: 'relative' }}>
                {visibleRows.map((row, localIdx) => {
                  const idx = startIndex + localIdx;
                  const chText = row.chapter.translatedText;
                  const hasLoadedText = chText.trim().length > 0;
                  const wordCount = hasLoadedText
                    ? chText.trim().split(/\s+/).filter(Boolean).length
                    : 0;
                  const hanziCount = hasLoadedText ? countQuickHanziOccurrences(chText) : 0;
                  return (
                    <button
                      key={row.chapter.id}
                      type="button"
                      onClick={() => {
                        onSelectChapter(row.chapter.id);
                        onClose();
                      }}
                      style={{
                        position: 'absolute',
                        top: idx * ROW_HEIGHT,
                        left: 0,
                        right: 0,
                        height: ROW_HEIGHT,
                      }}
                      className={`w-full px-6 text-left flex items-center justify-between gap-4 border-b border-[#E5DFD3]/70 dark:border-[#242826]/70 transition-colors cursor-pointer ${
                        row.isActive
                          ? 'bg-[var(--accent)]/12'
                          : 'hover:bg-[#F3EFE6]/70 dark:hover:bg-[#191E1C]'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-code text-xs text-[var(--muted)] tabular-nums shrink-0">
                            {String(row.order).padStart(2, '0')}.
                          </span>
                          <span
                            className={`text-sm truncate ${
                              row.isActive ? 'font-semibold text-[var(--accent-text)]' : 'font-medium'
                            }`}
                          >
                            {row.chapter.title}
                          </span>
                        </div>
                        <div className="text-xs text-[var(--muted)] flex items-center gap-2 pl-6 tabular-nums truncate">
                          <span>
                            {row.hasTranslation
                              ? wordCount > 0
                                ? `${wordCount} chữ`
                                : 'Đã dịch'
                              : 'Chưa dịch'}
                          </span>
                          {row.status === 'approved' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--accent-text)]">Đã duyệt</span>
                            </>
                          )}
                          {row.status === 'reviewed' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#1D4ED8] dark:text-[#93C5FD]">Đã rà soát</span>
                            </>
                          )}
                          {hanziCount > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#9A3412] dark:text-[#E07A5F]">
                                {hanziCount} Hán tự sót
                              </span>
                            </>
                          )}
                          {row.isRead && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Đã đọc</span>
                            </>
                          )}
                        </div>
                      </div>
                      {row.isActive && (
                        <Check className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            )
          ) : bookmarks.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-2">
              <Bookmark className="w-6 h-6 mx-auto text-[var(--muted)] opacity-60" />
              <p className="text-sm text-[var(--muted)]">
                Chưa có dấu trang nào. Di chuột lên đoạn văn khi đọc và nhấn biểu tượng dấu trang để lưu vị trí đọc dở.
              </p>
            </div>
          ) : (
            bookmarks.map((bm) => {
              const targetChap = novel.chapters.find((c) => c.id === bm.chapterId);
              return (
                <div
                  key={bm.id}
                  className="px-6 py-3.5 flex items-start justify-between gap-4 hover:bg-[#F3EFE6]/70 "
                >
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToBookmark(bm);
                      onClose();
                    }}
                    className="flex-1 text-left space-y-1 cursor-pointer min-w-0"
                  >
                    <div className="text-xs font-medium text-[var(--accent-text)] flex flex-wrap items-center gap-1.5">
                      <span>{targetChap?.title || 'Chương đã xóa'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Đoạn {bm.paragraphIndex + 1}</span>
                      {bm.category && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[var(--muted)] font-normal">
                            {bm.category}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-sm text-[var(--ink)] line-clamp-2 italic">
                      “{bm.excerpt}”
                    </p>
                    {bm.note?.trim() && (
                      <p className="text-xs text-[var(--muted)] line-clamp-2">
                        Ghi chú: {bm.note}
                      </p>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteBookmark(bm.id)}
                    aria-label="Xóa dấu trang"
                    className="p-1.5 rounded-lg text-[#6B655E] hover:text-[#9A3412] dark:hover:text-[#FCA5A5] cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
