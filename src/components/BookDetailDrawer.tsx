import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { LibraryReadingStatus, Novel } from '../types/xianxia';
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

  useEffect(() => {
    setImgFailed(false);
    setEditingTitle(false);
    setTitleDraft(novel?.title || '');
  }, [novel?.id, novel?.title]);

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

  if (!novel) return null;

  const pct = totalChapters > 0 ? Math.min(100, Math.round((translatedChapters / totalChapters) * 100)) : 0;
  const untranslatedCount = Math.max(0, totalChapters - translatedChapters);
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
      <aside className="relative z-10 w-full sm:max-w-[460px] max-h-[88dvh] sm:max-h-none sm:h-dvh rounded-t-[20px] sm:rounded-none bg-[var(--page)] text-[var(--ink)] border-t sm:border-t-0 sm:border-l border-[var(--line-2)] shadow-2xl flex flex-col overflow-hidden vmc-drawer-panel">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-[var(--line)] shrink-0">
          <div className="text-xs font-medium text-[var(--muted)] truncate">
            {novel.realmTag || 'Tiên Hiệp'}
            <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
            <span>{READING_STATUS_LABEL[readingStatus]}</span>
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

              <p className="text-xs text-[var(--muted)] tabular-nums">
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
            </div>
          </div>

          {/* Primary Read CTA */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => onStartReading(novel, lastReadChapterId)}
              className="w-full h-11 px-5 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] font-medium text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <IconsaxIcon name="book-open" variant="bold" className="w-4 h-4" />
              <span>
                {lastReadChapterLabel
                  ? `Đọc tiếp · ${lastReadChapterLabel}`
                  : totalChapters > 0
                  ? 'Bắt đầu đọc'
                  : 'Mở trang Đọc Truyện'}
              </span>
            </button>

            <p className="text-xs text-center text-[var(--muted)]">
              Danh sách &amp; chọn chương được quản lý gọn gàng tại tab <strong>Đọc Truyện</strong>.
            </p>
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
        </div>
      </aside>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(drawerNode, document.body) : drawerNode;
};
