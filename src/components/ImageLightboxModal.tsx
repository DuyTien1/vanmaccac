import React, { useEffect } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { NovelMediaItem } from '../types/xianxia';
import { formatOrientationLabel } from '../utils/imageProcessor';

interface ImageLightboxModalProps {
  isOpen: boolean;
  title: string;
  items: NovelMediaItem[];
  initialIndex: number;
  onClose: () => void;
  onSelectIndex: (index: number) => void;
  onReadNovel?: () => void;
}

export const ImageLightboxModal: React.FC<ImageLightboxModalProps> = ({
  isOpen,
  title,
  items,
  initialIndex,
  onClose,
  onSelectIndex,
  onReadNovel,
}) => {
  const safeIndex =
    items.length === 0 ? 0 : Math.min(Math.max(0, initialIndex), items.length - 1);
  const current = items[safeIndex];

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        onSelectIndex((safeIndex - 1 + items.length) % items.length);
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        onSelectIndex((safeIndex + 1) % items.length);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, items.length, safeIndex, onClose, onSelectIndex]);

  if (!isOpen || !current) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0D0F0E]/92 backdrop-blur-sm text-[#EAE6DF]"
      onClick={onClose}
    >
      {/* Top Bar */}
      <div
        className="px-4 sm:px-6 py-3.5 border-b border-[#232725] flex items-center justify-between gap-4 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex items-center gap-3">
          <h3 className="font-display text-lg sm:text-xl font-semibold truncate">{title}</h3>
          <span className="text-xs text-[#9D978E] tabular-nums whitespace-nowrap">
            {formatOrientationLabel(current.width, current.height)}
          </span>
          {items.length > 1 && (
            <span className="text-xs text-[#9D978E] tabular-nums whitespace-nowrap">
              · Ảnh {safeIndex + 1}/{items.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onReadNovel && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onReadNovel();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#5B9A84] text-[#0D0F0E] hover:bg-[#6DAE97] cursor-pointer whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Đọc truyện</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng xem ảnh"
            className="p-2 rounded-md border border-[#2B302E] text-[#9D978E] hover:text-[#EAE6DF] hover:bg-[#1C201E] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Adaptive Image Stage */}
      <div
        className="flex-1 min-h-0 relative flex items-center justify-center p-4 sm:p-8"
        onClick={onClose}
      >
        {items.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectIndex((safeIndex - 1 + items.length) % items.length);
            }}
            aria-label="Ảnh trước"
            className="absolute left-3 sm:left-6 z-10 p-2.5 rounded-md border border-[#2B302E] bg-[#141715]/85 text-[#EAE6DF] hover:bg-[#1E2320] cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <img
          src={current.url}
          alt={current.caption || title}
          referrerPolicy="no-referrer"
          onClick={(e) => e.stopPropagation()}
          className="max-h-[78vh] max-w-[90vw] w-auto h-auto object-contain rounded-md border border-[#232725] shadow-2xl bg-[#141715]"
        />

        {items.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectIndex((safeIndex + 1) % items.length);
            }}
            aria-label="Ảnh tiếp theo"
            className="absolute right-3 sm:right-6 z-10 p-2.5 rounded-md border border-[#2B302E] bg-[#141715]/85 text-[#EAE6DF] hover:bg-[#1E2320] cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Caption & Thumbnail Strip */}
      {(current.caption || items.length > 1) && (
        <div
          className="px-4 sm:px-6 py-3 border-t border-[#232725] bg-[#101311] space-y-2.5 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          {current.caption && (
            <p className="text-xs text-center text-[#D5CFC6] max-w-2xl mx-auto">
              {current.caption}
            </p>
          )}
          {items.length > 1 && (
            <div className="flex items-center justify-center gap-2 overflow-x-auto pb-1">
              {items.map((item, idx) => (
                <button
                  key={item.id || idx}
                  type="button"
                  onClick={() => onSelectIndex(idx)}
                  className={`h-12 w-16 rounded border overflow-hidden shrink-0 cursor-pointer transition-opacity ${
                    idx === safeIndex
                      ? 'border-[#5B9A84] ring-1 ring-[#5B9A84] opacity-100'
                      : 'border-[#2B302E] opacity-55 hover:opacity-90'
                  }`}
                >
                  <img
                    src={item.url}
                    alt={item.caption || `Ảnh ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
