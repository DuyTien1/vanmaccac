/* Lucian UX/UI Prompt #439 & #258 inspired cover loading & card polish · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#439 */
import React, { useEffect, useMemo, useState } from 'react';
import { LibraryReadingStatus, Novel } from '../types/xianxia';
import { IconsaxIcon } from './IconsaxIcon';

interface BookshelfCardProps {
  novel: Novel;
  totalChapters: number;
  translatedChapters: number;
  readingStatus: LibraryReadingStatus;
  lastReadChapterId?: string;
  lastReadChapterNumber?: number;
  lastReadScrollPct?: number;
  readChapterCount?: number;
  newRawCount?: number;
  isSelected?: boolean;
  onOpen: (novel: Novel) => void;
  onPrefetchToc?: (novelId: string) => void;
}

const COVER_PALETTES = [
  { bg: 'linear-gradient(155deg, #243e29 0%, #16261a 100%)', ink: '#f2ead9', accent: '#c9d7a9', seal: '仙' },
  { bg: 'linear-gradient(155deg, #3b2d22 0%, #231912 100%)', ink: '#f6eee0', accent: '#d9b98c', seal: '武' },
  { bg: 'linear-gradient(155deg, #263547 0%, #16202c 100%)', ink: '#eef2f6', accent: '#a7c4dc', seal: '玄' },
  { bg: 'linear-gradient(155deg, #4b2b27 0%, #2b1715 100%)', ink: '#f8ece6', accent: '#e0b0a4', seal: '魔' },
  { bg: 'linear-gradient(155deg, #363932 0%, #1f221d 100%)', ink: '#f0efe7', accent: '#c3c7b0', seal: '道' },
  { bg: 'linear-gradient(155deg, #3e3142 0%, #231a26 100%)', ink: '#f4edf5', accent: '#d0b7d6', seal: '墨' },
];

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function getCoverPalette(novel: Pick<Novel, 'id' | 'title' | 'realmTag'>) {
  const tag = (novel.realmTag || '').toLowerCase();
  if (/tiên|tu chân|tu tiên|trường sinh|linh khí/.test(tag)) return COVER_PALETTES[0];
  if (/kiếm|võ|hiệp|giang hồ/.test(tag)) return COVER_PALETTES[1];
  if (/huyền huyễn|dị giới|đô thị|khoa huyễn|hệ thống/.test(tag)) return COVER_PALETTES[2];
  if (/ma|hắc ám|linh dị|kinh dị|quỷ/.test(tag)) return COVER_PALETTES[3];
  if (/lịch sử|quân sự|cổ đại|dã sử|quan trường/.test(tag)) return COVER_PALETTES[4];
  if (/ngôn tình|cổ trang|nữ tần|cung đấu/.test(tag)) return COVER_PALETTES[5];
  return COVER_PALETTES[hashString(novel.realmTag || novel.id || novel.title) % COVER_PALETTES.length];
}

function formatReadingProgress(opts: {
  readingStatus: LibraryReadingStatus;
  lastReadChapterId?: string;
  lastReadChapterNumber?: number;
  lastReadScrollPct?: number;
  readChapterCount?: number;
  totalChapters: number;
}): { label: string; isRead: boolean } {
  const {
    readingStatus,
    lastReadChapterId,
    lastReadChapterNumber,
    lastReadScrollPct = 0,
    readChapterCount = 0,
    totalChapters,
  } = opts;

  const hasRead =
    readingStatus !== 'unread' || Boolean(lastReadChapterId) || readChapterCount > 0;

  if (!hasRead) {
    return { label: 'Chưa đọc', isRead: false };
  }

  if (readingStatus === 'completed') {
    if (lastReadChapterNumber && totalChapters > 0) {
      return { label: `Đã đọc xong (${totalChapters} ch)`, isRead: true };
    }
    return { label: 'Đã đọc xong', isRead: true };
  }

  const pctPart = lastReadScrollPct > 0 ? ` · ${lastReadScrollPct}%` : '';

  if (readingStatus === 'paused') {
    if (lastReadChapterNumber) {
      return { label: `Tạm dừng · Ch.${lastReadChapterNumber}${pctPart}`, isRead: true };
    }
    return { label: 'Tạm dừng', isRead: true };
  }

  if (lastReadChapterNumber) {
    return { label: `Đọc tới Ch.${lastReadChapterNumber}${pctPart}`, isRead: true };
  }

  if (readChapterCount > 0) {
    return {
      label:
        totalChapters > 0
          ? `Đã đọc ${readChapterCount}/${totalChapters} ch`
          : `Đã đọc ${readChapterCount} ch`,
      isRead: true,
    };
  }

  if (lastReadScrollPct > 0) {
    return { label: `Đang đọc · ${lastReadScrollPct}%`, isRead: true };
  }

  return { label: 'Đang đọc', isRead: true };
}

export const BookshelfCard: React.FC<BookshelfCardProps> = ({
  novel,
  totalChapters,
  translatedChapters,
  readingStatus,
  lastReadChapterId,
  lastReadChapterNumber,
  lastReadScrollPct = 0,
  readChapterCount = 0,
  newRawCount = 0,
  isSelected = false,
  onOpen,
  onPrefetchToc,
}) => {
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgLoaded(false);
    setImgFailed(false);
  }, [novel.coverImage]);

  const palette = useMemo(
    () => getCoverPalette(novel),
    [novel.id, novel.title, novel.realmTag]
  );

  const showImage = Boolean(novel.coverImage) && !imgFailed;
  const pct = totalChapters > 0 ? Math.min(100, Math.round((translatedChapters / totalChapters) * 100)) : 0;
  const readInfo = formatReadingProgress({
    readingStatus,
    lastReadChapterId,
    lastReadChapterNumber,
    lastReadScrollPct,
    readChapterCount,
    totalChapters,
  });

  return (
    <button
      type="button"
      onClick={() => onOpen(novel)}
      onMouseEnter={() => onPrefetchToc?.(novel.id)}
      onFocus={() => onPrefetchToc?.(novel.id)}
      className="group flex flex-col w-full text-left focus:outline-none cursor-pointer"
      aria-label={`Mở thông tin truyện ${novel.title}`}
    >
      {/* Book Volume Standing on Shelf */}
      <div className="relative w-full px-1 sm:px-1.5">
        <div
          className={`vmc-book-object relative w-full aspect-[2/3] rounded-[5px_9px_9px_5px] overflow-hidden group-focus-visible:ring-2 group-focus-visible:ring-[var(--accent)] group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-[var(--page)] ${
            isSelected ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--page)]' : ''
          }`}
          style={!showImage ? { background: palette.bg } : undefined}
        >
          <span className="vmc-book-spine" aria-hidden="true" />

          {showImage ? (
            <>
              {!imgLoaded && (
                <div className="u439-bone absolute inset-0" aria-hidden="true" />
              )}
              <img
                src={novel.coverImage}
                alt={novel.title}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgFailed(true)}
                className={`vmc-book-cover-img w-full h-full object-cover transition-opacity duration-300 ${
                  imgLoaded ? 'opacity-100' : 'opacity-0'
                }`}
              />
            </>
          ) : (
            <div
              className="relative w-full h-full p-4 pl-5 pb-16 flex flex-col justify-between"
              style={{ color: palette.ink }}
            >
              {/* Subtle editorial inner hairline frame */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-2 left-3 rounded-[2px] border opacity-20"
                style={{ borderColor: palette.accent }}
              />
              <div className="flex items-start justify-between gap-2 relative z-[1]">
                <div
                  className="text-[10px] font-medium tracking-[0.14em] uppercase opacity-90 truncate"
                  style={{ color: palette.accent }}
                >
                  {novel.realmTag || 'Tiên Hiệp'}
                </div>
                <span
                  aria-hidden="true"
                  className="shrink-0 w-5 h-5 rounded-[3px] border text-[10px] font-display font-semibold flex items-center justify-center opacity-75"
                  style={{ borderColor: palette.accent, color: palette.accent }}
                >
                  {palette.seal}
                </span>
              </div>
              <div className="space-y-2 my-auto relative z-[1]">
                <div
                  className="w-8 h-px opacity-60"
                  style={{ backgroundColor: palette.accent }}
                />
                <div className="font-display text-[19px] sm:text-[21px] font-semibold leading-[1.18] line-clamp-3 text-balance">
                  {novel.title}
                </div>
                {novel.chineseTitle && (
                  <div className="text-[11px] opacity-80 truncate">
                    {novel.chineseTitle}
                  </div>
                )}
              </div>
              <div className="text-[11px] opacity-85 truncate relative z-[1]">
                {novel.author || 'Khuyết danh'}
              </div>
            </div>
          )}

          {/* Reading status & chapter count inside the book cover */}
          <div className="absolute inset-x-0 bottom-0 pt-10 pb-2.5 px-2.5 pl-3.5 bg-gradient-to-t from-black/88 via-black/58 to-transparent z-[4] space-y-1.5 pointer-events-none">
            <div
              className={`flex items-center gap-1 text-[10.5px] leading-tight tabular-nums truncate ${
                readInfo.isRead ? 'text-[#e5eedb] font-semibold' : 'text-[#dedbd2]/90 font-medium'
              }`}
              title={readInfo.label}
            >
              <IconsaxIcon
                name={readInfo.isRead ? 'bookmark' : 'book-open'}
                variant={readInfo.isRead ? 'bold' : 'linear'}
                className="w-3 h-3 shrink-0 opacity-90"
              />
              <span className="truncate">{readInfo.label}</span>
            </div>

            <div className="space-y-1">
              <div className="h-[2px] w-full rounded-full bg-white/25 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#c9dbae] transition-all duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] text-[#e5e2d8]/90 tabular-nums leading-none">
                <span className="truncate">
                  {totalChapters > 0 ? `${translatedChapters}/${totalChapters} ch` : 'Chưa có chương'}
                </span>
                <span className="shrink-0 opacity-85">
                  {totalChapters > 0 ? `${pct}%` : 'Mới'}
                </span>
              </div>
            </div>
          </div>

          {newRawCount > 0 && (
            <div
              className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-ink)] text-[10px] font-semibold tabular-nums shadow-sm z-[5]"
              title={`Có ${newRawCount} chương raw mới`}
            >
              +{newRawCount}
            </div>
          )}
        </div>

        {/* Contact shadow grounding book on the shelf */}
        <div className="vmc-book-contact-shadow" aria-hidden="true" />
      </div>

      {/* Essential Minimal Title & Author Beneath the Plank */}
      <div className="pt-2.5 px-1 space-y-0.5 min-w-0">
        <h3 className="text-[14px] font-semibold leading-[1.3] text-[var(--ink)] line-clamp-2 group-hover:text-[var(--accent-text)] transition-colors">
          {novel.title}
        </h3>

        <p className="text-[12px] text-[var(--muted)] truncate">
          <span>{novel.author || 'Khuyết danh'}</span>
          {novel.realmTag && (
            <>
              <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
              <span>{novel.realmTag}</span>
            </>
          )}
        </p>
      </div>
    </button>
  );
};

export const BookshelfSkeletonCard: React.FC = () => (
  <div className="flex flex-col w-full" aria-hidden="true">
    <div className="px-1 sm:px-1.5">
      <div className="u439-bone w-full aspect-[2/3] rounded-[6px_10px_10px_6px]" />
      <div className="h-[7px]" />
    </div>
    <div className="pt-2.5 px-1 space-y-1.5">
      <div className="u439-bone h-3.5 w-[85%] rounded" />
      <div className="u439-bone h-3 w-[60%] rounded" />
    </div>
  </div>
);
