import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookPlus,
  Database,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { Novel } from '../types/xianxia';
import {
  type ChapterRawItem,
  type ChapterRawNovelSummary,
  fetchChapterRawChapters,
  fetchChapterRawNovels,
  getRawSourceSupabaseHost,
} from '../services/chapterRawSource';

export type RawDuplicateStrategy =
  | 'skip_duplicates'
  | 'overwrite_raw_keep_translation'
  | 'append';

export type RawPostImportTarget = 'library' | 'reader' | 'batch';

export interface ImportRawChaptersPayload {
  mode: 'new_novel' | 'add_chapter';
  existingNovelId: string;
  novelTitle: string;
  chineseTitle: string;
  author: string;
  realmTag: string;
  synopsis: string;
  novelSlug: string;
  sourceUrl: string;
  duplicateStrategy: RawDuplicateStrategy;
  openTarget: RawPostImportTarget;
  chapters: ChapterRawItem[];
}

interface ChapterRawSourceModalProps {
  isOpen: boolean;
  novels: Novel[];
  onClose: () => void;
  onImportFromRaw: (payload: ImportRawChaptersPayload) => void;
}

export const ChapterRawSourceModal: React.FC<ChapterRawSourceModalProps> = ({
  isOpen,
  novels,
  onClose,
  onImportFromRaw,
}) => {
  const [rawNovels, setRawNovels] = useState<ChapterRawNovelSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [usedSummaryView, setUsedSummaryView] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSlug, setSelectedSlug] = useState<string>('');

  const [mode, setMode] = useState<'new_novel' | 'add_chapter'>('new_novel');
  const [existingNovelId, setExistingNovelId] = useState<string>(novels[0]?.id || '');
  const [novelTitle, setNovelTitle] = useState('');
  const [chineseTitle, setChineseTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [realmTag, setRealmTag] = useState('Tiên Hiệp · Huyền Huyễn');
  const [synopsis, setSynopsis] = useState('');

  const [fromChapter, setFromChapter] = useState<number>(1);
  const [toChapter, setToChapter] = useState<number>(50);
  const [duplicateStrategy, setDuplicateStrategy] =
    useState<RawDuplicateStrategy>('skip_duplicates');
  const [openTarget, setOpenTarget] = useState<RawPostImportTarget>('batch');

  const [importing, setImporting] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{ loaded: number; total?: number } | null>(
    null
  );
  const [importError, setImportError] = useState<string | null>(null);

  const loadRawNovels = async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const res = await fetchChapterRawNovels();
      setRawNovels(res.novels);
      setUsedSummaryView(res.usedSummaryView);
      if (res.novels.length > 0 && !res.novels.some((n) => n.novelSlug === selectedSlug)) {
        setSelectedSlug(res.novels[0].novelSlug);
      }
    } catch (err) {
      setListError(
        err instanceof Error ? err.message : 'Không thể đọc danh sách truyện từ bảng chapter_raw.'
      );
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setImportError(null);
    void loadRawNovels();
  }, [isOpen]);

  const selectedRawNovel = useMemo(
    () => rawNovels.find((n) => n.novelSlug === selectedSlug) || null,
    [rawNovels, selectedSlug]
  );

  // Auto-populate form fields when selected raw novel changes
  useEffect(() => {
    if (!selectedRawNovel) return;
    const linkedExisting = novels.find((n) => n.novelSlug === selectedRawNovel.novelSlug);
    const minIdx = selectedRawNovel.minChapterIndex || 1;
    const maxIdx = selectedRawNovel.maxChapterIndex || minIdx;

    if (linkedExisting) {
      setMode('add_chapter');
      setExistingNovelId(linkedExisting.id);
      setNovelTitle(linkedExisting.title || selectedRawNovel.suggestedTitle);
      setChineseTitle(linkedExisting.chineseTitle || selectedRawNovel.firstTitleZh || '');
      setAuthor(linkedExisting.author || '');
      setSynopsis(
        linkedExisting.synopsis ||
          (selectedRawNovel.sampleSourceUrl
            ? `Nhập từ bảng chapter_raw (${selectedRawNovel.novelSlug}).`
            : `Nhập từ nguồn Supabase chapter_raw.`)
      );
      const maxLocalNum =
        linkedExisting.chapters.reduce((max, c) => (c.number > max ? c.number : max), 0) || 0;
      const nextFrom = maxLocalNum >= minIdx && maxLocalNum < maxIdx ? maxLocalNum + 1 : minIdx;
      setFromChapter(nextFrom);
      setToChapter(maxIdx);
    } else {
      setMode('new_novel');
      setNovelTitle(selectedRawNovel.suggestedTitle);
      setChineseTitle(selectedRawNovel.firstTitleZh || '');
      setAuthor('');
      setSynopsis(
        selectedRawNovel.sampleSourceUrl
          ? `Nhập từ bảng chapter_raw (${selectedRawNovel.novelSlug}).`
          : `Nhập từ nguồn Supabase chapter_raw.`
      );
      setFromChapter(minIdx);
      setToChapter(maxIdx);
    }
    setImportError(null);
  }, [selectedSlug, rawNovels]);

  const filteredRawNovels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rawNovels;
    return rawNovels.filter(
      (n) =>
        n.novelSlug.toLowerCase().includes(q) ||
        n.suggestedTitle.toLowerCase().includes(q) ||
        n.firstTitleZh.toLowerCase().includes(q)
    );
  }, [rawNovels, searchQuery]);

  if (!isOpen) return null;

  const isFullNovelRange = Boolean(
    selectedRawNovel &&
      Math.min(fromChapter, toChapter) <= selectedRawNovel.minChapterIndex &&
      Math.max(fromChapter, toChapter) >= selectedRawNovel.maxChapterIndex
  );

  const estimatedSelectedCount = selectedRawNovel
    ? isFullNovelRange
      ? selectedRawNovel.chapterCount
      : Math.max(
          0,
          Math.min(toChapter, selectedRawNovel.maxChapterIndex) -
            Math.max(fromChapter, selectedRawNovel.minChapterIndex) +
            1
        )
    : 0;

  const totalRawChaptersCount = rawNovels.reduce((acc, n) => acc + n.chapterCount, 0);

  const handleConfirmImport = async () => {
    if (!selectedRawNovel) return;
    const min = Math.min(fromChapter, toChapter);
    const max = Math.max(fromChapter, toChapter);

    if (mode === 'new_novel' && !novelTitle.trim()) {
      setImportError('Vui lòng nhập tên truyện tiếng Việt trước khi nhập.');
      return;
    }
    if (mode === 'add_chapter' && !existingNovelId) {
      setImportError('Vui lòng chọn truyện đích trong Tàng Kinh Các.');
      return;
    }

    setImporting(true);
    setDownloadProgress({
      loaded: 0,
      total: isFullNovelRange ? selectedRawNovel.chapterCount : estimatedSelectedCount,
    });
    setImportError(null);
    try {
      const chapters = await fetchChapterRawChapters(selectedRawNovel.novelSlug, {
        ...(isFullNovelRange ? {} : { fromChapter: min, toChapter: max }),
        onProgress: setDownloadProgress,
      });

      if (chapters.length === 0) {
        setImportError(
          isFullNovelRange
            ? 'Không tìm thấy chương nào cho bộ truyện này trong chapter_raw.'
            : `Không tìm thấy chương nào trong khoảng ${min} – ${max}.`
        );
        setImporting(false);
        return;
      }

      onImportFromRaw({
        mode,
        existingNovelId,
        novelTitle: novelTitle.trim() || selectedRawNovel.suggestedTitle,
        chineseTitle: chineseTitle.trim(),
        author: author.trim(),
        realmTag: realmTag.trim() || 'Tiên Hiệp',
        synopsis: synopsis.trim(),
        novelSlug: selectedRawNovel.novelSlug,
        sourceUrl: selectedRawNovel.sampleSourceUrl,
        duplicateStrategy,
        openTarget,
        chapters,
      });
      onClose();
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Có lỗi xảy ra khi tải chương từ Supabase.'
      );
    } finally {
      setImporting(false);
      setDownloadProgress(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chapter-raw-modal-title"
    >
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-[22px] border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E3DDD1] dark:border-[#232725] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#2C5E4F] dark:text-[#5B9A84] font-medium">
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span>Nguồn Dữ Liệu Chung Supabase</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[#666058] dark:text-[#9D978E]">public.chapter_raw</span>
              {getRawSourceSupabaseHost() && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[#666058] dark:text-[#9D978E]">
                    {getRawSourceSupabaseHost()}
                  </span>
                </>
              )}
            </div>
            <h2
              id="chapter-raw-modal-title"
              className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] truncate"
            >
              Kho Truyện Raw Từ Website Nguồn
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadRawNovels()}
              disabled={loadingList || importing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
              <span>Làm mới</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="p-1.5 rounded-md text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#E3DDD1] dark:divide-[#232725] overflow-y-auto lg:overflow-hidden">
          {/* Left Column: Raw Novel List */}
          <div className="lg:col-span-5 flex flex-col min-h-[280px] lg:min-h-0 lg:overflow-hidden">
            <div className="p-4 border-b border-[#E3DDD1] dark:border-[#232725] space-y-3 shrink-0">
              <div className="flex items-center justify-between text-xs text-[#666058] dark:text-[#9D978E]">
                <span className="tabular-nums">
                  {rawNovels.length} đầu truyện · {totalRawChaptersCount.toLocaleString('vi-VN')} chương raw
                </span>
                <span>{usedSummaryView ? 'Tối ưu qua View' : 'Đọc trực tiếp'}</span>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Lọc theo slug hoặc tên chương đầu..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#FFFFFF] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF] focus:outline-none focus:border-[#2C5E4F] dark:focus:border-[#5B9A84]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#EAE4D8] dark:divide-[#1F2422]">
              {loadingList ? (
                <div className="p-8 text-center text-xs text-[#666058] dark:text-[#9D978E] space-y-2">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto text-[#2C5E4F] dark:text-[#5B9A84]" />
                  <p>Đang quét danh sách truyện từ bảng chapter_raw...</p>
                </div>
              ) : listError ? (
                <div className="p-5 m-4 rounded-md border border-[#9A3412]/30 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#E07A5F] space-y-2.5">
                  <div className="flex items-center gap-1.5 font-medium">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>Không thể kết nối chapter_raw</span>
                  </div>
                  <p className="leading-relaxed">{listError}</p>
                  {(listError.includes('schema cache') || listError.includes('chapter_raw')) && (
                    <ul className="list-disc pl-4 space-y-1 text-[11px] text-[#57524C] dark:text-[#D5CFC6]">
                      <li>
                        Kiểm tra biến môi trường <code className="font-mono-code">VITE_SUPABASE_URL</code> và{' '}
                        <code className="font-mono-code">VITE_SUPABASE_ANON_KEY</code> xem đã trỏ đúng tới project Supabase chứa bảng{' '}
                        <code className="font-mono-code">chapter_raw</code> chưa.
                      </li>
                      <li>
                        Nếu muốn giữ 2 Supabase riêng, có thể thêm{' '}
                        <code className="font-mono-code">VITE_RAW_SOURCE_SUPABASE_URL</code> và{' '}
                        <code className="font-mono-code">VITE_RAW_SOURCE_SUPABASE_ANON_KEY</code> trỏ tới Supabase nguồn.
                      </li>
                      <li>
                        Nếu bảng <code className="font-mono-code">chapter_raw</code> mới tạo trên cùng project, chạy{' '}
                        <code className="font-mono-code">NOTIFY pgrst, &apos;reload schema&apos;;</code> trong SQL Editor.
                      </li>
                    </ul>
                  )}
                </div>
              ) : filteredRawNovels.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#666058] dark:text-[#9D978E]">
                  Không tìm thấy đầu truyện nào khớp từ khóa.
                </div>
              ) : (
                filteredRawNovels.map((item) => {
                  const isSelected = item.novelSlug === selectedSlug;
                  const linkedNovel = novels.find((n) => n.novelSlug === item.novelSlug);
                  return (
                    <button
                      key={item.novelSlug}
                      type="button"
                      onClick={() => setSelectedSlug(item.novelSlug)}
                      className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer space-y-1 ${
                        isSelected
                          ? 'bg-[#EFEAE0] dark:bg-[#1C211E]'
                          : 'hover:bg-[#F5F1E8] dark:hover:bg-[#181C1A]'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-display text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF] truncate">
                          {linkedNovel ? linkedNovel.title : item.suggestedTitle}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-[#2C5E4F] dark:text-[#5B9A84] shrink-0">
                          {item.chapterCount} ch
                        </span>
                      </div>

                      {item.firstTitleZh && (
                        <p className="text-xs text-[#57524C] dark:text-[#A8A29B] truncate">
                          {item.firstTitleZh}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#78716C] dark:text-[#8E8880]">
                        <span className="font-mono truncate max-w-[180px]">{item.novelSlug}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Chương {item.minChapterIndex}–{item.maxChapterIndex}
                        </span>
                        {item.totalWords > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {item.totalWords.toLocaleString('vi-VN')} chữ
                            </span>
                          </>
                        )}
                      </div>

                      {linkedNovel && (
                        <p className="text-[11px] text-[#2C5E4F] dark:text-[#5B9A84] font-medium">
                          Đã liên kết trong Tàng Kinh Các ({linkedNovel.chapters.length} chương)
                        </p>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Column: Configuration & Range */}
          <div className="lg:col-span-7 p-6 overflow-y-auto space-y-6">
            {!selectedRawNovel ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 text-xs text-[#666058] dark:text-[#9D978E]">
                Chọn một đầu truyện ở cột bên trái để cấu hình nhập chương raw vào Vân Mặc Các.
              </div>
            ) : (
              <>
                <div className="space-y-1 border-b border-[#E3DDD1] dark:border-[#232725] pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-mono text-[#666058] dark:text-[#9D978E]">
                      slug: {selectedRawNovel.novelSlug}
                    </span>
                    {selectedRawNovel.sampleSourceUrl && (
                      <span className="inline-flex items-center gap-1 text-xs text-[#666058] dark:text-[#9D978E] truncate max-w-xs">
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{selectedRawNovel.sampleSourceUrl}</span>
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[#57524C] dark:text-[#A8A29B] tabular-nums">
                    Kho nguồn có {selectedRawNovel.chapterCount} chương (từ chương{' '}
                    {selectedRawNovel.minChapterIndex} đến {selectedRawNovel.maxChapterIndex}) ·{' '}
                    {selectedRawNovel.totalWords.toLocaleString('vi-VN')} chữ Hán
                  </div>
                </div>

                {/* Target Mode */}
                <div className="space-y-3">
                  <label className="block text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                    Đích nhập truyện
                  </label>
                  <div className="inline-flex rounded-md border border-[#D6CFC2] dark:border-[#2B302E] p-0.5 bg-[#F3EFE6] dark:bg-[#0D0F0E]">
                    <button
                      type="button"
                      onClick={() => setMode('new_novel')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer ${
                        mode === 'new_novel'
                          ? 'bg-[#FFFFFF] dark:bg-[#1C211E] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                          : 'text-[#666058] dark:text-[#9D978E]'
                      }`}
                    >
                      Tạo bộ truyện mới
                    </button>
                    <button
                      type="button"
                      disabled={novels.length === 0}
                      onClick={() => setMode('add_chapter')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer disabled:opacity-40 ${
                        mode === 'add_chapter'
                          ? 'bg-[#FFFFFF] dark:bg-[#1C211E] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                          : 'text-[#666058] dark:text-[#9D978E]'
                      }`}
                    >
                      Cập nhật truyện đã có
                    </button>
                  </div>
                </div>

                {mode === 'new_novel' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2 space-y-1">
                      <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                        Tên truyện (Tiếng Việt)
                      </label>
                      <input
                        type="text"
                        value={novelTitle}
                        onChange={(e) => setNovelTitle(e.target.value)}
                        placeholder="Ví dụ: Hỗn Độn Thần Đỉnh..."
                        className="w-full px-3 py-2 text-sm rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FFFFFF] dark:bg-[#0D0F0E] focus:outline-none focus:border-[#2C5E4F]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                        Tên gốc / Chương mở đầu (Hán tự)
                      </label>
                      <input
                        type="text"
                        value={chineseTitle}
                        onChange={(e) => setChineseTitle(e.target.value)}
                        placeholder="Tên tiếng Trung..."
                        className="w-full px-3 py-2 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FFFFFF] dark:bg-[#0D0F0E] focus:outline-none focus:border-[#2C5E4F]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                        Tác giả
                      </label>
                      <input
                        type="text"
                        value={author}
                        onChange={(e) => setAuthor(e.target.value)}
                        placeholder="Chưa rõ tác giả"
                        className="w-full px-3 py-2 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FFFFFF] dark:bg-[#0D0F0E] focus:outline-none focus:border-[#2C5E4F]"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                        Thể loại / Cảnh giới
                      </label>
                      <input
                        type="text"
                        value={realmTag}
                        onChange={(e) => setRealmTag(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FFFFFF] dark:bg-[#0D0F0E] focus:outline-none focus:border-[#2C5E4F]"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                        Chọn truyện đích
                      </label>
                      <select
                        value={existingNovelId}
                        onChange={(e) => setExistingNovelId(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FFFFFF] dark:bg-[#0D0F0E] focus:outline-none focus:border-[#2C5E4F]"
                      >
                        {novels.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.title} ({n.chapters.length} chương)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                        Khi gặp chương trùng số
                      </label>
                      <select
                        value={duplicateStrategy}
                        onChange={(e) =>
                          setDuplicateStrategy(e.target.value as RawDuplicateStrategy)
                        }
                        className="w-full px-3 py-2 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FFFFFF] dark:bg-[#0D0F0E] focus:outline-none focus:border-[#2C5E4F]"
                      >
                        <option value="skip_duplicates">Bỏ qua chương đã có</option>
                        <option value="overwrite_raw_keep_translation">
                          Cập nhật Raw (giữ nguyên bản dịch cũ)
                        </option>
                        <option value="append">Thêm tất cả vào cuối</option>
                      </select>
                    </div>
                  </div>
                )}

                {/* Chapter Range Selection */}
                <div className="space-y-3 pt-2 border-t border-[#E3DDD1] dark:border-[#232725]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                      Khoảng chương tải về
                    </label>
                    <span className="text-xs text-[#2C5E4F] dark:text-[#5B9A84] tabular-nums font-medium">
                      Ước tính: {estimatedSelectedCount} chương
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <span className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                        Từ chương
                      </span>
                      <input
                        type="number"
                        min={selectedRawNovel.minChapterIndex}
                        max={selectedRawNovel.maxChapterIndex}
                        value={fromChapter}
                        onChange={(e) => setFromChapter(Number(e.target.value) || 1)}
                        className="w-full px-3 py-1.5 text-sm font-mono tabular-nums rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FFFFFF] dark:bg-[#0D0F0E]"
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                        Đến chương
                      </span>
                      <input
                        type="number"
                        min={selectedRawNovel.minChapterIndex}
                        max={selectedRawNovel.maxChapterIndex}
                        value={toChapter}
                        onChange={(e) => setToChapter(Number(e.target.value) || 1)}
                        className="w-full px-3 py-1.5 text-sm font-mono tabular-nums rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FFFFFF] dark:bg-[#0D0F0E]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setFromChapter(selectedRawNovel.minChapterIndex);
                        setToChapter(selectedRawNovel.maxChapterIndex);
                      }}
                      className={`px-2.5 py-1 text-xs rounded-md border cursor-pointer tabular-nums ${
                        isFullNovelRange
                          ? 'border-[#2C5E4F] dark:border-[#5B9A84] bg-[#2C5E4F]/10 dark:bg-[#5B9A84]/15 text-[#2C5E4F] dark:text-[#6EE7B7] font-medium'
                          : 'border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E]'
                      }`}
                    >
                      Toàn bộ ({selectedRawNovel.chapterCount} chương)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const start = selectedRawNovel.minChapterIndex;
                        setFromChapter(start);
                        setToChapter(Math.min(selectedRawNovel.maxChapterIndex, start + 199));
                      }}
                      className="px-2.5 py-1 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] cursor-pointer"
                    >
                      200 chương đầu
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const start = selectedRawNovel.minChapterIndex;
                        setFromChapter(start);
                        setToChapter(Math.min(selectedRawNovel.maxChapterIndex, start + 49));
                      }}
                      className="px-2.5 py-1 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] cursor-pointer"
                    >
                      50 chương đầu
                    </button>
                  </div>

                  {estimatedSelectedCount > 300 && (
                    <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                      Mẹo: Truyện dài được tự động tải theo từng lô và lưu an toàn trong IndexedDB trên máy cho tới khi bạn nhấn Đồng bộ truyện lên Supabase.
                    </p>
                  )}
                </div>

                {/* Post-import action */}
                <div className="space-y-2 pt-2 border-t border-[#E3DDD1] dark:border-[#232725]">
                  <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                    Sau khi nhập xong
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 'batch' as const, label: 'Mở Dịch Hàng Loạt' },
                      { id: 'reader' as const, label: 'Mở Đọc Truyện' },
                      { id: 'library' as const, label: 'Ở lại Tàng Kinh Các' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setOpenTarget(opt.id)}
                        className={`px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer ${
                          openTarget === opt.id
                            ? 'border-[#2C5E4F] dark:border-[#5B9A84] bg-[#2C5E4F]/10 dark:bg-[#5B9A84]/15 text-[#2C5E4F] dark:text-[#6EE7B7] font-medium'
                            : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#666058] dark:text-[#9D978E]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {importError && (
                  <div className="p-3 rounded-md border border-[#9A3412]/30 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#E07A5F] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{importError}</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#111412] flex items-center justify-between gap-4 shrink-0">
          <span className="text-xs text-[#666058] dark:text-[#9D978E]">
            Liên kết tự động qua <span className="font-mono">novel_slug</span> &amp;{' '}
            <span className="font-mono">raw_chapter_id</span>
          </span>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={importing}
              className="px-4 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={!selectedRawNovel || importing || estimatedSelectedCount <= 0}
              onClick={() => void handleConfirmImport()}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] dark:hover:bg-[#6DAE97] transition-colors cursor-pointer disabled:opacity-50"
            >
              {importing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span className="tabular-nums">
                    {downloadProgress && downloadProgress.total
                      ? `Đang tải ${downloadProgress.loaded}/${downloadProgress.total} chương...`
                      : downloadProgress && downloadProgress.loaded > 0
                      ? `Đang tải ${downloadProgress.loaded} chương...`
                      : 'Đang tải chương...'}
                  </span>
                </>
              ) : (
                <>
                  {mode === 'new_novel' ? (
                    <BookPlus className="w-3.5 h-3.5" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span className="tabular-nums">
                    Nhập {estimatedSelectedCount} chương từ Supabase
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
