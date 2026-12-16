import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookDown, FileText, Image as ImageIcon, Loader2, Sparkles, Trash2, Upload, X } from 'lucide-react';
import type { Novel } from '../types/xianxia';
import {
  exportAsEpub,
  exportAsMarkdown,
  exportAsTxt,
  type ExportFormat,
} from '../utils/exportNovel';

interface ExportModalProps {
  isOpen: boolean;
  novel: Novel | null;
  activeChapterId?: string;
  onClose: () => void;
}

type CoverPaletteId = 'xuan_jade' | 'ink_gold' | 'cinnabar';

function generateClassicalCoverDataUrl(
  title: string,
  author: string,
  translatorName: string,
  palette: CoverPaletteId
): string {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 900;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const theme =
    palette === 'ink_gold'
      ? {
          bg: '#131614',
          border: '#4D8B76',
          title: '#EAE6DF',
          muted: '#9D978E',
          seal: '#E07A5F',
        }
      : palette === 'cinnabar'
      ? {
          bg: '#FBF9F5',
          border: '#9A3412',
          title: '#1C1917',
          muted: '#666058',
          seal: '#9A3412',
        }
      : {
          bg: '#FBF9F5',
          border: '#2C5E4F',
          title: '#1C1917',
          muted: '#57524C',
          seal: '#9A3412',
        };

  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Double classical book frame
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 4;
  ctx.strokeRect(32, 32, canvas.width - 64, canvas.height - 64);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(46, 46, canvas.width - 92, canvas.height - 92);

  // Top label
  ctx.fillStyle = theme.border;
  ctx.font = '600 18px serif';
  ctx.textAlign = 'center';
  ctx.fillText('VÂN MẶC CÁC · TÀNG KINH', canvas.width / 2, 120);

  // Wrapped Title
  ctx.fillStyle = theme.title;
  ctx.font = '700 48px serif';
  const words = title.trim().split(/\s+/);
  const lines: string[] = [];
  let curLine = '';
  for (const w of words) {
    const test = curLine ? `${curLine} ${w}` : w;
    if (ctx.measureText(test).width > 430 && curLine) {
      lines.push(curLine);
      curLine = w;
    } else {
      curLine = test;
    }
  }
  if (curLine) lines.push(curLine);

  const startY = 340 - Math.min(3, lines.length - 1) * 32;
  lines.slice(0, 5).forEach((line, idx) => {
    ctx.fillText(line, canvas.width / 2, startY + idx * 66);
  });

  // Author & Translator
  ctx.fillStyle = theme.muted;
  ctx.font = '500 24px serif';
  ctx.fillText(`Tác giả: ${author || 'Khuyết danh'}`, canvas.width / 2, 620);
  if (translatorName.trim()) {
    ctx.font = '400 20px serif';
    ctx.fillText(`Biên dịch: ${translatorName.trim()}`, canvas.width / 2, 662);
  }

  // Cinnabar stamp seal
  ctx.strokeStyle = theme.seal;
  ctx.lineWidth = 3;
  ctx.strokeRect(canvas.width / 2 - 42, 735, 84, 52);
  ctx.fillStyle = theme.seal;
  ctx.font = '700 20px serif';
  ctx.fillText('VÂN MẶC', canvas.width / 2, 768);

  return canvas.toDataURL('image/png');
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  novel,
  activeChapterId,
  onClose,
}) => {
  const [format, setFormat] = useState<ExportFormat>('epub');
  const [scope, setScope] = useState<'all_translated' | 'range' | 'current'>('all_translated');
  const [fromIdx, setFromIdx] = useState(0);
  const [toIdx, setToIdx] = useState(0);
  const [includeRawFallback, setIncludeRawFallback] = useState(false);
  const [cleanBeforeExport, setCleanBeforeExport] = useState(true);
  const [includeBilingualRaw, setIncludeBilingualRaw] = useState(false);
  const [translatorName, setTranslatorName] = useState('Vân Mặc Các');
  const [preface, setPreface] = useState('');
  const [coverDataUrl, setCoverDataUrl] = useState('');
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (novel && isOpen) {
      setFromIdx(0);
      setToIdx(Math.max(0, novel.chapters.length - 1));
      setErrorMsg(null);
    }
  }, [novel, isOpen]);

  const targetChapters = useMemo(() => {
    if (!novel) return [];
    if (scope === 'current' && activeChapterId) {
      return novel.chapters.filter((c) => c.id === activeChapterId);
    }
    if (scope === 'range') {
      const start = Math.min(fromIdx, toIdx);
      const end = Math.max(fromIdx, toIdx);
      return novel.chapters.slice(start, end + 1);
    }
    return novel.chapters;
  }, [novel, scope, activeChapterId, fromIdx, toIdx]);

  const exportableCount = useMemo(() => {
    return targetChapters.filter(
      (c) => c.translatedText.trim().length > 0 || (includeRawFallback && c.rawText.trim().length > 0)
    ).length;
  }, [targetChapters, includeRawFallback]);

  if (!isOpen || !novel) return null;

  const handleCoverUpload = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Vui lòng chọn tệp ảnh hợp lệ (.png, .jpg, .webp).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCoverDataUrl(reader.result);
        setErrorMsg(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleExport = async () => {
    if (exportableCount === 0) {
      setErrorMsg('Không có chương nào có bản dịch trong phạm vi đã chọn.');
      return;
    }

    setExporting(true);
    setErrorMsg(null);
    try {
      const opts = {
        format,
        chapters: targetChapters,
        includeRawFallback,
        cleanLeftoverBeforeExport: cleanBeforeExport,
        includeBilingualRaw,
        translatorName: translatorName.trim() || undefined,
        preface: preface.trim() || undefined,
        coverDataUrl: coverDataUrl || undefined,
      };
      if (format === 'epub') {
        await exportAsEpub(novel, opts);
      } else if (format === 'markdown') {
        exportAsMarkdown(novel, opts);
      } else {
        exportAsTxt(novel, opts);
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi tạo file xuất.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-xl border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] overflow-hidden shadow-2xl">
        <div className="px-6 py-4 flex items-center justify-between border-b border-[#E5DFD3] dark:border-[#242826]">
          <div>
            <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              Xuất Bản Dịch &amp; Đóng Gói Sách
            </h2>
            <p className="text-xs text-[#6B655E] dark:text-[#9D978E] mt-0.5">
              {novel.title} · {novel.author}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#6B655E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Format Selection */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
              Định dạng xuất file
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'epub', title: 'EPUB (.epub)', desc: 'Kindle, Apple Books' },
                  { id: 'markdown', title: 'Markdown (.md)', desc: 'Mục lục & Obsidian' },
                  { id: 'txt', title: 'Văn bản (.txt)', desc: 'UTF-8 phổ thông' },
                ] as const
              ).map((item) => {
                const active = format === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFormat(item.id)}
                    className={`p-3 text-left rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'border-[#2C5E4F] dark:border-[#4D8B76] bg-[#2C5E4F]/5 dark:bg-[#4D8B76]/10'
                        : 'border-[#E5DFD3] dark:border-[#242826] hover:border-[#C5BDB0]'
                    }`}
                  >
                    <div className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-[#6B655E] dark:text-[#9D978E] mt-0.5">
                      {item.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scope Selection */}
          <div className="space-y-2.5">
            <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
              Phạm vi chương
            </label>
            <div className="inline-flex flex-wrap items-center p-1 rounded-lg bg-[#EFEAE0] dark:bg-[#1C201E]">
              <button
                type="button"
                onClick={() => setScope('all_translated')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scope === 'all_translated'
                    ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                    : 'text-[#6B655E] dark:text-[#9D978E]'
                }`}
              >
                Tất cả chương
              </button>
              <button
                type="button"
                onClick={() => setScope('range')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scope === 'range'
                    ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                    : 'text-[#6B655E] dark:text-[#9D978E]'
                }`}
              >
                Dải chương
              </button>
              {activeChapterId && (
                <button
                  type="button"
                  onClick={() => setScope('current')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    scope === 'current'
                      ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                      : 'text-[#6B655E] dark:text-[#9D978E]'
                  }`}
                >
                  Chỉ chương hiện tại
                </button>
              )}
            </div>

            {scope === 'range' && (
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] text-[#6B655E] dark:text-[#9D978E] mb-1">
                    Từ chương
                  </label>
                  <select
                    value={fromIdx}
                    onChange={(e) => setFromIdx(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E]"
                  >
                    {novel.chapters.map((c, idx) => (
                      <option key={c.id} value={idx}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B655E] dark:text-[#9D978E] mb-1">
                    Đến chương
                  </label>
                  <select
                    value={toIdx}
                    onChange={(e) => setToIdx(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E]"
                  >
                    {novel.chapters.map((c, idx) => (
                      <option key={c.id} value={idx}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Custom Metadata, Preface & EPUB Cover */}
          <div className="p-4 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F5F1E8]/60 dark:bg-[#101311] space-y-3.5">
            <div className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              Tùy biến thông tin sách &amp; Lời tựa
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#6B655E] dark:text-[#9D978E] mb-1">
                  Biên dịch / Chuyển ngữ
                </label>
                <input
                  type="text"
                  value={translatorName}
                  onChange={(e) => setTranslatorName(e.target.value)}
                  placeholder="VD: Vân Mặc Các"
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-[#6B655E] dark:text-[#9D978E] mb-1">
                  Lời giới thiệu / Lời tựa đầu sách (tùy chọn)
                </label>
                <textarea
                  rows={2}
                  value={preface}
                  onChange={(e) => setPreface(e.target.value)}
                  placeholder="Thêm lời nói đầu, ghi chú dịch giả hoặc giới thiệu bối cảnh tu luyện..."
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
              </div>
            </div>

            {format === 'epub' && (
              <div className="pt-2 border-t border-[#E5DFD3] dark:border-[#242826] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {coverDataUrl ? (
                    <img
                      src={coverDataUrl}
                      alt="Ảnh bìa EPUB"
                      className="w-12 h-18 object-cover rounded border border-[#D6CFC2] dark:border-[#2B302E] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-18 rounded border border-dashed border-[#D6CFC2] dark:border-[#2B302E] flex items-center justify-center text-[#8C867E] shrink-0">
                      <ImageIcon className="w-4 h-4" />
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                      Ảnh bìa EPUB (tùy chọn)
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => coverInputRef.current?.click()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] cursor-pointer"
                      >
                        <Upload className="w-3 h-3" />
                        <span>Tải ảnh bìa</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCoverDataUrl(
                            generateClassicalCoverDataUrl(
                              novel.title,
                              novel.author,
                              translatorName,
                              'xuan_jade'
                            )
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#2C5E4F]/35 text-[#2C5E4F] dark:text-[#6EE7B7] cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Bìa Tuyên Chỉ</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCoverDataUrl(
                            generateClassicalCoverDataUrl(
                              novel.title,
                              novel.author,
                              translatorName,
                              'ink_gold'
                            )
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] cursor-pointer"
                      >
                        <span>Bìa Mặc Thạch</span>
                      </button>
                      {coverDataUrl && (
                        <button
                          type="button"
                          onClick={() => setCoverDataUrl('')}
                          aria-label="Xóa ảnh bìa"
                          className="inline-flex items-center gap-1 px-2 py-1 text-[#9A3412] dark:text-[#E07A5F] hover:underline cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Xóa bìa</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      handleCoverUpload(f);
                      e.target.value = '';
                    }
                  }}
                />
              </div>
            )}
          </div>

          {/* Options */}
          <div className="space-y-2 pt-1 text-xs text-[#57524C] dark:text-[#A8A29B]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={cleanBeforeExport}
                onChange={(e) => setCleanBeforeExport(e.target.checked)}
                className="rounded accent-[#2C5E4F]"
              />
              <span>Chuẩn hóa dấu câu CJK &amp; bỏ ngoặc chú thích Hán tự khi xuất</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeBilingualRaw}
                onChange={(e) => setIncludeBilingualRaw(e.target.checked)}
                className="rounded accent-[#2C5E4F]"
              />
              <span>Kèm bản gốc tiếng Trung cuối mỗi chương (Song ngữ)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeRawFallback}
                onChange={(e) => setIncludeRawFallback(e.target.checked)}
                className="rounded accent-[#2C5E4F]"
              />
              <span>Giữ lại bản Raw đối với chương chưa được dịch</span>
            </label>
          </div>

          {errorMsg && (
            <div className="px-3 py-2 text-xs rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/5 text-[#9A3412] dark:text-[#FCA5A5]">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="px-6 py-4 flex items-center justify-between border-t border-[#E5DFD3] dark:border-[#242826] bg-[#F5F1E8]/60 dark:bg-[#101311]">
          <span className="text-xs text-[#6B655E] dark:text-[#9D978E] tabular-nums">
            Sẵn sàng xuất: <strong className="text-[#1C1917] dark:text-[#EAE6DF]">{exportableCount}</strong> chương
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={exporting || exportableCount === 0}
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-45 dark:bg-[#4D8B76] dark:text-[#0D0F0E] whitespace-nowrap cursor-pointer"
            >
              {exporting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Đang đóng gói...</span>
                </>
              ) : format === 'epub' ? (
                <>
                  <BookDown className="w-3.5 h-3.5" />
                  <span>Tải xuống EPUB</span>
                </>
              ) : (
                <>
                  <FileText className="w-3.5 h-3.5" />
                  <span>Tải xuống {format === 'markdown' ? '.MD' : '.TXT'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
