import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bookmark,
  Check,
  Copy,
  Download,
  Edit3,
  Search,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type { BookmarkCategory, Novel, ReadingBookmark } from '../types/xianxia';

export const BOOKMARK_CATEGORIES: BookmarkCategory[] = [
  'Thơ / Danh ngôn',
  'Tình tiết đắt giá',
  'Phục bút / Cảnh giới',
  'Ghi chú',
];

interface BookmarksNotesModalProps {
  isOpen: boolean;
  onClose: () => void;
  novel: Novel;
  activeChapterId: string;
  bookmarks: ReadingBookmark[];
  onJumpToBookmark: (bookmark: ReadingBookmark) => void;
  onUpdateBookmark: (
    bookmarkId: string,
    patch: { excerpt: string; note: string; category: BookmarkCategory }
  ) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
}

export const BookmarksNotesModal: React.FC<BookmarksNotesModalProps> = ({
  isOpen,
  onClose,
  novel,
  activeChapterId,
  bookmarks,
  onJumpToBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
}) => {
  const [scope, setScope] = useState<'novel' | 'chapter'>('novel');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'with_notes' | BookmarkCategory>('all');
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftExcerpt, setDraftExcerpt] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [draftCategory, setDraftCategory] = useState<BookmarkCategory>('Ghi chú');
  const [copiedMd, setCopiedMd] = useState(false);

  const chapterMap = useMemo(() => {
    const map = new Map<string, { title: string; order: number }>();
    novel.chapters.forEach((ch, idx) => {
      map.set(ch.id, { title: ch.title, order: idx + 1 });
    });
    return map;
  }, [novel.chapters]);

  const filteredBookmarks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return bookmarks
      .filter((bm) => {
        if (scope === 'chapter' && bm.chapterId !== activeChapterId) return false;
        if (categoryFilter === 'with_notes' && !bm.note?.trim()) return false;
        if (
          categoryFilter !== 'all' &&
          categoryFilter !== 'with_notes' &&
          (bm.category || 'Ghi chú') !== categoryFilter
        ) {
          return false;
        }
        if (!q) return true;
        const chTitle = chapterMap.get(bm.chapterId)?.title.toLowerCase() || '';
        return (
          bm.excerpt.toLowerCase().includes(q) ||
          (bm.note || '').toLowerCase().includes(q) ||
          chTitle.includes(q)
        );
      })
      .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  }, [bookmarks, scope, activeChapterId, categoryFilter, query, chapterMap]);

  if (!isOpen) return null;

  const startEdit = (bm: ReadingBookmark) => {
    setEditingId(bm.id);
    setDraftExcerpt(bm.excerpt);
    setDraftNote(bm.note || '');
    setDraftCategory(bm.category || 'Ghi chú');
  };

  const handleSaveEdit = (bmId: string) => {
    onUpdateBookmark(bmId, {
      excerpt: draftExcerpt.trim(),
      note: draftNote.trim(),
      category: draftCategory,
    });
    setEditingId(null);
  };

  const isFiltered =
    scope === 'chapter' || categoryFilter !== 'all' || query.trim().length > 0;

  const sortForExport = (items: ReadingBookmark[]) => {
    return [...items].sort((a, b) => {
      const orderA = chapterMap.get(a.chapterId)?.order ?? 999999;
      const orderB = chapterMap.get(b.chapterId)?.order ?? 999999;
      if (orderA !== orderB) return orderA - orderB;
      return a.paragraphIndex - b.paragraphIndex;
    });
  };

  const buildExportContent = (sourceItems: ReadingBookmark[], format: 'md' | 'txt') => {
    const items = sortForExport(sourceItems);
    const lines: string[] = [];
    if (format === 'md') {
      lines.push(`# Sổ Tay Đọc Truyện: ${novel.title}`);
      lines.push(`*Tác giả: ${novel.author} · Tổng cộng ${items.length} dấu trang & ghi chú*`);
      lines.push('');
      items.forEach((bm, idx) => {
        const chInfo = chapterMap.get(bm.chapterId);
        const cat = bm.category || 'Ghi chú';
        lines.push(`## ${idx + 1}. ${chInfo?.title || 'Chương'} · Đoạn ${bm.paragraphIndex + 1} (${cat})`);
        lines.push('');
        lines.push(`> ${bm.excerpt.replace(/\n+/g, '\n> ')}`);
        if (bm.note?.trim()) {
          lines.push('');
          lines.push(`**Ghi chú cá nhân:** ${bm.note.trim()}`);
        }
        lines.push('');
        lines.push('---');
        lines.push('');
      });
    } else {
      lines.push(`SỔ TAY ĐỌC TRUYỆN: ${novel.title.toUpperCase()}`);
      lines.push(`Tác giả: ${novel.author} | Tổng số mục: ${items.length}`);
      lines.push('='.repeat(56));
      lines.push('');
      items.forEach((bm, idx) => {
        const chInfo = chapterMap.get(bm.chapterId);
        const cat = bm.category || 'Ghi chú';
        lines.push(`[${idx + 1}] ${chInfo?.title || 'Chương'} — Đoạn ${bm.paragraphIndex + 1} (${cat})`);
        lines.push(`Trích đoạn: "${bm.excerpt}"`);
        if (bm.note?.trim()) {
          lines.push(`Ghi chú: ${bm.note.trim()}`);
        }
        lines.push('');
      });
    }
    return lines.join('\n');
  };

  const handleExportNotes = (format: 'md' | 'txt', exportAll = true) => {
    const sourceItems = exportAll ? bookmarks : filteredBookmarks;
    if (sourceItems.length === 0) return;

    const content = buildExportContent(sourceItems, format);
    const blob = new Blob([content], {
      type: format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeSlug = novel.title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const suffix = exportAll ? 'tat-ca-ghi-chu' : 'ghi-chu-da-loc';
    a.download = `${safeSlug || 'truyen'}-${suffix}.${format}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopyAllMarkdown = () => {
    if (bookmarks.length === 0) return;
    const content = buildExportContent(bookmarks, 'md');
    void navigator.clipboard?.writeText(content).then(() => {
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 1800);
    });
  };

  const notesCount = bookmarks.filter((b) => Boolean(b.note?.trim())).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1C1917]/45 dark:bg-black/65 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Sổ tay dấu trang và ghi chú cá nhân"
    >
      <div
        className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-2xl border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#111413] text-[#1C1917] dark:text-[#EAE6DF] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 border-b border-[#E5DFD3] dark:border-[#242826]">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              <Bookmark className="w-4 h-4 text-[#2C5E4F] dark:text-[#4D8B76]" />
              <h2 className="font-display text-2xl font-semibold truncate">
                Sổ Tay Dấu Trang &amp; Ghi Chú
              </h2>
            </div>
            <p className="text-xs text-[#6B655E] dark:text-[#9D978E] tabular-nums">
              {novel.title} · {bookmarks.length} dấu trang · {notesCount} ghi chú cá nhân
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {bookmarks.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleCopyAllMarkdown}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#F3EFE6] dark:hover:bg-[#1A1F1D] cursor-pointer"
                  title="Chép toàn bộ ghi chú và đánh dấu dạng Markdown"
                >
                  {copiedMd ? (
                    <Check className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#6EE7B7]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedMd ? 'Đã chép' : 'Chép .MD'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportNotes('md', true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] hover:opacity-90 cursor-pointer tabular-nums"
                  title="Xuất toàn bộ dấu trang và ghi chú dạng Markdown"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Xuất tất cả .MD ({bookmarks.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportNotes('txt', true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#F3EFE6] dark:hover:bg-[#1A1F1D] cursor-pointer"
                  title="Xuất toàn bộ dấu trang và ghi chú dạng TXT"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Xuất .TXT</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng sổ tay"
              className="p-2 rounded-lg text-[#6B655E] dark:text-[#9D978E] hover:bg-[#EFEAE0] dark:hover:bg-[#1A1F1D] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter & Search Toolbar */}
        <div className="px-6 py-3.5 border-b border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/70 dark:bg-[#151917] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center p-1 rounded-lg bg-[#EFEAE0] dark:bg-[#1D2220]">
              <button
                type="button"
                onClick={() => setScope('novel')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scope === 'novel'
                    ? 'bg-[#FBF9F5] dark:bg-[#272D2A] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                    : 'text-[#6B655E] dark:text-[#9D978E]'
                }`}
              >
                Cả bộ truyện ({bookmarks.length})
              </button>
              <button
                type="button"
                onClick={() => setScope('chapter')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scope === 'chapter'
                    ? 'bg-[#FBF9F5] dark:bg-[#272D2A] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                    : 'text-[#6B655E] dark:text-[#9D978E]'
                }`}
              >
                Chương đang đọc (
                {bookmarks.filter((b) => b.chapterId === activeChapterId).length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1 text-xs">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'with_notes', label: 'Có ghi chú' },
                  ...BOOKMARK_CATEGORIES.map((c) => ({ id: c, label: c })),
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCategoryFilter(item.id)}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                    categoryFilter === item.id
                      ? 'bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E]'
                      : 'text-[#6B655E] dark:text-[#9D978E] hover:bg-[#EFEAE0] dark:hover:bg-[#1D2220]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-[#6B655E] dark:text-[#9D978E] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm trong câu thơ trích dẫn, tình tiết hoặc ghi chú cá nhân..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] focus:outline-none focus:ring-2 focus:ring-[#2C5E4F]"
            />
          </div>

          {isFiltered && filteredBookmarks.length > 0 && filteredBookmarks.length < bookmarks.length && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B655E] dark:text-[#9D978E]">
              <span className="tabular-nums">
                Đang hiển thị {filteredBookmarks.length}/{bookmarks.length} mục theo bộ lọc
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleExportNotes('md', false)}
                  className="font-medium text-[#2C5E4F] dark:text-[#6EE7B7] hover:underline cursor-pointer"
                >
                  Xuất mục đang lọc (.MD)
                </button>
                <button
                  type="button"
                  onClick={() => handleExportNotes('txt', false)}
                  className="font-medium text-[#2C5E4F] dark:text-[#6EE7B7] hover:underline cursor-pointer"
                >
                  Xuất mục đang lọc (.TXT)
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bookmarks & Notes List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#E5DFD3]/80 dark:divide-[#242826]/80">
          {filteredBookmarks.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-2.5">
              <StickyNote className="w-7 h-7 mx-auto text-[#6B655E] dark:text-[#9D978E] opacity-60" />
              <p className="font-display text-xl text-[#1C1917] dark:text-[#EAE6DF]">
                {bookmarks.length === 0
                  ? 'Chưa có dấu trang hay ghi chú nào'
                  : 'Không có mục nào khớp bộ lọc'}
              </p>
              <p className="text-xs text-[#6B655E] dark:text-[#9D978E] max-w-md mx-auto leading-relaxed">
                Khi đọc truyện, hãy di chuột hoặc chạm vào một đoạn văn bất kỳ rồi chọn{' '}
                <strong>Đánh dấu</strong> hoặc <strong>Ghi chú</strong> để lưu câu thơ, cảnh giới
                hoặc tình tiết đáng nhớ.
              </p>
            </div>
          ) : (
            filteredBookmarks.map((bm) => {
              const chInfo = chapterMap.get(bm.chapterId);
              const isEditing = editingId === bm.id;
              const dateText = new Date(bm.updatedAt || bm.createdAt).toLocaleDateString('vi-VN', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
              });

              return (
                <div key={bm.id} className="px-6 py-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-[#6B655E] dark:text-[#9D978E] flex flex-wrap items-center gap-2 tabular-nums">
                      <span className="font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
                        {chInfo?.title || 'Chương đã xóa'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Đoạn {bm.paragraphIndex + 1}</span>
                      <span aria-hidden="true">·</span>
                      <span>{bm.category || 'Ghi chú'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{dateText}</span>
                    </div>

                    {!isEditing && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onJumpToBookmark(bm);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#2C5E4F] dark:text-[#6EE7B7] hover:underline cursor-pointer"
                        >
                          <span>Tới đoạn</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                        <span aria-hidden="true" className="text-[#D6CFC2] dark:text-[#2B302E]">
                          |
                        </span>
                        <button
                          type="button"
                          onClick={() => startEdit(bm)}
                          className="inline-flex items-center gap-1 text-xs text-[#57524C] dark:text-[#A8A29B] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Sửa</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteBookmark(bm.id)}
                          aria-label="Xóa dấu trang"
                          className="p-1 text-[#6B655E] hover:text-[#9A3412] dark:hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {isEditing ? (
                    <div className="space-y-3 p-4 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/70 dark:bg-[#161A18]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {BOOKMARK_CATEGORIES.map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setDraftCategory(cat)}
                            className={`px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer ${
                              draftCategory === cat
                                ? 'bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E]'
                                : 'bg-[#EFEAE0] dark:bg-[#1E2321] text-[#57524C] dark:text-[#A8A29B]'
                            }`}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs text-[#6B655E] dark:text-[#9D978E] block">
                          Trích đoạn / câu thơ lưu lại
                        </label>
                        <textarea
                          value={draftExcerpt}
                          onChange={(e) => setDraftExcerpt(e.target.value)}
                          rows={2}
                          className="w-full p-2.5 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] focus:outline-none focus:ring-2 focus:ring-[#2C5E4F]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs text-[#6B655E] dark:text-[#9D978E] block">
                          Ghi chú cá nhân
                        </label>
                        <textarea
                          value={draftNote}
                          onChange={(e) => setDraftNote(e.target.value)}
                          rows={3}
                          placeholder="Cảm nhận, phân tích tình tiết, liên kết phục bút..."
                          className="w-full p-2.5 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] focus:outline-none focus:ring-2 focus:ring-[#2C5E4F]"
                        />
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(bm.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Lưu thay đổi</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <p className="font-display text-lg leading-relaxed text-[#1C1917] dark:text-[#EAE6DF] italic">
                        “{bm.excerpt}”
                      </p>
                      {bm.note?.trim() && (
                        <div className="px-3.5 py-2.5 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/70 dark:bg-[#161A18] text-sm text-[#3A3530] dark:text-[#CCC6BC] leading-relaxed">
                          <span className="text-xs font-medium text-[#6B655E] dark:text-[#9D978E] block mb-0.5">
                            Ghi chú cá nhân
                          </span>
                          {bm.note}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
