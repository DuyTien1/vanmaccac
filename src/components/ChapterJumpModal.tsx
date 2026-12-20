import React, { useMemo, useState } from 'react';
import { Bookmark, Check, Search, Trash2, X } from 'lucide-react';
import type { Novel, ReadingBookmark } from '../types/xianxia';
import { countQuickHanziOccurrences } from '../utils/hanziScanner';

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
  const [filter, setFilter] = useState<'all' | 'translated' | 'untranslated'>('all');

  const chapterRows = useMemo(() => {
    if (!isOpen) return [];
    const q = query.trim().toLowerCase();
    return novel.chapters
      .map((ch, idx) => {
        const hasTranslation = Boolean(ch.translatedText.trim());
        const hanziCount = hasTranslation
          ? countQuickHanziOccurrences(ch.translatedText)
          : 0;
        const wordCount = hasTranslation
          ? ch.translatedText.trim().split(/\s+/).filter(Boolean).length
          : 0;
        return {
          chapter: ch,
          order: idx + 1,
          hasTranslation,
          hanziCount,
          wordCount,
          isRead: readChapterIds.includes(ch.id),
          isActive: ch.id === activeChapterId,
        };
      })
      .filter((row) => {
        if (filter === 'translated' && !row.hasTranslation) return false;
        if (filter === 'untranslated' && row.hasTranslation) return false;
        if (!q) return true;
        return (
          row.chapter.title.toLowerCase().includes(q) ||
          String(row.chapter.number).includes(q) ||
          String(row.order).includes(q)
        );
      });
  }, [isOpen, novel.chapters, query, filter, readChapterIds, activeChapterId]);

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
        className="w-full max-w-2xl max-h-[84vh] flex flex-col rounded-2xl border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#111413] text-[#1C1917] dark:text-[#EAE6DF] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-[#E5DFD3] dark:border-[#242826]">
          <div className="min-w-0">
            <h2 className="font-display text-2xl font-semibold truncate">{novel.title}</h2>
            <p className="text-xs text-[#6B655E] dark:text-[#9D978E] tabular-nums">
              {novel.chapters.length} chương · {readChapterIds.length} đã đọc · {bookmarks.length} dấu trang
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng mục lục"
            className="p-2 rounded-lg text-[#6B655E] dark:text-[#9D978E] hover:bg-[#EFEAE0] dark:hover:bg-[#1A1F1D] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs & Search */}
        <div className="px-6 py-3.5 border-b border-[#E5DFD3] dark:border-[#242826] space-y-3 bg-[#F7F4EE]/70 dark:bg-[#151917]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center p-1 rounded-lg bg-[#EFEAE0] dark:bg-[#1D2220]">
              <button
                type="button"
                onClick={() => setTab('chapters')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  tab === 'chapters'
                    ? 'bg-[#FBF9F5] dark:bg-[#272D2A] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                    : 'text-[#6B655E] dark:text-[#9D978E]'
                }`}
              >
                Danh sách chương ({novel.chapters.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('bookmarks')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  tab === 'bookmarks'
                    ? 'bg-[#FBF9F5] dark:bg-[#272D2A] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                    : 'text-[#6B655E] dark:text-[#9D978E]'
                }`}
              >
                Dấu trang ({bookmarks.length})
              </button>
            </div>

            {tab === 'chapters' && (
              <div className="inline-flex items-center gap-1 text-xs">
                {(
                  [
                    { id: 'all', label: 'Tất cả' },
                    { id: 'translated', label: 'Đã dịch' },
                    { id: 'untranslated', label: 'Chưa dịch' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFilter(item.id)}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      filter === item.id
                        ? 'bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E]'
                        : 'text-[#6B655E] dark:text-[#9D978E] hover:bg-[#EFEAE0] dark:hover:bg-[#1D2220]'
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
              <Search className="w-4 h-4 text-[#6B655E] dark:text-[#9D978E] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm theo số chương hoặc tên chương..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] focus:outline-none focus:ring-2 focus:ring-[#2C5E4F]"
              />
            </div>
          )}
        </div>

        {/* Content List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#E5DFD3]/70 dark:divide-[#242826]/70">
          {tab === 'chapters' ? (
            chapterRows.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#6B655E] dark:text-[#9D978E]">
                Không tìm thấy chương phù hợp.
              </div>
            ) : (
              chapterRows.map((row) => (
                <button
                  key={row.chapter.id}
                  type="button"
                  onClick={() => {
                    onSelectChapter(row.chapter.id);
                    onClose();
                  }}
                  className={`w-full px-6 py-3.5 text-left flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                    row.isActive
                      ? 'bg-[#2C5E4F]/8 dark:bg-[#4D8B76]/12'
                      : 'hover:bg-[#F3EFE6]/70 dark:hover:bg-[#171B19]'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-code text-xs text-[#6B655E] dark:text-[#9D978E] tabular-nums">
                        {String(row.order).padStart(2, '0')}.
                      </span>
                      <span
                        className={`text-sm truncate ${
                          row.isActive ? 'font-semibold text-[#2C5E4F] dark:text-[#6EE7B7]' : 'font-medium'
                        }`}
                      >
                        {row.chapter.title}
                      </span>
                    </div>
                    <div className="text-xs text-[#6B655E] dark:text-[#9D978E] flex items-center gap-2 pl-6 tabular-nums">
                      <span>{row.hasTranslation ? `${row.wordCount} chữ` : 'Chưa dịch'}</span>
                      {row.hanziCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#9A3412] dark:text-[#E07A5F]">
                            {row.hanziCount} Hán tự sót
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
                    <Check className="w-4 h-4 text-[#2C5E4F] dark:text-[#6EE7B7] shrink-0" />
                  )}
                </button>
              ))
            )
          ) : bookmarks.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-2">
              <Bookmark className="w-6 h-6 mx-auto text-[#6B655E] dark:text-[#9D978E] opacity-60" />
              <p className="text-sm text-[#6B655E] dark:text-[#9D978E]">
                Chưa có dấu trang nào. Di chuột lên đoạn văn khi đọc và nhấn biểu tượng dấu trang để lưu vị trí đọc dở.
              </p>
            </div>
          ) : (
            bookmarks.map((bm) => {
              const targetChap = novel.chapters.find((c) => c.id === bm.chapterId);
              return (
                <div
                  key={bm.id}
                  className="px-6 py-3.5 flex items-start justify-between gap-4 hover:bg-[#F3EFE6]/70 dark:hover:bg-[#171B19]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToBookmark(bm);
                      onClose();
                    }}
                    className="flex-1 text-left space-y-1 cursor-pointer min-w-0"
                  >
                    <div className="text-xs font-medium text-[#2C5E4F] dark:text-[#6EE7B7] flex flex-wrap items-center gap-1.5">
                      <span>{targetChap?.title || 'Chương đã xóa'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Đoạn {bm.paragraphIndex + 1}</span>
                      {bm.category && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#6B655E] dark:text-[#9D978E] font-normal">
                            {bm.category}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-sm text-[#1C1917] dark:text-[#EAE6DF] line-clamp-2 italic">
                      “{bm.excerpt}”
                    </p>
                    {bm.note?.trim() && (
                      <p className="text-xs text-[#57524C] dark:text-[#A8A29B] line-clamp-2">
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
