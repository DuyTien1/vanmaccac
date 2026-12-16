import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ImagePlus,
  Link2,
  Loader2,
  Maximize2,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Novel, NovelMediaItem } from '../types/xianxia';
import {
  formatOrientationLabel,
  getClampedAspectRatio,
  measureImageDimensions,
  processImageFileForNovel,
} from '../utils/imageProcessor';
import { ImageLightboxModal } from './ImageLightboxModal';

interface NovelMediaModalProps {
  isOpen: boolean;
  novel: Novel | null;
  onClose: () => void;
  onSaveMedia: (
    novelId: string,
    payload: {
      coverImage?: string;
      coverWidth?: number;
      coverHeight?: number;
      media: NovelMediaItem[];
    }
  ) => void;
}

function buildInitialItems(novel: Novel | null): NovelMediaItem[] {
  if (!novel) return [];
  const existing = Array.isArray(novel.media) ? [...novel.media] : [];
  if (novel.coverImage && !existing.some((m) => m.url === novel.coverImage)) {
    existing.unshift({
      id: `cover-${novel.id}`,
      url: novel.coverImage,
      ...(typeof novel.coverWidth === 'number' ? { width: novel.coverWidth } : {}),
      ...(typeof novel.coverHeight === 'number' ? { height: novel.coverHeight } : {}),
      isCover: true,
      createdAt: novel.updatedAt || Date.now(),
    });
  }
  const hasCoverFlag = existing.some((m) => m.isCover);
  if (!hasCoverFlag && existing.length > 0) {
    existing[0] = { ...existing[0], isCover: true };
  }
  return existing;
}

export const NovelMediaModal: React.FC<NovelMediaModalProps> = ({
  isOpen,
  novel,
  onClose,
  onSaveMedia,
}) => {
  const [items, setItems] = useState<NovelMediaItem[]>([]);
  const [urlInput, setUrlInput] = useState('');
  const [urlCaption, setUrlCaption] = useState('');
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen || !novel) return;
    setItems(buildInitialItems(novel));
    setUrlInput('');
    setUrlCaption('');
    setErrorMsg(null);
    setLightboxIndex(null);
  }, [isOpen, novel?.id]);

  const appendProcessedFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setErrorMsg('Vui lòng chọn tệp ảnh hợp lệ (.jpg, .png, .webp, .gif).');
      return;
    }

    setProcessing(true);
    setErrorMsg(null);

    try {
      const newEntries: NovelMediaItem[] = [];
      for (const file of files) {
        const processed = await processImageFileForNovel(file);
        newEntries.push({
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          url: processed.dataUrl,
          width: processed.width,
          height: processed.height,
          caption: '',
          createdAt: Date.now(),
        });
      }

      setItems((prev) => {
        const merged = [...prev, ...newEntries];
        if (!merged.some((m) => m.isCover) && merged.length > 0) {
          merged[0] = { ...merged[0], isCover: true };
        }
        return merged;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không xử lý được ảnh đã chọn.');
    } finally {
      setProcessing(false);
    }
  };

  // Clipboard paste (Ctrl+V) support while modal is open
  useEffect(() => {
    if (!isOpen) return;
    const handlePaste = (e: ClipboardEvent) => {
      const clipItems = e.clipboardData?.items;
      if (!clipItems) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < clipItems.length; i++) {
        const item = clipItems[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void appendProcessedFiles(imageFiles);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [isOpen]);

  if (!isOpen || !novel) return null;

  const handleAddUrl = async () => {
    const cleanUrl = urlInput.trim();
    if (!cleanUrl) return;
    if (!/^https?:\/\/|^data:image\//i.test(cleanUrl)) {
      setErrorMsg('URL ảnh phải bắt đầu bằng https:// hoặc http://.');
      return;
    }

    setProcessing(true);
    setErrorMsg(null);
    const dims = await measureImageDimensions(cleanUrl);
    const newItem: NovelMediaItem = {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      url: cleanUrl,
      ...(dims ? { width: dims.width, height: dims.height } : {}),
      caption: urlCaption.trim(),
      createdAt: Date.now(),
    };

    setItems((prev) => {
      const next = [...prev, newItem];
      if (!next.some((m) => m.isCover)) {
        next[0] = { ...next[0], isCover: true };
      }
      return next;
    });
    setUrlInput('');
    setUrlCaption('');
    setProcessing(false);
  };

  const handleSetCover = (targetId: string) => {
    setItems((prev) =>
      prev.map((m) => ({
        ...m,
        isCover: m.id === targetId,
      }))
    );
  };

  const handleDeleteItem = (targetId: string) => {
    setItems((prev) => {
      const remaining = prev.filter((m) => m.id !== targetId);
      if (remaining.length > 0 && !remaining.some((m) => m.isCover)) {
        remaining[0] = { ...remaining[0], isCover: true };
      }
      return remaining;
    });
  };

  const handleSave = () => {
    const coverItem = items.find((m) => m.isCover) || items[0];
    onSaveMedia(novel.id, {
      coverImage: coverItem?.url,
      coverWidth: coverItem?.width,
      coverHeight: coverItem?.height,
      media: items,
    });
    onClose();
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
        <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="px-6 py-4 border-b border-[#E3DDD1] dark:border-[#232725] flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <ImagePlus className="w-5 h-5 text-[#2C5E4F] dark:text-[#5B9A84] shrink-0" />
              <div className="min-w-0">
                <h2 className="font-display text-2xl font-semibold leading-tight truncate">
                  Ảnh Bìa &amp; Album — {novel.title}
                </h2>
                <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                  Hỗ trợ cả ảnh tỷ lệ dọc, ngang và vuông. Ảnh lưu cục bộ trước và tự tải lên Supabase Storage khi đồng bộ truyện.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng quản lý ảnh"
              className="p-1.5 rounded-md text-[#666058] hover:text-[#1C1917] dark:text-[#9D978E] dark:hover:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Upload + Paste Zone */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files?.length) {
                    void appendProcessedFiles(e.dataTransfer.files);
                  }
                }}
                className={`lg:col-span-7 p-4 rounded-md border border-dashed transition-colors flex flex-wrap items-center justify-between gap-3 ${
                  isDragging
                    ? 'border-[#2C5E4F] bg-[#2C5E4F]/5 dark:border-[#5B9A84]'
                    : 'border-[#D6CFC2] dark:border-[#2B302E] bg-[#F5F1E8]/60 dark:bg-[#0D0F0E]/60'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                    Tải ảnh từ máy hoặc dán ảnh (Ctrl + V)
                  </div>
                  <p className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                    Tự nén WebP tối ưu dung lượng, giữ nguyên tỷ lệ khung hình gốc (ngang/dọc).
                  </p>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void appendProcessedFiles(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={processing}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-50 dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer whitespace-nowrap shrink-0"
                >
                  {processing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>Chọn ảnh từ máy</span>
                </button>
              </div>

              {/* URL Input */}
              <div className="lg:col-span-5 p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/40 dark:bg-[#0D0F0E]/40 space-y-2">
                <div className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF] flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                  <span>Hoặc thêm từ URL ảnh</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://..."
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] focus:outline-none focus:border-[#2C5E4F]"
                  />
                  <button
                    type="button"
                    disabled={processing || !urlInput.trim()}
                    onClick={() => void handleAddUrl()}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                  >
                    Thêm URL
                  </button>
                </div>
              </div>
            </div>

            {errorMsg && (
              <div className="px-4 py-2.5 text-xs rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 text-[#9A3412] dark:text-[#FCA5A5]">
                {errorMsg}
              </div>
            )}

            {/* Adaptive Masonry Preview Grid */}
            {items.length === 0 ? (
              <div className="p-10 rounded-md border border-dashed border-[#D6CFC2] dark:border-[#2B302E] text-center text-xs text-[#666058] dark:text-[#9D978E]">
                Truyện này chưa có ảnh bìa hoặc ảnh minh họa nào. Hãy tải ảnh lên từ máy hoặc dán ảnh (Ctrl+V).
              </div>
            ) : (
              <div className="columns-1 sm:columns-2 lg:columns-3 gap-4 space-y-4">
                {items.map((item, idx) => {
                  const clampedRatio = getClampedAspectRatio(item.width, item.height, 0.8);
                  return (
                    <div
                      key={item.id}
                      className={`break-inside-avoid rounded-md border overflow-hidden bg-[#F5F1E8]/50 dark:bg-[#0D0F0E]/60 ${
                        item.isCover
                          ? 'border-[#2C5E4F] dark:border-[#5B9A84] ring-1 ring-[#2C5E4F]/30 dark:ring-[#5B9A84]/30'
                          : 'border-[#E3DDD1] dark:border-[#232725]'
                      }`}
                    >
                      <div
                        className="relative w-full bg-[#EFEAE0] dark:bg-[#181C1A] overflow-hidden cursor-zoom-in group"
                        style={{ aspectRatio: String(clampedRatio) }}
                        onClick={() => setLightboxIndex(idx)}
                      >
                        <img
                          src={item.url}
                          alt={item.caption || novel.title}
                          referrerPolicy="no-referrer"
                          onLoad={(e) => {
                            const img = e.currentTarget;
                            if (
                              (!item.width || !item.height) &&
                              img.naturalWidth > 0 &&
                              img.naturalHeight > 0
                            ) {
                              setItems((prev) =>
                                prev.map((m) =>
                                  m.id === item.id
                                    ? { ...m, width: img.naturalWidth, height: img.naturalHeight }
                                    : m
                                )
                              );
                            }
                          }}
                          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                        />

                        <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1 pointer-events-none">
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded-sm bg-[#141715]/80 text-[#EAE6DF] tabular-nums">
                            {formatOrientationLabel(item.width, item.height)}
                          </span>
                          {item.isCover && (
                            <span className="px-2 py-0.5 text-[11px] font-medium rounded-sm bg-[#2C5E4F] text-[#FBF9F5]">
                              Ảnh bìa chính
                            </span>
                          )}
                        </div>

                        <span className="absolute bottom-2 right-2 p-1.5 rounded-sm bg-[#141715]/75 text-[#EAE6DF] opacity-0 group-hover:opacity-100 transition-opacity">
                          <Maximize2 className="w-3.5 h-3.5" />
                        </span>
                      </div>

                      <div className="p-3 space-y-2.5">
                        <input
                          type="text"
                          value={item.caption || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setItems((prev) =>
                              prev.map((m) => (m.id === item.id ? { ...m, caption: val } : m))
                            );
                          }}
                          placeholder="Chú thích ảnh (ví dụ: Minh họa nhân vật, Bìa quyển 1...)"
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] focus:outline-none focus:border-[#2C5E4F]"
                        />

                        <div className="flex items-center justify-between gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => handleSetCover(item.id)}
                            disabled={item.isCover}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border cursor-pointer whitespace-nowrap ${
                              item.isCover
                                ? 'border-[#2C5E4F]/40 bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#6EE7B7] font-medium cursor-default'
                                : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:border-[#2C5E4F] hover:text-[#2C5E4F]'
                            }`}
                          >
                            <Star className="w-3 h-3" />
                            <span>{item.isCover ? 'Đang làm bìa' : 'Đặt làm bìa'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteItem(item.id)}
                            aria-label="Xóa ảnh"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#78716C] hover:text-[#9A3412] hover:border-[#9A3412]/50 cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Xóa</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-6 py-4 border-t border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/60 dark:bg-[#101311] flex flex-wrap items-center justify-between gap-3 shrink-0">
            <span className="text-xs text-[#666058] dark:text-[#9D978E] tabular-nums">
              Tổng cộng {items.length} ảnh trong bộ sưu tập truyện
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer whitespace-nowrap"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Lưu thay đổi</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <ImageLightboxModal
        isOpen={lightboxIndex !== null}
        title={novel.title}
        items={items}
        initialIndex={lightboxIndex ?? 0}
        onClose={() => setLightboxIndex(null)}
        onSelectIndex={setLightboxIndex}
      />
    </>
  );
};
