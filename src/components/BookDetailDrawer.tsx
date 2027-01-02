import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bookmark, BookmarkCheck, Check, Share2 } from 'lucide-react';
import { Chapter, LibraryReadingStatus, Novel } from '../types/xianxia';
import {
  formatByteSize,
  getOfflineChapterStats,
  getOfflineStorageEstimate,
  removeNovelOffline,
  saveChapterRangeOffline,
} from '../utils/offlineNovelCache';
import { buildAbsoluteAppUrl, buildNovelPath } from '../utils/seoUrls';
import { isNovelFollowed, toggleFollowNovel } from '../utils/readerActivity';
import { IconsaxIcon } from './IconsaxIcon';

interface BookDetailDrawerProps {
  novel: Novel | null;
  totalChapters: number;
  translatedChapters: number;
  rawChapters: number;
  readingStatus: LibraryReadingStatus;
  lastReadChapterLabel?: string;
  lastReadChapterId?: string;
  newRawCount?: number;
  pullingRaw?: boolean;
  isAdmin: boolean;
  canTranslate: boolean;
  relatedNovels?: Novel[];
  loadingToc?: boolean;
  onEnsureToc?: (novelId: string) => Promise<Chapter[]>;
  onSelectRelatedNovel?: (novel: Novel) => void;
  onFollowChanged?: () => void;
  onClose: () => void;
  onStartReading: (novel: Novel, chapterId?: string) => void;
  onOpenBatch?: (novelId: string) => void;
  onOpenAddChapter?: (novelId: string) => void;
  onManageMedia?: (novelId: string) => void;
  onSyncNovel?: (novelId: string) => void;
  onExportNovel?: (novelId: string) => void;
  onPullNewRaw?: (novelId: string) => void;
  onDeleteNovel?: (novelId: string) => void;
  onUpdateTitle?: (novelId: string, nextTitle: string) => void;
}

const READING_STATUS_LABEL: Record<LibraryReadingStatus, string> = {
  unread: 'Chưa đọc',
  reading: 'Đang đọc',
  completed: 'Đã hoàn thành',
  paused: 'Tạm dừng',
};

const TOC_PAGE_SIZE = 50;

function formatRelativeUpdated(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return 'Mới cập nhật';
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return 'Vừa cập nhật';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} ngày trước`;
  return new Date(ts).toLocaleDateString('vi-VN');
}

export const BookDetailDrawer: React.FC<BookDetailDrawerProps> = ({
  novel,
  totalChapters,
  translatedChapters,
  rawChapters,
  readingStatus,
  lastReadChapterLabel,
  lastReadChapterId,
  newRawCount = 0,
  pullingRaw = false,
  isAdmin,
  canTranslate,
  relatedNovels = [],
  loadingToc = false,
  onEnsureToc,
  onSelectRelatedNovel,
  onFollowChanged,
  onClose,
  onStartReading,
  onOpenBatch,
  onOpenAddChapter,
  onManageMedia,
  onSyncNovel,
  onExportNovel,
  onPullNewRaw,
  onDeleteNovel,
  onUpdateTitle,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [offlineCount, setOfflineCount] = useState(0);
  const [offlineBytes, setOfflineBytes] = useState(0);
  const [storageText, setStorageText] = useState('');
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  const [followed, setFollowed] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

  // TOC state
  const [tocSearch, setTocSearch] = useState('');
  const [tocJumpNum, setTocJumpNum] = useState('');
  const [tocPage, setTocPage] = useState(0);
  const [tocSortDesc, setTocSortDesc] = useState(false);
  const [showToc, setShowToc] = useState(false);
  const [tocMsg, setTocMsg] = useState<string | null>(null);

  useEffect(() => {
    setImgFailed(false);
    setEditingTitle(false);
    setTitleDraft(novel?.title || '');
    setOfflineMsg(null);
    setShareCopied(false);
    setTocSearch('');
    setTocJumpNum('');
    setTocPage(0);
    setTocMsg(null);
    if (!novel) {
      setFollowed(false);
      return;
    }
    setFollowed(isNovelFollowed(novel.id));
    let active = true;
    void Promise.all([getOfflineChapterStats(novel.id), getOfflineStorageEstimate()]).then(
      ([stats, est]) => {
        if (!active) return;
        setOfflineCount(stats.count);
        setOfflineBytes(stats.sizeBytes);
        if (est.supported && est.quotaBytes > 0) {
          setStorageText(`${formatByteSize(est.usageBytes)} / ${formatByteSize(est.quotaBytes)}`);
        } else {
          setStorageText('');
        }
      }
    );
    return () => {
      active = false;
    };
  }, [novel?.id, novel?.title]);

  const handleToggleToc = () => {
    const next = !showToc;
    setShowToc(next);
    if (next && novel && onEnsureToc && novel.chapters.length === 0) {
      void onEnsureToc(novel.id);
    }
  };

  const handleToggleFollow = () => {
    if (!novel) return;
    const next = toggleFollowNovel(novel.id, translatedChapters);
    setFollowed(next);
    onFollowChanged?.();
  };

  const handleShareLink = async () => {
    if (!novel) return;
    const url = buildAbsoluteAppUrl(buildNovelPath(novel));
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      }
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2200);
    } catch {
      setShareCopied(false);
    }
  };

  const handleSaveOffline = async () => {
    if (!novel || offlineBusy) return;
    setOfflineBusy(true);
    setOfflineMsg(null);
    try {
      const targetChapters = novel.chapters.filter(
        (c) => c.translatedText.trim().length > 0 || c.rawText.trim().length > 0
      );
      if (targetChapters.length === 0) {
        setOfflineMsg('Chưa có chương nào tải sẵn nội dung. Hãy mở truyện để tải chương trước.');
        return;
      }
      const res = await saveChapterRangeOffline(novel, targetChapters);
      const stats = await getOfflineChapterStats(novel.id);
      setOfflineCount(stats.count);
      setOfflineBytes(stats.sizeBytes);
      setOfflineMsg(`Đã lưu ${res.savedCount} chương (${formatByteSize(res.sizeBytes)}) để đọc offline.`);
    } catch {
      setOfflineMsg('Không thể lưu offline trên thiết bị này.');
    } finally {
      setOfflineBusy(false);
    }
  };

  const handleRemoveOffline = async () => {
    if (!novel || offlineBusy) return;
    setOfflineBusy(true);
    setOfflineMsg(null);
    try {
      await removeNovelOffline(novel.id);
      setOfflineCount(0);
      setOfflineBytes(0);
      setOfflineMsg('Đã xóa bản lưu offline của bộ truyện này.');
    } catch {
      setOfflineMsg('Không thể xóa bản lưu offline.');
    } finally {
      setOfflineBusy(false);
    }
  };

  useEffect(() => {
    if (!novel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    const prevPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      document.body.style.paddingRight = prevPaddingRight;
    };
  }, [novel, onClose]);

  const sortedAndFilteredToc = useMemo(() => {
    if (!novel) return [];
    const q = tocSearch.trim().toLowerCase();
    const list = novel.chapters
      .filter((c) => {
        if (!q) return true;
        return (
          String(c.number).includes(q) ||
          (c.title || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (tocSortDesc ? b.number - a.number : a.number - b.number));
    return list;
  }, [novel, tocSearch, tocSortDesc]);

  const totalTocPages = Math.max(1, Math.ceil(sortedAndFilteredToc.length / TOC_PAGE_SIZE));
  const safeTocPage = Math.min(tocPage, totalTocPages - 1);
  const visibleTocSlice = useMemo(() => {
    const start = safeTocPage * TOC_PAGE_SIZE;
    return sortedAndFilteredToc.slice(start, start + TOC_PAGE_SIZE);
  }, [sortedAndFilteredToc, safeTocPage]);

  if (!novel) return null;

  const pct = totalChapters > 0 ? Math.min(100, Math.round((translatedChapters / totalChapters) * 100)) : 0;
  const untranslatedCount = Math.max(0, totalChapters - translatedChapters);
  const isCompletedTranslation = totalChapters > 0 && translatedChapters >= totalChapters;
  const firstChapterId = novel.chapters[0]?.id;
  const latestChapterNumber =
    novel.latestChapterNumber ||
    (novel.chapters.length > 0 ? Math.max(...novel.chapters.map((c) => c.number || 0)) : 0);

  const syncLabel =
    novel.syncStatus === 'local_only'
      ? 'Chỉ lưu trên máy'
      : novel.syncStatus === 'dirty'
      ? 'Có thay đổi chờ đồng bộ'
      : 'Đã đồng bộ Cloud';

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== novel.title && onUpdateTitle) {
      onUpdateTitle(novel.id, trimmed);
    }
    setEditingTitle(false);
  };

  const handleJumpByNumber = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(tocJumpNum.trim());
    if (!Number.isFinite(num) || num <= 0) {
      setTocMsg('Nhập số chương hợp lệ.');
      return;
    }
    const found = novel.chapters.find((c) => c.number === num);
    if (found) {
      setTocMsg(null);
      onStartReading(novel, found.id);
    } else {
      setTocMsg(`Không tìm thấy chương ${num} trong mục lục đã tải.`);
    }
  };

  const drawerNode = (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-stretch justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`Chi tiết truyện ${novel.title}`}
    >
      {/* Backdrop */}
      <button
        type="button"
        onClick={onClose}
        aria-label="Đóng bảng chi tiết"
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px] cursor-pointer vmc-drawer-backdrop"
      />

      {/* Drawer Panel — bottom sheet on mobile, right slide-over on desktop */}
      <aside className="relative z-10 w-full sm:max-w-[500px] max-h-[90dvh] sm:max-h-none sm:h-dvh rounded-t-[20px] sm:rounded-none bg-[var(--page)] text-[var(--ink)] border-t sm:border-t-0 sm:border-l border-[var(--line-2)] shadow-2xl flex flex-col overflow-hidden vmc-drawer-panel">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-[var(--line)] shrink-0">
          <div className="text-xs font-medium text-[var(--muted)] truncate">
            {novel.realmTag || 'Tiên Hiệp'}
            <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
            <span>{READING_STATUS_LABEL[readingStatus]}</span>
            <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
            <span className={isCompletedTranslation ? 'text-[var(--good)] font-semibold' : 'text-[var(--accent-text)]'}>
              {isCompletedTranslation ? 'Đã dịch đủ' : 'Đang ra'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--card-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] transition-colors cursor-pointer"
          >
            <IconsaxIcon name="close-circle" className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {/* Cover + Title Block */}
          <div className="flex gap-5 items-start">
            <div className="vmc-book-object w-28 sm:w-32 aspect-[2/3] rounded-[5px_9px_9px_5px] overflow-hidden shrink-0 bg-[var(--side)]">
              <span className="vmc-book-spine" aria-hidden="true" />
              {novel.coverImage && !imgFailed ? (
                <img
                  src={novel.coverImage}
                  alt={novel.title}
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full p-3 flex flex-col justify-between text-[#eef1ea]">
                  <span className="text-[9px] uppercase tracking-[0.12em] opacity-85">
                    {novel.realmTag || 'Tiên Hiệp'}
                  </span>
                  <span className="font-display text-sm font-semibold leading-snug line-clamp-4 text-balance">
                    {novel.title}
                  </span>
                  <span className="text-[10px] opacity-80 truncate">
                    {novel.author || 'Khuyết danh'}
                  </span>
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              {editingTitle ? (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitTitle();
                      if (e.key === 'Escape') {
                        setTitleDraft(novel.title);
                        setEditingTitle(false);
                      }
                    }}
                    autoFocus
                    className="w-full px-2.5 py-1.5 text-sm font-medium rounded-md border border-[var(--accent)] bg-[var(--card)] text-[var(--ink)]"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={commitTitle}
                      className="px-3 py-1 text-xs font-medium rounded-md bg-[var(--accent)] text-[var(--accent-ink)] cursor-pointer"
                    >
                      Lưu tên
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTitleDraft(novel.title);
                        setEditingTitle(false);
                      }}
                      className="px-3 py-1 text-xs font-medium rounded-md border border-[var(--line)] text-[var(--muted)] cursor-pointer"
                    >
                      Hủy
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2">
                  <h2 className="font-display text-2xl sm:text-[1.7rem] font-semibold leading-[1.15] text-[var(--ink)] text-balance flex-1 min-w-0">
                    {novel.title}
                  </h2>
                  {isAdmin && onUpdateTitle && (
                    <button
                      type="button"
                      onClick={() => setEditingTitle(true)}
                      aria-label="Sửa tên truyện"
                      className="p-1.5 rounded-md text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer shrink-0"
                    >
                      <IconsaxIcon name="edit-2" className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}

              {novel.chineseTitle && (
                <p className="text-xs text-[var(--muted)] truncate">{novel.chineseTitle}</p>
              )}

              <p className="text-sm text-[var(--ink-2)]">
                Tác giả: <strong className="font-medium text-[var(--ink)]">{novel.author || 'Khuyết danh'}</strong>
              </p>

              <div className="space-y-1 text-xs text-[var(--muted)] tabular-nums">
                <p>
                  {totalChapters.toLocaleString('vi-VN')} chương
                  <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
                  {translatedChapters.toLocaleString('vi-VN')} đã dịch
                  {rawChapters > translatedChapters && (
                    <>
                      <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
                      {rawChapters - translatedChapters} có raw
                    </>
                  )}
                </p>
                <p>
                  {latestChapterNumber > 0 ? `Mới nhất: Ch.${latestChapterNumber}` : 'Chưa có chương'}
                  <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
                  <span>{formatRelativeUpdated(novel.updatedAt)}</span>
                </p>
              </div>
            </div>
          </div>

          {/* Primary Read CTAs + Follow + Share */}
          <div className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => onStartReading(novel, lastReadChapterId)}
                className="flex-1 h-11 px-5 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] font-medium text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <IconsaxIcon name="book-open" variant="bold" className="w-4 h-4" />
                <span className="truncate">
                  {lastReadChapterLabel
                    ? `Đọc tiếp · ${lastReadChapterLabel}`
                    : totalChapters > 0
                    ? 'Đọc từ đầu'
                    : 'Mở trang Đọc Truyện'}
                </span>
              </button>

              {lastReadChapterId && (
                <button
                  type="button"
                  onClick={() => onStartReading(novel, firstChapterId)}
                  className="h-11 px-4 rounded-lg border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-xs font-semibold text-[var(--ink)] whitespace-nowrap cursor-pointer"
                >
                  Đọc từ đầu
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleToggleFollow}
                className={`h-9 px-3 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  followed
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'border-[var(--line)] bg-[var(--card)] text-[var(--ink)] hover:bg-[var(--card-2)]'
                }`}
              >
                {followed ? (
                  <BookmarkCheck className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Bookmark className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{followed ? 'Đang theo dõi' : 'Theo dõi truyện'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleShareLink()}
                className="h-9 px-3 rounded-lg border border-[var(--line)] bg-[var(--card)] text-[var(--ink)] hover:bg-[var(--card-2)] text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {shareCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[var(--good)] shrink-0" />
                    <span className="text-[var(--good)]">Đã chép link</span>
                  </>
                ) : (
                  <>
                    <Share2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Chia sẻ link sạch</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Translation Progress */}
          <div className="pt-4 border-t border-[var(--line)] space-y-2">
            <div className="flex items-baseline justify-between text-xs">
              <span className="font-medium text-[var(--ink-2)]">Tiến độ Việt hóa</span>
              <span className="font-mono-code font-medium text-[var(--ink)] tabular-nums">
                {pct}% ({translatedChapters}/{totalChapters} ch)
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--track)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            {untranslatedCount > 0 && (
              <p className="text-xs text-[var(--muted)] tabular-nums">
                Còn {untranslatedCount.toLocaleString('vi-VN')} chương chưa dịch.
              </p>
            )}
          </div>

          {/* Synopsis */}
          <div className="pt-4 border-t border-[var(--line)] space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
              Giới thiệu
            </h3>
            <p className="text-sm leading-relaxed text-[var(--ink-2)] whitespace-pre-line">
              {novel.synopsis?.trim() || 'Chưa có lời giới thiệu cho tác phẩm này.'}
            </p>
          </div>

          {/* Paginated Table of Contents with Search & Jump */}
          <div className="pt-4 border-t border-[var(--line)] space-y-3">
            <button
              type="button"
              onClick={handleToggleToc}
              className="w-full flex items-center justify-between gap-2 text-left cursor-pointer group"
            >
              <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--muted)] group-hover:text-[var(--ink)] transition-colors">
                Mục lục chương ({novel.chapters.length > 0 ? novel.chapters.length : totalChapters})
              </h3>
              <span className="text-xs font-medium text-[var(--accent-text)]">
                {showToc ? 'Thu gọn' : 'Mở mục lục'}
              </span>
            </button>

            {showToc && (
              <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--card)] p-3">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={tocSearch}
                    onChange={(e) => {
                      setTocSearch(e.target.value);
                      setTocPage(0);
                    }}
                    placeholder="Tìm tên hoặc số chương..."
                    className="flex-1 h-9 px-3 rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-xs text-[var(--ink)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <form onSubmit={handleJumpByNumber} className="flex gap-1.5 shrink-0">
                    <input
                      type="number"
                      min={1}
                      value={tocJumpNum}
                      onChange={(e) => {
                        setTocJumpNum(e.target.value);
                        setTocMsg(null);
                      }}
                      placeholder="Số ch."
                      className="w-20 h-9 px-2.5 rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-xs tabular-nums text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="submit"
                      className="h-9 px-3 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold cursor-pointer"
                    >
                      Đi
                    </button>
                  </form>
                </div>

                {tocMsg && <p className="text-[11px] text-[var(--bad)]">{tocMsg}</p>}

                <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                  <span className="tabular-nums">
                    {sortedAndFilteredToc.length.toLocaleString('vi-VN')} chương phù hợp
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setTocSortDesc((d) => !d);
                      setTocPage(0);
                    }}
                    className="font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                  >
                    {tocSortDesc ? 'Mới nhất trước ↓' : 'Từ đầu ↑'}
                  </button>
                </div>

                {loadingToc && novel.chapters.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--muted)]">
                    Đang tải mục lục…
                  </p>
                ) : visibleTocSlice.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--muted)]">
                    Không có chương phù hợp.
                  </p>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-[var(--line)] pr-1">
                    {visibleTocSlice.map((ch) => {
                      const isCurrent = ch.id === lastReadChapterId;
                      const isTranslated = Boolean(ch.hasTranslated || ch.translatedText.trim().length > 0);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => onStartReading(novel, ch.id)}
                          className={`w-full py-2 px-2 flex items-center justify-between gap-2 text-left rounded-md hover:bg-[var(--card-2)] cursor-pointer transition-colors ${
                            isCurrent ? 'bg-[var(--accent-soft)]/50' : ''
                          }`}
                        >
                          <span className="text-xs text-[var(--ink)] truncate">
                            <span className="font-mono-code text-[var(--muted)] mr-2 tabular-nums">
                              Ch.{ch.number}
                            </span>
                            {ch.title}
                          </span>
                          <span
                            className={`text-[10px] font-medium shrink-0 ${
                              isCurrent
                                ? 'text-[var(--accent-text)]'
                                : isTranslated
                                ? 'text-[var(--good)]'
                                : 'text-[var(--muted)]'
                            }`}
                          >
                            {isCurrent ? 'Đang đọc' : isTranslated ? 'Đã dịch' : 'Raw'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {totalTocPages > 1 && (
                  <div className="flex items-center justify-between pt-2 border-t border-[var(--line)] text-xs">
                    <button
                      type="button"
                      disabled={safeTocPage <= 0}
                      onClick={() => setTocPage((p) => Math.max(0, p - 1))}
                      className="px-2.5 py-1 rounded-md border border-[var(--line)] disabled:opacity-40 cursor-pointer"
                    >
                      Trang trước
                    </button>
                    <span className="text-[11px] text-[var(--muted)] tabular-nums">
                      Trang {safeTocPage + 1} / {totalTocPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeTocPage >= totalTocPages - 1}
                      onClick={() => setTocPage((p) => Math.min(totalTocPages - 1, p + 1))}
                      className="px-2.5 py-1 rounded-md border border-[var(--line)] disabled:opacity-40 cursor-pointer"
                    >
                      Trang sau
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Admin Quick Actions */}
          {(isAdmin || canTranslate) && (
            <div className="pt-4 border-t border-[var(--line)] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
                  Quản trị tác phẩm
                </h3>
                {isAdmin && (
                  <span className="text-[11px] text-[var(--muted)]">{syncLabel}</span>
                )}
              </div>

              {isAdmin && newRawCount > 0 && onPullNewRaw && (
                <button
                  type="button"
                  disabled={pullingRaw}
                  onClick={() => onPullNewRaw(novel.id)}
                  className="w-full h-10 px-4 rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs font-medium flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-60 cursor-pointer"
                >
                  <IconsaxIcon name="refresh" className="w-4 h-4" />
                  <span>
                    {pullingRaw ? 'Đang kéo chương mới...' : `Kéo ${newRawCount} chương Raw mới`}
                  </span>
                </button>
              )}

              <div className="grid grid-cols-2 gap-2">
                {canTranslate && onOpenBatch && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenBatch(novel.id);
                    }}
                    className="h-10 px-3 rounded-lg border border-[var(--line)] bg-[var(--card)] hover:bg-[var(--card-2)] text-xs font-medium text-[var(--ink)] flex items-center gap-2 cursor-pointer"
                  >
                    <IconsaxIcon name="translate" className="w-4 h-4 text-[var(--accent-text)]" />
                    <span className="truncate">Dịch hàng loạt</span>
                  </button>
                )}

                {isAdmin && onOpenAddChapter && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAddChapter(novel.id);
                    }}
                    className="h-10 px-3 rounded-lg border border-[var(--line)] bg-[var(--card)] hover:bg-[var(--card-2)] text-xs font-medium text-[var(--ink)] flex items-center gap-2 cursor-pointer"
                  >
                    <IconsaxIcon name="add" className="w-4 h-4 text-[var(--accent-text)]" />
                    <span className="truncate">Thêm chương</span>
                  </button>
                )}

                {isAdmin && onManageMedia && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onManageMedia(novel.id);
                    }}
                    className="h-10 px-3 rounded-lg border border-[var(--line)] bg-[var(--card)] hover:bg-[var(--card-2)] text-xs font-medium text-[var(--ink)] flex items-center gap-2 cursor-pointer"
                  >
                    <IconsaxIcon name="image" className="w-4 h-4 text-[var(--accent-text)]" />
                    <span className="truncate">Ảnh bìa &amp; media</span>
                  </button>
                )}

                {isAdmin && onSyncNovel && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSyncNovel(novel.id);
                    }}
                    className="h-10 px-3 rounded-lg border border-[var(--line)] bg-[var(--card)] hover:bg-[var(--card-2)] text-xs font-medium text-[var(--ink)] flex items-center gap-2 cursor-pointer"
                  >
                    <IconsaxIcon name="cloud-change" className="w-4 h-4 text-[var(--accent-text)]" />
                    <span className="truncate">Đồng bộ bộ này</span>
                  </button>
                )}

                {isAdmin && onExportNovel && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onExportNovel(novel.id);
                    }}
                    className="h-10 px-3 rounded-lg border border-[var(--line)] bg-[var(--card)] hover:bg-[var(--card-2)] text-xs font-medium text-[var(--ink)] flex items-center gap-2 cursor-pointer"
                  >
                    <IconsaxIcon name="document-download" className="w-4 h-4 text-[var(--accent-text)]" />
                    <span className="truncate">Xuất EPUB / TXT</span>
                  </button>
                )}

                {isAdmin && onDeleteNovel && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onDeleteNovel(novel.id);
                    }}
                    className="h-10 px-3 rounded-lg border border-[var(--bad)]/30 bg-[var(--bad)]/5 hover:bg-[var(--bad)]/12 text-xs font-medium text-[var(--bad)] flex items-center gap-2 cursor-pointer"
                  >
                    <IconsaxIcon name="trash" className="w-4 h-4" />
                    <span className="truncate">Xóa đầu truyện</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Offline Reading Panel */}
          <div className="pt-4 border-t border-[var(--line)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--muted)]">
                Đọc offline trên thiết bị
              </span>
              {storageText && (
                <span className="text-[11px] text-[var(--muted)] tabular-nums">
                  Bộ nhớ: {storageText}
                </span>
              )}
            </div>
            <div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--card-2)]/60 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--ink)] tabular-nums">
                  {offlineCount > 0
                    ? `Đã lưu ${offlineCount} chương (${formatByteSize(offlineBytes)})`
                    : 'Chưa lưu chương nào trên máy này'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={offlineBusy}
                  onClick={() => void handleSaveOffline()}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <IconsaxIcon name="document-download" className="w-3.5 h-3.5" />
                  <span>{offlineBusy ? 'Đang lưu…' : 'Tải để đọc offline'}</span>
                </button>
                {offlineCount > 0 && (
                  <button
                    type="button"
                    disabled={offlineBusy}
                    onClick={() => void handleRemoveOffline()}
                    className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--line-2)] text-xs font-medium text-[var(--bad)] hover:bg-[var(--bad)]/10 disabled:opacity-50 cursor-pointer"
                  >
                    <IconsaxIcon name="trash" className="w-3.5 h-3.5" />
                    <span>Xóa bản offline</span>
                  </button>
                )}
              </div>
              {offlineMsg && (
                <p className="text-[11px] text-[var(--accent-text)]">{offlineMsg}</p>
              )}
            </div>
          </div>

          {/* Related Novels in same genre */}
          {relatedNovels.length > 0 && onSelectRelatedNovel && (
            <div className="pt-4 border-t border-[var(--line)] space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
                Truyện cùng thể loại
              </h3>
              <div className="grid grid-cols-2 gap-2.5">
                {relatedNovels.slice(0, 4).map((rel) => (
                  <button
                    key={rel.id}
                    type="button"
                    onClick={() => onSelectRelatedNovel(rel)}
                    className="flex items-center gap-2.5 p-2 rounded-lg border border-[var(--line)] bg-[var(--card)] hover:bg-[var(--card-2)] text-left cursor-pointer transition-colors min-w-0"
                  >
                    <div className="w-9 aspect-[2/3] rounded-[3px_5px_5px_3px] overflow-hidden bg-[var(--side)] shrink-0">
                      {rel.coverImage ? (
                        <img
                          src={rel.coverImage}
                          alt={rel.title}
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
                      <p className="text-xs font-semibold text-[var(--ink)] line-clamp-2 leading-tight">
                        {rel.title}
                      </p>
                      <p className="text-[10.5px] text-[var(--muted)] truncate mt-0.5">
                        {rel.author || 'Khuyết danh'}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(drawerNode, document.body) : drawerNode;
};
