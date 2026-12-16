import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, FileText, Search, X } from 'lucide-react';
import type { Novel } from '../types/xianxia';

interface NovelSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  novel: Novel;
  activeChapterId: string;
  onJumpToMatch: (
    chapterId: string,
    paragraphIndex: number,
    query: string,
    targetField: 'translated' | 'raw'
  ) => void;
}

interface SearchMatchItem {
  id: string;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  paragraphIndex: number;
  field: 'translated' | 'raw';
  before: string;
  matched: string;
  after: string;
}

export const NovelSearchModal: React.FC<NovelSearchModalProps> = ({
  isOpen,
  onClose,
  novel,
  activeChapterId,
  onJumpToMatch,
}) => {
  const [query, setQuery] = useState('');
  const [searchScope, setSearchScope] = useState<'translated' | 'raw' | 'both'>('translated');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen]);

  const { matches, totalMatches, matchedChapterCount } = useMemo(() => {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return { matches: [] as SearchMatchItem[], totalMatches: 0, matchedChapterCount: 0 };
    }

    const needle = caseSensitive ? cleanQuery : cleanQuery.toLowerCase();
    const collected: SearchMatchItem[] = [];
    const chapterIds = new Set<string>();
    let total = 0;

    const scanParagraphs = (
      chapterId: string,
      chapterNumber: number,
      chapterTitle: string,
      text: string,
      field: 'translated' | 'raw'
    ) => {
      if (!text.trim()) return;
      const paras = text
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean);

      paras.forEach((para, idx) => {
        const hay = caseSensitive ? para : para.toLowerCase();
        let searchFrom = 0;
        let foundInPara = false;
        while (searchFrom < hay.length) {
          const pos = hay.indexOf(needle, searchFrom);
          if (pos === -1) break;
          total += 1;
          chapterIds.add(chapterId);
          if (!foundInPara && collected.length < 120) {
            foundInPara = true;
            const start = Math.max(0, pos - 48);
            const end = Math.min(para.length, pos + cleanQuery.length + 64);
            collected.push({
              id: `${chapterId}-${field}-${idx}`,
              chapterId,
              chapterNumber,
              chapterTitle,
              paragraphIndex: idx,
              field,
              before: (start > 0 ? '…' : '') + para.slice(start, pos),
              matched: para.slice(pos, pos + cleanQuery.length),
              after: para.slice(pos + cleanQuery.length, end) + (end < para.length ? '…' : ''),
            });
          }
          searchFrom = pos + Math.max(1, needle.length);
        }
      });
    };

    for (const ch of novel.chapters) {
      if (searchScope === 'translated' || searchScope === 'both') {
        scanParagraphs(ch.id, ch.number, ch.title, ch.translatedText, 'translated');
      }
      if (searchScope === 'raw' || searchScope === 'both') {
        scanParagraphs(ch.id, ch.number, ch.title, ch.rawText, 'raw');
      }
    }

    return {
      matches: collected,
      totalMatches: total,
      matchedChapterCount: chapterIds.size,
    };
  }, [novel.chapters, query, searchScope, caseSensitive]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-xl border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E3DDD1] dark:border-[#232725] flex items-center justify-between gap-4">
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
              Tra Cứu Toàn Bộ Truyện
            </div>
            <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] truncate">
              Tìm kiếm xuyên chương · {novel.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng tìm kiếm"
            className="p-2 rounded-lg text-[#666058] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Controls */}
        <div className="px-5 py-3.5 border-b border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/60 dark:bg-[#101311] space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') onClose();
              }}
              placeholder="Nhập tên nhân vật, công pháp, chi tiết hoặc chữ Hán cần tìm..."
              className="w-full pl-9 pr-9 py-2.5 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] focus:outline-none focus:border-[#2C5E4F] dark:focus:border-[#5B9A84]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Xóa từ khóa"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E]">
              {(
                [
                  { id: 'translated', label: 'Bản dịch Việt' },
                  { id: 'raw', label: 'Bản gốc Raw' },
                  { id: 'both', label: 'Cả hai' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSearchScope(tab.id)}
                  className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                    searchScope === tab.id
                      ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                      : 'text-[#666058] dark:text-[#9D978E]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 text-[#57524C] dark:text-[#A8A29B] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={caseSensitive}
                  onChange={(e) => setCaseSensitive(e.target.checked)}
                  className="rounded accent-[#2C5E4F]"
                />
                <span>Phân biệt hoa/thường</span>
              </label>

              {query.trim() && (
                <span className="text-[#666058] dark:text-[#9D978E] tabular-nums">
                  {totalMatches} lượt khớp tại {matchedChapterCount}/{novel.chapters.length} chương
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#E3DDD1] dark:divide-[#232725]">
          {!query.trim() ? (
            <div className="py-14 px-6 text-center space-y-2 text-xs text-[#666058] dark:text-[#9D978E]">
              <FileText className="w-7 h-7 mx-auto opacity-50" />
              <p>
                Nhập từ khóa để tra cứu nhanh trên toàn bộ{' '}
                <strong className="tabular-nums">{novel.chapters.length}</strong> chương của bộ truyện này.
              </p>
            </div>
          ) : matches.length === 0 ? (
            <div className="py-14 px-6 text-center text-xs text-[#666058] dark:text-[#9D978E]">
              Không tìm thấy kết quả nào khớp với “{query.trim()}”. Thử đổi phạm vi sang “Cả hai” hoặc rút ngắn từ khóa.
            </div>
          ) : (
            matches.map((m) => {
              const isCurrentChapter = m.chapterId === activeChapterId;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onJumpToMatch(m.chapterId, m.paragraphIndex, query.trim(), m.field);
                    onClose();
                  }}
                  className="w-full text-left px-5 py-3.5 hover:bg-[#F5F1E8]/80 dark:hover:bg-[#191D1B] transition-colors flex items-start justify-between gap-4 group cursor-pointer"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                        {m.chapterTitle}
                      </span>
                      <span aria-hidden="true" className="text-[#8C867E]">
                        ·
                      </span>
                      <span className="text-[#2C5E4F] dark:text-[#6EE7B7] tabular-nums">
                        Đoạn {m.paragraphIndex + 1}
                      </span>
                      <span aria-hidden="true" className="text-[#8C867E]">
                        ·
                      </span>
                      <span className="text-[#666058] dark:text-[#9D978E]">
                        {m.field === 'raw' ? 'Bản gốc Raw' : 'Bản dịch'}
                      </span>
                      {isCurrentChapter && (
                        <>
                          <span aria-hidden="true" className="text-[#8C867E]">
                            ·
                          </span>
                          <span className="text-[#9A3412] dark:text-[#E07A5F]">Đang đọc</span>
                        </>
                      )}
                    </div>
                    <p className="text-sm leading-relaxed text-[#57524C] dark:text-[#B8B2A9] break-words">
                      {m.before}
                      <mark className="px-1 py-0.5 rounded bg-[#9A3412]/15 text-[#9A3412] dark:bg-[#E07A5F]/25 dark:text-[#FCA5A5] font-medium">
                        {m.matched}
                      </mark>
                      {m.after}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2C5E4F] dark:text-[#6EE7B7] opacity-75 group-hover:opacity-100 whitespace-nowrap shrink-0 pt-0.5">
                    <span>Tới đoạn</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </button>
              );
            })
          )}
        </div>

        {totalMatches > matches.length && (
          <div className="px-5 py-2.5 border-t border-[#E3DDD1] dark:border-[#232725] text-[11px] text-[#666058] dark:text-[#9D978E] bg-[#F5F1E8]/60 dark:bg-[#101311]">
            Đang hiển thị {matches.length} đoạn đầu tiên trong tổng số {totalMatches} lượt khớp. Hãy nhập từ khóa cụ thể hơn để thu hẹp.
          </div>
        )}
      </div>
    </div>
  );
};
