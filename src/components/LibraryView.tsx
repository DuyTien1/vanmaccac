import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Cloud,
  CloudUpload,
  Database,
  Download,
  FilePlus2,
  HardDriveDownload,
  ImagePlus,
  LayoutGrid,
  List,
  Lock,
  Maximize2,
  Plus,
  Scissors,
  Search,
  SearchCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { AppView, Novel, NovelMediaItem } from '../types/xianxia';
import { scanLeftoverHanzi } from '../utils/hanziScanner';
import { detectChapterNumberGaps } from '../utils/chapterImporter';
import {
  classifyImageOrientation,
  formatOrientationLabel,
  getClampedAspectRatio,
} from '../utils/imageProcessor';
import { CloudDivider } from './CloudDivider';
import { ImageLightboxModal } from './ImageLightboxModal';

const STORAGE_LIBRARY_LAYOUT_KEY = 'vanmaccac_library_layout_v1';

interface LibraryViewProps {
  isAdmin: boolean;
  onOpenAdminLogin: () => void;
  novels: Novel[];
  activeNovelId: string;
  activeChapterId: string;
  glossaryCount: number;
  aiSummary: string;
  cloudStatusText: string;
  onNavigateView: (view: AppView) => void;
  onSelectChapter: (novelId: string, chapterId: string, targetView: 'reader' | 'auditor') => void;
  onOpenNewModal: (novelId?: string) => void;
  onOpenRawSource?: () => void;
  onOpenBackup: () => void;
  onOpenCloudSync: () => void;
  onExportNovel: (novelId: string) => void;
  onSyncNovel?: (novelId: string) => void;
  onManageMedia?: (novelId: string) => void;
  onDeleteNovel: (novelId: string) => void;
  onDeleteChapter: (novelId: string, chapterId: string) => void;
  onResplitNovel?: (novelId: string) => { added: number; total: number };
}

type CategoryFilter = 'all' | 'has_hanzi' | 'untranslated' | string;
type LibraryLayoutMode = 'list' | 'feed';

export const LibraryView: React.FC<LibraryViewProps> = ({
  isAdmin,
  onOpenAdminLogin,
  novels,
  activeNovelId,
  activeChapterId,
  glossaryCount,
  aiSummary,
  cloudStatusText,
  onNavigateView,
  onSelectChapter,
  onOpenNewModal,
  onOpenRawSource,
  onOpenBackup,
  onOpenCloudSync,
  onExportNovel,
  onSyncNovel,
  onManageMedia,
  onDeleteNovel,
  onDeleteChapter,
  onResplitNovel,
}) => {
  const [confirmNovelId, setConfirmNovelId] = useState<string | null>(null);
  const [confirmChapterKey, setConfirmChapterKey] = useState<string | null>(null);
  const [resplitNotices, setResplitNotices] = useState<Record<string, string>>({});
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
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
  const [lightboxState, setLightboxState] = useState<{
    novelId: string;
    firstChapterId?: string;
    title: string;
    items: NovelMediaItem[];
    index: number;
  } | null>(null);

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

  const openNovelLightbox = (novel: Novel) => {
    const items = buildNovelGallery(novel);
    if (items.length === 0) return;
    const coverIdx = Math.max(
      0,
      items.findIndex((m) => m.isCover || m.url === novel.coverImage)
    );
    setLightboxState({
      novelId: novel.id,
      firstChapterId: novel.chapters[0]?.id,
      title: novel.title,
      items,
      index: coverIdx,
    });
  };

  const activeNovel = novels.find((n) => n.id === activeNovelId) || novels[0];
  const activeChapter =
    activeNovel?.chapters.find((c) => c.id === activeChapterId) || activeNovel?.chapters[0];

  const novelMetrics = useMemo(() => {
    const map = new Map<
      string,
      {
        hanziCount: number;
        untranslatedCount: number;
        translatedCount: number;
        chapterHanziMap: Map<string, number>;
      }
    >();

    let grandTotalHanzi = 0;
    let grandTotalChapters = 0;
    let grandTotalUntranslated = 0;

    for (const novel of novels) {
      let hanziCount = 0;
      let untranslatedCount = 0;
      let translatedCount = 0;
      const chapterHanziMap = new Map<string, number>();

      for (const ch of novel.chapters) {
        grandTotalChapters += 1;
        if (!ch.translatedText.trim()) {
          untranslatedCount += 1;
          grandTotalUntranslated += 1;
        } else {
          translatedCount += 1;
          const cnt = scanLeftoverHanzi(ch.translatedText, false).stats.hanziOccurrences;
          hanziCount += cnt;
          grandTotalHanzi += cnt;
          chapterHanziMap.set(ch.id, cnt);
        }
      }

      map.set(novel.id, {
        hanziCount,
        untranslatedCount,
        translatedCount,
        chapterHanziMap,
      });
    }

    return { map, grandTotalHanzi, grandTotalChapters, grandTotalUntranslated };
  }, [novels]);

  const realmCategories = useMemo(() => {
    const tags = new Set<string>();
    novels.forEach((n) => {
      const primaryTag = n.realmTag.split('·')[0]?.trim();
      if (primaryTag) tags.add(primaryTag);
    });
    return Array.from(tags).slice(0, 4);
  }, [novels]);

  const filteredNovels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return novels.filter((n) => {
      const metrics = novelMetrics.map.get(n.id);
      if (isAdmin && categoryFilter === 'has_hanzi' && (!metrics || metrics.hanziCount === 0)) {
        return false;
      }
      if (isAdmin && categoryFilter === 'untranslated' && (!metrics || metrics.untranslatedCount === 0)) {
        return false;
      }
      if (
        categoryFilter !== 'all' &&
        categoryFilter !== 'has_hanzi' &&
        categoryFilter !== 'untranslated'
      ) {
        if (!n.realmTag.toLowerCase().includes(categoryFilter.toLowerCase())) {
          return false;
        }
      }

      if (!q) return true;
      if (
        n.title.toLowerCase().includes(q) ||
        n.chineseTitle.toLowerCase().includes(q) ||
        n.author.toLowerCase().includes(q)
      ) {
        return true;
      }
      return n.chapters.some((c) => c.title.toLowerCase().includes(q));
    });
  }, [isAdmin, novels, categoryFilter, searchQuery, novelMetrics]);

  // Sidebar curated queue: admin sees auditing/translation queue; guests see reading chapters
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
        }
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
    <div className="mx-auto max-w-[1360px] px-6 py-6 space-y-10">
      {/* Blocksy Daily News Sub-Masthead Utility & Category Strip */}
      <div className="border-y border-[#E3DDD1] dark:border-[#232725] py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#666058] dark:text-[#9D978E]">
          <span className="font-medium text-[#1C1917] dark:text-[#EAE6DF]">Kỳ Thư Tập</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{novels.length} tác phẩm</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{novelMetrics.grandTotalChapters} chương</span>
          {isAdmin && novelMetrics.grandTotalHanzi > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#9A3412] dark:text-[#E07A5F] tabular-nums">
                {novelMetrics.grandTotalHanzi} Hán tự sót
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Category Filter Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                categoryFilter === 'all'
                  ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#EAE6DF] dark:text-[#0D0F0E] font-medium'
                  : 'text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF]'
              }`}
            >
              Tất cả
            </button>
            {realmCategories.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setCategoryFilter(tag)}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === tag
                    ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#EAE6DF] dark:text-[#0D0F0E] font-medium'
                    : 'text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF]'
                }`}
              >
                {tag}
              </button>
            ))}
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setCategoryFilter('has_hanzi')}
                  className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === 'has_hanzi'
                      ? 'bg-[#9A3412] text-[#FBF9F5] dark:bg-[#E07A5F] dark:text-[#0D0F0E] font-medium'
                      : 'text-[#666058] dark:text-[#9D978E] hover:text-[#9A3412] dark:hover:text-[#E07A5F]'
                  }`}
                >
                  Sót Hán tự
                </button>
                <button
                  type="button"
                  onClick={() => setCategoryFilter('untranslated')}
                  className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === 'untranslated'
                      ? 'bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#5B9A84] dark:text-[#0D0F0E] font-medium'
                      : 'text-[#666058] dark:text-[#9D978E] hover:text-[#2C5E4F] dark:hover:text-[#5B9A84]'
                  }`}
                >
                  Chờ dịch
                </button>
              </>
            )}
          </div>

          <div className="h-4 w-px bg-[#E3DDD1] dark:bg-[#232725] hidden sm:block" />

          {/* Inline Broadsheet Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm truyện, chương..."
              className="w-44 sm:w-52 pl-8 pr-7 py-1.5 text-xs rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] placeholder:text-[#8C867E] focus:outline-none focus:border-[#2C5E4F] dark:focus:border-[#5B9A84]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xóa tìm kiếm"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Cloud Sync, Backup & Add Novel Buttons (Admin only) */}
          {isAdmin && (
            <>
              {onOpenRawSource && (
                <button
                  type="button"
                  onClick={onOpenRawSource}
                  title="Lấy truyện trực tiếp từ bảng chapter_raw trên Supabase"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                  <span>Kho Raw</span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenCloudSync}
                title="Đăng nhập & Đồng bộ đám mây Supabase"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                <span>Đám mây</span>
              </button>

              <button
                type="button"
                onClick={onOpenBackup}
                title="Sao lưu & Khôi phục toàn bộ dữ liệu (.json)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <HardDriveDownload className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                <span>Sao lưu</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenNewModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-[#1C1917] text-[#FBF9F5] hover:bg-[#2C5E4F] dark:bg-[#EAE6DF] dark:text-[#0D0F0E] dark:hover:bg-[#5B9A84] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm Truyện</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Blocksy Daily News Featured Broadsheet Hero Grid (Lead Story + Stacked Spotlights) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Dominant Lead Feature (7 cols) */}
        <article className="lg:col-span-7 flex flex-col justify-between space-y-5 lg:pr-8 lg:border-r lg:border-[#E3DDD1] dark:lg:border-[#232725]">
          <div className="space-y-5">
            <div className="aspect-[16/9] w-full overflow-hidden rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F3EFE6] dark:bg-[#141715]">
              <img
                src="/src/assets/images/xianxia_mist_peaks_hero_1797084422081.jpg"
                alt="Thủy mặc sơn thủy tiên hiệp mờ sương trên giấy tuyên chỉ"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover transition-transform duration-300 hover:scale-[1.015]"
              />
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#666058] dark:text-[#9D978E]">
                <span className="font-medium text-[#2C5E4F] dark:text-[#5B9A84]">
                  Tàng Kinh Các
                </span>
                <span aria-hidden="true">·</span>
                <span>Tuyển Tập Tiên Hiệp Cổ Điển</span>
                {activeNovel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeNovel.title}</span>
                  </>
                )}
              </div>

              <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-semibold tracking-tight leading-[1.12] text-[#1C1917] dark:text-[#EAE6DF] text-balance">
                Mỗi trang kinh quyển, một nét mực thanh thuần
              </h1>

              <p className="text-[15px] leading-relaxed text-[#57524C] dark:text-[#A8A29B] max-w-2xl">
                {isAdmin
                  ? 'Không gian đọc truyện tiên hiệp thanh tịnh trên nền giấy tuyên chỉ. Hỗ trợ chuyển ngữ bằng Gemini xoay vòng đa key hoặc XingchiAPI, đồng bộ đám mây Supabase và rà soát làm sạch từng Hán tự còn sót lại.'
                  : 'Không gian đọc truyện tiên hiệp thanh tịnh trên nền giấy tuyên chỉ. Chọn bộ truyện và chương bạn yêu thích trong Tàng Kinh Các bên dưới để bắt đầu đọc ngay.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {activeNovel && activeChapter ? (
              <>
                <button
                  type="button"
                  onClick={() => onSelectChapter(activeNovel.id, activeChapter.id, 'reader')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] dark:hover:bg-[#6DAE97] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <BookOpen className="w-4 h-4" />
                  <span>Đọc tiếp chương hiện tại</span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => onSelectChapter(activeNovel.id, activeChapter.id, 'auditor')}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#F3EFE6] dark:hover:bg-[#171B19] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <SearchCheck className="w-4 h-4 text-[#9A3412] dark:text-[#E07A5F]" />
                    <span>Rà soát Hán tự sót</span>
                  </button>
                )}
              </>
            ) : isAdmin ? (
              <button
                type="button"
                onClick={() => onOpenNewModal()}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Nhập bộ truyện đầu tiên</span>
              </button>
            ) : null}
          </div>
        </article>

        {/* Right Stacked Editorial Spotlights (5 cols) */}
        <aside className="lg:col-span-5 flex flex-col justify-between">
          <div className="editorial-rule-top pt-3 flex items-center justify-between">
            <h2 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              Tiêu Điểm Thư Phòng
            </h2>
            <span className="text-xs text-[#666058] dark:text-[#9D978E]">Tuyển chọn hôm nay</span>
          </div>

          <div className="divide-y divide-[#E3DDD1] dark:divide-[#232725] flex-1 flex flex-col justify-between mt-3">
            {/* Spotlight 1: Active Chapter Reading */}
            <div className="py-4 first:pt-1 flex gap-4 items-start group">
              <div className="relative w-28 sm:w-32 aspect-[4/3] shrink-0 rounded-md overflow-hidden border border-[#E3DDD1] dark:border-[#232725] bg-[#EFEAE0] dark:bg-[#181C1A]">
                {activeNovel?.coverImage ? (
                  <>
                    <img
                      src={activeNovel.coverImage}
                      alt=""
                      aria-hidden="true"
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 w-full h-full object-cover blur-md scale-110 opacity-45"
                    />
                    <img
                      src={activeNovel.coverImage}
                      alt={activeNovel.title}
                      referrerPolicy="no-referrer"
                      className="relative w-full h-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  </>
                ) : (
                  <img
                    src="/src/assets/images/xianxia_pavilion_scrolls_1797084423509.jpg"
                    alt={activeNovel?.title || 'Đọc truyện tiên hiệp'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs text-[#666058] dark:text-[#9D978E]">
                  <span className="text-[#2C5E4F] dark:text-[#5B9A84] font-medium">Đang đọc</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{activeNovel?.realmTag || 'Tàng Kinh Các'}</span>
                </div>
                <h3 className="font-display text-xl font-semibold leading-snug text-[#1C1917] dark:text-[#EAE6DF] line-clamp-2">
                  {activeChapter ? activeChapter.title : 'Khởi đầu hành trình tu tiên'}
                </h3>
                <p className="text-xs text-[#666058] dark:text-[#9D978E] line-clamp-2">
                  {activeNovel
                    ? activeNovel.synopsis
                    : 'Nhập file .txt, .md, .epub hoặc dán văn bản nhiều chương để bắt đầu.'}
                </p>
                {activeNovel && activeChapter && (
                  <button
                    type="button"
                    onClick={() => onSelectChapter(activeNovel.id, activeChapter.id, 'reader')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#2C5E4F] dark:text-[#5B9A84] hover:underline pt-0.5 cursor-pointer"
                  >
                    <span>Mở trang đọc</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Spotlight 2 & 3: Admin only */}
            {isAdmin && (
              <>
                {/* Spotlight 2: Hanzi Auditor */}
                <div className="py-4 flex gap-4 items-start group">
                  <div className="w-28 sm:w-32 aspect-[4/3] shrink-0 rounded-md overflow-hidden border border-[#E3DDD1] dark:border-[#232725] bg-[#EFEAE0] dark:bg-[#181C1A]">
                    <img
                      src="/src/assets/images/xianxia_pavilion_scrolls_1797084423509.jpg"
                      alt="Bàn thư phòng cổ điển bên cửa sổ tròn nhìn ra mây núi"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs text-[#666058] dark:text-[#9D978E]">
                      <span className="text-[#9A3412] dark:text-[#E07A5F] font-medium">
                        Hiệu Đính Thuần Việt
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {novelMetrics.grandTotalHanzi > 0
                          ? `${novelMetrics.grandTotalHanzi} Hán tự sót`
                          : 'Đã sạch Hán tự'}
                      </span>
                    </div>
                    <h3 className="font-display text-xl font-semibold leading-snug text-[#1C1917] dark:text-[#EAE6DF]">
                      Rà soát Hán tự sót &amp; lược ngoặc giải thích
                    </h3>
                    <p className="text-xs text-[#666058] dark:text-[#9D978E] line-clamp-2">
                      Khoanh vùng dải chương liên tục, bỏ qua dấu câu thừa và sửa theo ngữ cảnh 3 đoạn bằng AI.
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigateView('auditor')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF] hover:text-[#9A3412] dark:hover:text-[#E07A5F] pt-0.5 cursor-pointer"
                    >
                      <span>Vào phòng rà soát</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Spotlight 3: Batch AI & Glossary */}
                <div className="py-4 last:pb-1 flex gap-4 items-start group">
                  <div className="w-28 sm:w-32 aspect-[4/3] shrink-0 rounded-md overflow-hidden border border-[#E3DDD1] dark:border-[#232725] bg-[#EFEAE0] dark:bg-[#181C1A]">
                    <img
                      src="/src/assets/images/xianxia_crane_clouds_1797084423224.jpg"
                      alt="Tiên hạc bay giữa mây trắng núi non phiêu miểu"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs text-[#666058] dark:text-[#9D978E]">
                      <span>Dịch Hàng Loạt</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{glossaryCount} thuật ngữ từ điển</span>
                    </div>
                    <h3 className="font-display text-xl font-semibold leading-snug text-[#1C1917] dark:text-[#EAE6DF]">
                      Chuyển ngữ văn phong cổ điển &amp; đồng bộ thuật ngữ
                    </h3>
                    <p className="text-xs text-[#666058] dark:text-[#9D978E] line-clamp-2">
                      Tự động truyền ngữ cảnh chương trước, đồng bộ Tên Riêng và dự phòng hai tầng AI.
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigateView('batch')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF] hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] pt-0.5 cursor-pointer"
                    >
                      <span>Mở xưởng dịch AI</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </aside>
      </section>

      <CloudDivider />

      {/* Blocksy Daily News Main Catalog Feed (8 Cols) + Sticky Editorial Sidebar (4 Cols) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        {/* Main Archive Feed (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          <div className="editorial-rule-top pt-3 flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs text-[#666058] dark:text-[#9D978E]">
                <span>Tàng Kinh Các</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{filteredNovels.length} tác phẩm hiển thị</span>
              </div>
              <h2 className="font-display text-3xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Thư Tịch Hiện Có
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* View Switcher: Classical List vs Masonry Visual Feed */}
              <div
                className="inline-flex items-center p-0.5 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#F5F1E8] dark:bg-[#141715]"
                role="group"
                aria-label="Kiểu hiển thị Tàng Kinh Các"
              >
                <button
                  type="button"
                  onClick={() => changeLayoutMode('list')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    layoutMode === 'list'
                      ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#EAE6DF] dark:text-[#0D0F0E]'
                      : 'text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF]'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>Danh sách</span>
                </button>
                <button
                  type="button"
                  onClick={() => changeLayoutMode('feed')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    layoutMode === 'feed'
                      ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#EAE6DF] dark:text-[#0D0F0E]'
                      : 'text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Lưới Ảnh</span>
                </button>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => onOpenNewModal()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#F3EFE6] dark:hover:bg-[#171B19] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Thêm truyện / chương mới</span>
                </button>
              )}
            </div>
          </div>

          {novels.length === 0 ? (
            <div className="p-12 rounded-md border border-dashed border-[#D6CFC2] dark:border-[#2B302E] bg-[#F5F1E8]/60 dark:bg-[#141715] text-center space-y-4">
              <BookOpen className="w-10 h-10 mx-auto text-[#78716C] dark:text-[#8C867E] opacity-60" />
              <div className="space-y-1">
                <h3 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  Tàng Kinh Các hiện chưa có thư tịch
                </h3>
                <p className="text-sm text-[#666058] dark:text-[#9D978E] max-w-md mx-auto">
                  {isAdmin
                    ? 'Bạn có thể tải lên file .txt, .md, .epub hoặc dán văn bản nhiều chương để hệ thống tự động nhận diện và chia chương.'
                    : 'Hiện chưa có bộ truyện nào được mở trên Tàng Kinh Các. Đăng nhập Admin để nhập truyện mới.'}
                </p>
              </div>
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => onOpenNewModal()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Nhập truyện mới ngay</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAdminLogin}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                  <span>Đăng nhập Admin</span>
                </button>
              )}
            </div>
          ) : filteredNovels.length === 0 ? (
            <div className="p-10 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/50 dark:bg-[#141715] text-center space-y-3">
              <p className="font-display text-xl text-[#1C1917] dark:text-[#EAE6DF]">
                Không tìm thấy tác phẩm phù hợp với bộ lọc hiện tại
              </p>
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter('all');
                  setSearchQuery('');
                }}
                className="px-4 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                Hiển thị tất cả thư tịch
              </button>
            </div>
          ) : layoutMode === 'feed' ? (
            /* Adaptive Masonry Visual Feed (Landscape, Portrait & Square Native Ratios) */
            <div className="columns-1 sm:columns-2 lg:columns-3 gap-5 space-y-5 pt-2">
              {filteredNovels.map((novel) => {
                const dims = resolveNovelCoverDims(novel);
                const ratio = getClampedAspectRatio(dims.width, dims.height, 0.78);
                const orientation = classifyImageOrientation(dims.width, dims.height);
                const gallery = buildNovelGallery(novel);
                const metrics = novelMetrics.map.get(novel.id);
                const totalLeftover = metrics?.hanziCount ?? 0;
                const firstChapter = novel.chapters[0];

                return (
                  <article
                    key={novel.id}
                    className="break-inside-avoid rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] overflow-hidden flex flex-col group"
                  >
                    {novel.coverImage ? (
                      <div
                        className="relative w-full bg-[#EFEAE0] dark:bg-[#181C1A] overflow-hidden cursor-zoom-in"
                        style={{ aspectRatio: String(ratio) }}
                        onClick={() => openNovelLightbox(novel)}
                      >
                        <img
                          src={novel.coverImage}
                          alt={novel.title}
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
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                        />

                        <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded-sm bg-[#141715]/78 text-[#EAE6DF] tabular-nums">
                            {orientation === 'landscape'
                              ? 'Khung ngang'
                              : orientation === 'square'
                              ? 'Khung vuông'
                              : 'Khung dọc'}
                          </span>
                          {gallery.length > 1 && (
                            <span className="px-2 py-0.5 text-[11px] font-medium rounded-sm bg-[#141715]/78 text-[#EAE6DF] tabular-nums">
                              {gallery.length} ảnh
                            </span>
                          )}
                        </div>

                        <span className="absolute bottom-2.5 right-2.5 p-1.5 rounded-sm bg-[#141715]/78 text-[#EAE6DF] opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                          <Maximize2 className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    ) : (
                      <div className="aspect-[4/5] w-full bg-[#F3EFE6] dark:bg-[#181C1A] border-b border-[#E3DDD1] dark:border-[#232725] p-6 flex flex-col items-center justify-center text-center gap-3">
                        <span className="text-[11px] uppercase tracking-widest text-[#78716C] dark:text-[#8C867E]">
                          {novel.realmTag}
                        </span>
                        <h3 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] leading-snug text-balance">
                          {novel.chineseTitle || novel.title}
                        </h3>
                        {isAdmin && onManageMedia && (
                          <button
                            type="button"
                            onClick={() => onManageMedia(novel.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#2C5E4F] dark:text-[#5B9A84] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer whitespace-nowrap"
                          >
                            <ImagePlus className="w-3.5 h-3.5" />
                            <span>Tải ảnh bìa</span>
                          </button>
                        )}
                      </div>
                    )}

                    <div className="p-4 space-y-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#666058] dark:text-[#9D978E]">
                          <span className="truncate">{novel.author}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{novel.chapters.length} chương</span>
                          {isAdmin && totalLeftover > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#9A3412] dark:text-[#E07A5F] tabular-nums">
                                {totalLeftover} sót
                              </span>
                            </>
                          )}
                        </div>

                        <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] leading-snug">
                          {novel.title}
                        </h3>
                        {novel.synopsis && (
                          <p className="text-xs leading-relaxed text-[#57524C] dark:text-[#A8A29B] line-clamp-2">
                            {novel.synopsis}
                          </p>
                        )}
                      </div>

                      <div className="pt-2.5 border-t border-[#E3DDD1] dark:border-[#232725] flex flex-wrap items-center justify-between gap-2">
                        {firstChapter ? (
                          <button
                            type="button"
                            onClick={() => onSelectChapter(novel.id, firstChapter.id, 'reader')}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#2C5E4F] dark:text-[#5B9A84] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>Đọc ngay</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#78716C] dark:text-[#8C867E]">
                            Chưa có chương
                          </span>
                        )}

                        {isAdmin && (
                          <div className="flex items-center gap-1">
                            {onManageMedia && (
                              <button
                                type="button"
                                onClick={() => onManageMedia(novel.id)}
                                title="Quản lý ảnh bìa & album minh họa"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#2C5E4F] dark:hover:text-[#6EE7B7] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer whitespace-nowrap"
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
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border cursor-pointer whitespace-nowrap ${
                                  novel.syncStatus === 'local_only' ||
                                  novel.syncStatus === 'dirty'
                                    ? 'border-[#2C5E4F] dark:border-[#5B9A84] text-[#2C5E4F] dark:text-[#6EE7B7]'
                                    : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B]'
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
                              className="p-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#2C5E4F] cursor-pointer"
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
            <div className="divide-y divide-[#E3DDD1] dark:divide-[#232725] border-y border-[#E3DDD1] dark:border-[#232725]">
              {filteredNovels.map((novel) => {
                const metrics = novelMetrics.map.get(novel.id);
                const totalLeftover = metrics?.hanziCount ?? 0;
                const gapInfo = detectChapterNumberGaps(novel.chapters);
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
                  <article key={novel.id} className="py-7 first:pt-5 last:pb-5 flex flex-col sm:flex-row gap-6">
                    {/* Smart Adaptive Cover Container (Landscape wide vs Portrait upright) */}
                    <div
                      className={`relative shrink-0 rounded-md overflow-hidden border border-[#E3DDD1] dark:border-[#232725] bg-[#EFEAE0] dark:bg-[#181C1A] flex items-center justify-center self-start group ${
                        novel.coverImage && orientation === 'landscape'
                          ? 'w-full sm:w-64'
                          : 'w-36 sm:w-40'
                      }`}
                      style={{
                        aspectRatio: novel.coverImage ? String(adaptiveRatio) : '0.75',
                      }}
                    >
                      {novel.coverImage ? (
                        <button
                          type="button"
                          onClick={() => openNovelLightbox(novel)}
                          className="w-full h-full block cursor-zoom-in relative"
                          title={formatOrientationLabel(dims.width, dims.height)}
                        >
                          <img
                            src={novel.coverImage}
                            alt={novel.title}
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
                            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                          />
                          {galleryCount > 1 && (
                            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 text-[10px] font-medium rounded-sm bg-[#141715]/80 text-[#EAE6DF] tabular-nums">
                              {galleryCount} ảnh
                            </span>
                          )}
                        </button>
                      ) : (
                        <div className="p-4 text-center space-y-2">
                          <span className="text-[11px] uppercase tracking-widest text-[#78716C] dark:text-[#8C867E] block">
                            Kinh Quyển
                          </span>
                          <span className="font-display text-lg font-semibold text-[#1C1917] dark:text-[#EAE6DF] block leading-snug">
                            {novel.chineseTitle || novel.title}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Broadsheet Entry Details */}
                    <div className="flex-1 min-w-0 space-y-4">
                      <div className="space-y-2">
                        {/* Unboxed Metadata Line */}
                        <div className="flex items-center gap-2 text-xs text-[#666058] dark:text-[#9D978E] flex-wrap">
                          <span>{novel.author}</span>
                          <span aria-hidden="true">·</span>
                          <span>{novel.realmTag}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{novel.chapters.length} chương</span>
                          {isAdmin && gapInfo.missingNumbers.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                title={`Số chương bị thiếu trong dãy: ${gapInfo.missingNumbers.join(', ')}`}
                                className="text-[#9A3412] dark:text-[#E07A5F] font-medium tabular-nums"
                              >
                                Thiếu {gapInfo.missingNumbers.length} số (
                                {gapInfo.missingNumbers.slice(0, 4).join(', ')}
                                {gapInfo.missingNumbers.length > 4 ? '…' : ''})
                              </span>
                            </>
                          )}
                          {isAdmin && totalLeftover > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#9A3412] dark:text-[#E07A5F] font-medium tabular-nums">
                                {totalLeftover} Hán tự sót
                              </span>
                            </>
                          )}
                          {isAdmin && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className={`font-medium ${
                                  novel.syncStatus === 'local_only'
                                    ? 'text-[#9A3412] dark:text-[#E07A5F]'
                                    : novel.syncStatus === 'dirty'
                                    ? 'text-[#B45309] dark:text-[#FBBF24]'
                                    : 'text-[#2C5E4F] dark:text-[#5B9A84]'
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

                        {/* Title + Action Toolbar */}
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <h3 className="font-display text-2xl sm:text-[1.7rem] font-semibold text-[#1C1917] dark:text-[#EAE6DF] leading-snug text-balance">
                            {novel.title}
                            {novel.chineseTitle ? (
                              <span className="ml-2 text-base font-normal text-[#78716C] dark:text-[#8C867E]">
                                {novel.chineseTitle}
                              </span>
                            ) : null}
                          </h3>

                          {isAdmin && (
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {onSyncNovel && (
                                <button
                                  type="button"
                                  onClick={() => onSyncNovel(novel.id)}
                                  title="Đồng bộ toàn bộ truyện và chương lên Supabase (có hỏi xác nhận ghi đè)"
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap cursor-pointer transition-colors ${
                                    novel.syncStatus === 'local_only' ||
                                    novel.syncStatus === 'dirty'
                                      ? 'border-[#2C5E4F] dark:border-[#5B9A84] bg-[#2C5E4F]/10 dark:bg-[#5B9A84]/15 text-[#2C5E4F] dark:text-[#6EE7B7] hover:bg-[#2C5E4F] hover:text-[#FBF9F5] dark:hover:bg-[#5B9A84] dark:hover:text-[#0D0F0E]'
                                      : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#2C5E4F] dark:hover:text-[#6EE7B7] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320]'
                                  }`}
                                >
                                  <CloudUpload className="w-3.5 h-3.5" />
                                  <span>Đồng bộ truyện</span>
                                </button>
                              )}

                              {onManageMedia && (
                                <button
                                  type="button"
                                  onClick={() => onManageMedia(novel.id)}
                                  title="Tải hoặc đổi ảnh bìa và album minh họa (hỗ trợ cả ảnh ngang & dọc)"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#2C5E4F] dark:hover:text-[#6EE7B7] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] whitespace-nowrap cursor-pointer"
                                >
                                  <ImagePlus className="w-3.5 h-3.5" />
                                  <span>Ảnh bìa</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => onOpenNewModal(novel.id)}
                                title="Nhập thêm chương vào truyện này"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#2C5E4F] dark:hover:text-[#6EE7B7] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] whitespace-nowrap cursor-pointer"
                              >
                                <FilePlus2 className="w-3.5 h-3.5" />
                                <span>Thêm chương</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => onExportNovel(novel.id)}
                                title="Xuất EPUB, Markdown hoặc TXT"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#2C5E4F] dark:hover:text-[#6EE7B7] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] whitespace-nowrap cursor-pointer"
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
                                className="inline-flex items-center justify-center p-1.5 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#78716C] dark:text-[#9D978E] hover:text-[#9A3412] dark:hover:text-[#E07A5F] hover:border-[#9A3412]/50 hover:bg-[#9A3412]/5 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {isAdmin && isConfirmingNovel && (
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 text-xs">
                            <span className="text-[#9A3412] dark:text-[#E07A5F] font-medium">
                              Xóa truyện &ldquo;{novel.title}&rdquo; ({novel.chapters.length} chương)?
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteNovel(novel.id);
                                  setConfirmNovelId(null);
                                }}
                                className="px-2.5 py-1 rounded bg-[#9A3412] text-[#FBF9F5] hover:bg-[#7C2D12] font-medium cursor-pointer"
                              >
                                Xác nhận xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmNovelId(null)}
                                className="px-2.5 py-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] cursor-pointer"
                              >
                                Hủy
                              </button>
                            </div>
                          </div>
                        )}

                        {isAdmin && gapInfo.missingNumbers.length > 0 && onResplitNovel && (
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md border border-[#9A3412]/25 bg-[#9A3412]/5 text-xs">
                            <span className="text-[#9A3412] dark:text-[#E07A5F]">
                              Dãy số nhảy cóc ({gapInfo.missingNumbers.slice(0, 6).join(', ')}
                              {gapInfo.missingNumbers.length > 6 ? '…' : ''}) — có thể còn chương gộp bên trong.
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
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#2C5E4F]/40 bg-[#FBF9F5] dark:bg-[#141715] text-[#2C5E4F] dark:text-[#6EE7B7] font-medium hover:bg-[#2C5E4F]/10 cursor-pointer whitespace-nowrap"
                            >
                              <Scissors className="w-3 h-3" />
                              <span>Tách lại chương sót</span>
                            </button>
                          </div>
                        )}

                        {isAdmin && resplitMsg && (
                          <div className="px-3 py-1.5 rounded-md border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-xs text-[#2C5E4F] dark:text-[#6EE7B7]">
                            {resplitMsg}
                          </div>
                        )}

                        <p className="text-sm leading-relaxed text-[#57524C] dark:text-[#A8A29B] line-clamp-2">
                          {novel.synopsis}
                        </p>
                      </div>

                      {/* Chapters List */}
                      <div className="pt-3 border-t border-[#E3DDD1] dark:border-[#232725]">
                        {novel.chapters.length === 0 ? (
                          <div className="py-2 flex items-center justify-between text-xs text-[#78716C] dark:text-[#8C867E]">
                            <span>Chưa có chương nào trong bộ truyện này.</span>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => onOpenNewModal(novel.id)}
                                className="text-[#2C5E4F] dark:text-[#5B9A84] hover:underline cursor-pointer"
                              >
                                Nhập chương ngay
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="max-h-60 overflow-y-auto pr-1 divide-y divide-[#E3DDD1]/60 dark:divide-[#232725]/60">
                            {novel.chapters.map((ch) => {
                              const hasTrans = ch.translatedText.trim().length > 0;
                              const leftover = metrics?.chapterHanziMap.get(ch.id) ?? 0;
                              const rowKey = `${novel.id}:${ch.id}`;
                              const isConfirmingChapter = confirmChapterKey === rowKey;

                              return (
                                <div
                                  key={ch.id}
                                  className="flex items-center justify-between gap-3 py-2 px-1.5 hover:bg-[#EFEAE0]/70 dark:hover:bg-[#171B19] transition-colors"
                                >
                                  <button
                                    type="button"
                                    onClick={() => onSelectChapter(novel.id, ch.id, 'reader')}
                                    className="text-left min-w-0 flex-1 flex items-center gap-2.5 cursor-pointer"
                                  >
                                    <span className="text-sm font-medium text-[#1C1917] dark:text-[#EAE6DF] truncate">
                                      {ch.title}
                                    </span>
                                    {!hasTrans ? (
                                      <span className="text-xs text-[#78716C] dark:text-[#8C867E] shrink-0">
                                        {isAdmin ? 'Chưa dịch' : 'Bản gốc'}
                                      </span>
                                    ) : isAdmin && leftover > 0 ? (
                                      <span className="text-xs text-[#9A3412] dark:text-[#E07A5F] tabular-nums shrink-0">
                                        {leftover} sót
                                      </span>
                                    ) : (
                                      <span className="text-xs text-[#2C5E4F] dark:text-[#5B9A84] shrink-0">
                                        {isAdmin ? 'Thuần Việt' : 'Đã dịch'}
                                      </span>
                                    )}
                                  </button>

                                  {isAdmin && isConfirmingChapter ? (
                                    <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onDeleteChapter(novel.id, ch.id);
                                          setConfirmChapterKey(null);
                                        }}
                                        className="px-2 py-0.5 rounded bg-[#9A3412] text-[#FBF9F5] font-medium cursor-pointer"
                                      >
                                        Xóa
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmChapterKey(null)}
                                        className="px-2 py-0.5 rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#666058] dark:text-[#9D978E] cursor-pointer"
                                      >
                                        Hủy
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-3 shrink-0">
                                      {isAdmin && (
                                        <button
                                          type="button"
                                          onClick={() => onSelectChapter(novel.id, ch.id, 'auditor')}
                                          className="text-xs font-medium text-[#666058] dark:text-[#A8A29B] hover:text-[#9A3412] dark:hover:text-[#E07A5F] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                        >
                                          Rà soát
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => onSelectChapter(novel.id, ch.id, 'reader')}
                                        className="inline-flex items-center gap-1 text-xs font-medium text-[#2C5E4F] dark:text-[#5B9A84] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                                      >
                                        <span>Đọc</span>
                                        <ArrowRight className="w-3 h-3" />
                                      </button>
                                      {isAdmin && (
                                        <button
                                          type="button"
                                          onClick={() => setConfirmChapterKey(rowKey)}
                                          title="Xóa chương này"
                                          aria-label={`Xóa ${ch.title}`}
                                          className="p-1 rounded text-[#8C867E] hover:text-[#9A3412] dark:hover:text-[#E07A5F] transition-colors cursor-pointer"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Sticky Blocksy Daily News Editorial Sidebar (4 cols) */}
        <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-8">
          {/* Sidebar Widget 1: Active Reading Desk */}
          {activeNovel && activeChapter && (
            <div className="editorial-rule-top pt-3 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  Kinh Quyển Đang Đọc
                </h3>
                <span className="text-xs text-[#666058] dark:text-[#9D978E] tabular-nums">
                  Chương {activeChapter.number}/{activeNovel.chapters.length}
                </span>
              </div>
              <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#141715] space-y-3">
                <div className="space-y-1">
                  <div className="text-xs text-[#666058] dark:text-[#9D978E]">
                    {activeNovel.title} · {activeNovel.author}
                  </div>
                  <div className="font-display text-lg font-semibold text-[#1C1917] dark:text-[#EAE6DF] leading-snug">
                    {activeChapter.title}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onSelectChapter(activeNovel.id, activeChapter.id, 'reader')}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer whitespace-nowrap"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Đọc ngay</span>
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => onSelectChapter(activeNovel.id, activeChapter.id, 'auditor')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1B1F1D] cursor-pointer whitespace-nowrap"
                    >
                      <SearchCheck className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#E07A5F]" />
                      <span>Rà soát</span>
                    </button>
                  )}
                  {isAdmin && onSyncNovel && (
                    <button
                      type="button"
                      onClick={() => onSyncNovel(activeNovel.id)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1B1F1D] cursor-pointer whitespace-nowrap"
                    >
                      <CloudUpload className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                      <span>Đồng bộ truyện đang mở</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Sidebar Widget 2: Numbered Broadsheet Priority Queue */}
          <div className="editorial-rule-top pt-3 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                {isAdmin ? 'Mục Lục Cần Chú Ý' : 'Đọc Nhanh Theo Chương'}
              </h3>
              <span className="text-xs text-[#666058] dark:text-[#9D978E]">Mở nhanh</span>
            </div>

            {sidebarQueue.length === 0 ? (
              <p className="text-xs text-[#666058] dark:text-[#9D978E] py-3">
                Chưa có chương nào trong thư viện.
              </p>
            ) : (
              <ol className="divide-y divide-[#E3DDD1] dark:divide-[#232725]">
                {sidebarQueue.map((item, idx) => (
                  <li key={`${item.novelId}-${item.chapterId}`} className="py-3 first:pt-1">
                    <button
                      type="button"
                      onClick={() => onSelectChapter(item.novelId, item.chapterId, item.targetView)}
                      className="w-full text-left flex items-start gap-3 group cursor-pointer"
                    >
                      <span className="font-display text-2xl font-semibold text-[#8C867E] dark:text-[#666058] group-hover:text-[#2C5E4F] dark:group-hover:text-[#5B9A84] tabular-nums leading-none pt-0.5 shrink-0">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-sm font-medium text-[#1C1917] dark:text-[#EAE6DF] group-hover:text-[#2C5E4F] dark:group-hover:text-[#5B9A84] truncate">
                          {item.chapterTitle}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-[#666058] dark:text-[#9D978E]">
                          <span className="truncate">{item.novelTitle}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`shrink-0 tabular-nums ${
                              item.isIssue
                                ? 'text-[#9A3412] dark:text-[#E07A5F] font-medium'
                                : ''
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

          {/* Sidebar Widget 3: Studio Directory (Admin) OR Guest Reading Notice */}
          {isAdmin ? (
            <div className="editorial-rule-top pt-3 space-y-3">
              <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Công Cụ Thư Phòng
              </h3>
              <div className="divide-y divide-[#E3DDD1] dark:divide-[#232725] text-sm">
                <button
                  type="button"
                  onClick={() => onNavigateView('glossary')}
                  className="w-full py-2.5 flex items-center justify-between text-[#1C1917] dark:text-[#EAE6DF] hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer"
                >
                  <span>Từ Điển Thuật Ngữ</span>
                  <span className="text-xs text-[#666058] dark:text-[#9D978E] tabular-nums">
                    {glossaryCount} mục
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateView('batch')}
                  className="w-full py-2.5 flex items-center justify-between text-[#1C1917] dark:text-[#EAE6DF] hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer"
                >
                  <span>Dịch Hàng Loạt AI</span>
                  <span className="text-xs text-[#666058] dark:text-[#9D978E] tabular-nums">
                    {novelMetrics.grandTotalUntranslated} chương chờ
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateView('settings')}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-[#1C1917] dark:text-[#EAE6DF] hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer"
                >
                  <span className="shrink-0">Cấu Hình Nguồn AI</span>
                  <span className="text-xs text-[#666058] dark:text-[#9D978E] truncate">
                    {aiSummary}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onOpenCloudSync}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-[#1C1917] dark:text-[#EAE6DF] hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    <Cloud className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                    <span>Đồng Bộ Đám Mây</span>
                  </span>
                  <span className="text-xs text-[#666058] dark:text-[#9D978E] truncate">
                    {cloudStatusText}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onOpenBackup}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-[#1C1917] dark:text-[#EAE6DF] hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    <HardDriveDownload className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                    <span>Sao Lưu &amp; Khôi Phục</span>
                  </span>
                  <span className="text-xs text-[#666058] dark:text-[#9D978E]">.json</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="editorial-rule-top pt-3 space-y-3">
              <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Chế Độ Đọc Truyện
              </h3>
              <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#141715] space-y-3">
                <p className="text-xs leading-relaxed text-[#57524C] dark:text-[#A8A29B]">
                  Bạn đang truy cập với quyền đọc truyện. Các chức năng dịch AI, thêm/xóa truyện và rà soát chỉ mở sau khi đăng nhập Admin.
                </p>
                <button
                  type="button"
                  onClick={onOpenAdminLogin}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                  <span>Đăng nhập Admin</span>
                </button>
              </div>
            </div>
          )}
        </aside>
      </section>

      <ImageLightboxModal
        isOpen={Boolean(lightboxState)}
        title={lightboxState?.title || ''}
        items={lightboxState?.items || []}
        initialIndex={lightboxState?.index ?? 0}
        onClose={() => setLightboxState(null)}
        onSelectIndex={(index) =>
          setLightboxState((prev) => (prev ? { ...prev, index } : null))
        }
        onReadNovel={
          lightboxState?.firstChapterId
            ? () =>
                onSelectChapter(
                  lightboxState.novelId,
                  lightboxState.firstChapterId!,
                  'reader'
                )
            : undefined
        }
      />
    </div>
  );
};
