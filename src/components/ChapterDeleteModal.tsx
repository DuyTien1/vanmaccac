import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FileText, Languages, Trash2, X } from 'lucide-react';
import type { Chapter, ChapterDeleteMode } from '../types/xianxia';

interface ChapterDeleteModalProps {
  isOpen: boolean;
  novelTitle: string;
  chapters: Chapter[];
  initialMode?: ChapterDeleteMode;
  onCancel: () => void;
  onConfirm: (mode: ChapterDeleteMode) => void;
}

export function formatChapterRangeLabel(chapters: Chapter[]): string {
  if (chapters.length === 0) return '';
  if (chapters.length === 1) return `Ch.${chapters[0].number}`;
  const nums = chapters.map((c) => c.number).sort((a, b) => a - b);
  const min = nums[0];
  const max = nums[nums.length - 1];
  return min === max ? `Ch.${min}` : `Ch.${min} – Ch.${max}`;
}

export const ChapterDeleteModal: React.FC<ChapterDeleteModalProps> = ({
  isOpen,
  novelTitle,
  chapters,
  initialMode = 'chapter',
  onCancel,
  onConfirm,
}) => {
  const stats = useMemo(() => {
    let translatedCount = 0;
    let rawCount = 0;
    let bothCount = 0;
    let translatedOnlyCount = 0;
    let rawOnlyCount = 0;

    for (const ch of chapters) {
      const hasTrans = ch.translatedText.trim().length > 0;
      const hasRaw = ch.rawText.trim().length > 0;
      if (hasTrans) translatedCount++;
      if (hasRaw) rawCount++;
      if (hasTrans && hasRaw) bothCount++;
      else if (hasTrans) translatedOnlyCount++;
      else if (hasRaw) rawOnlyCount++;
    }

    return {
      total: chapters.length,
      translatedCount,
      rawCount,
      bothCount,
      translatedOnlyCount,
      rawOnlyCount,
      untranslatedCount: chapters.length - translatedCount,
      rangeLabel: formatChapterRangeLabel(chapters),
    };
  }, [chapters]);

  const [mode, setMode] = useState<ChapterDeleteMode>(initialMode);

  useEffect(() => {
    if (!isOpen) return;
    if (initialMode === 'translated' && stats.translatedCount === 0) {
      setMode('chapter');
    } else if (initialMode === 'raw' && stats.rawCount === 0) {
      setMode('chapter');
    } else {
      setMode(initialMode);
    }
  }, [isOpen, initialMode, stats.translatedCount, stats.rawCount]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onCancel]);

  if (!isOpen || chapters.length === 0) return null;

  const isSingle = stats.total === 1;
  const headerTitle = isSingle ? 'Tùy chọn xóa chương' : `Xóa ${stats.total} chương`;

  const confirmLabel =
    mode === 'translated'
      ? isSingle
        ? 'Xóa bản dịch'
        : `Xóa bản dịch (${stats.translatedCount})`
      : mode === 'raw'
      ? isSingle
        ? 'Xóa bản Raw'
        : `Xóa bản Raw (${stats.rawCount})`
      : isSingle
      ? 'Xóa luôn chương'
      : `Xóa luôn ${stats.total} chương`;

  const canClearTranslated = stats.translatedCount > 0;
  const canClearRaw = stats.rawCount > 0;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={headerTitle}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-[var(--line)] bg-[var(--card)] text-[var(--ink)] shadow-2xl overflow-hidden font-sans-ui"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-[var(--line)]">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-[var(--ink)] flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-[var(--bad)] shrink-0" />
              <span>
                {isSingle
                  ? `Xóa chương ${chapters[0].number}?`
                  : `Xóa ${stats.total} chương?`}
              </span>
            </h3>
            <p className="text-xs text-[var(--muted)] mt-0.5 truncate">
              {isSingle
                ? `"${chapters[0].title}" của "${novelTitle}"`
                : `${stats.rangeLabel} của "${novelTitle}"`}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Đóng"
            className="p-1 rounded-full text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Quick composition summary */}
          <div className="flex flex-wrap items-center gap-2 text-xs px-3 py-2 rounded-xl bg-[var(--card-2)] border border-[var(--line)]">
            <span className="font-medium text-[var(--ink)] tabular-nums">
              {stats.total} chương:
            </span>
            <span className="text-[var(--good)] font-medium tabular-nums">
              {stats.translatedCount} đã dịch
            </span>
            <span className="text-[var(--muted)]">·</span>
            <span className="text-[var(--muted)] tabular-nums">
              {stats.untranslatedCount} chưa dịch
            </span>
            <span className="text-[var(--muted)]">·</span>
            <span className="text-[var(--ink)]/80 tabular-nums">{stats.rawCount} có Raw</span>
          </div>

          {/* 3 selectable delete modes */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setMode('chapter')}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer flex items-start gap-3 ${
                mode === 'chapter'
                  ? 'border-[var(--bad)] bg-[var(--bad)]/8'
                  : 'border-[var(--line)] hover:bg-[var(--card-2)]'
              }`}
            >
              <span
                className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                  mode === 'chapter' ? 'border-[var(--bad)]' : 'border-[var(--line-2)]'
                }`}
              >
                {mode === 'chapter' && (
                  <span className="w-2 h-2 rounded-full bg-[var(--bad)]" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[var(--ink)] flex items-center gap-1.5">
                  <Trash2 className="w-3.5 h-3.5 text-[var(--bad)]" />
                  <span>Xóa luôn chương</span>
                </div>
                <p className="text-xs text-[var(--muted)] mt-0.5">
                  Gỡ hoàn toàn {isSingle ? 'chương này' : `${stats.total} chương`} (cả Raw, bản dịch và dấu trang).
                </p>
              </div>
            </button>

            <button
              type="button"
              disabled={!canClearTranslated}
              onClick={() => canClearTranslated && setMode('translated')}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors flex items-start gap-3 ${
                !canClearTranslated
                  ? 'border-[var(--line)] opacity-45 cursor-not-allowed'
                  : mode === 'translated'
                  ? 'border-[var(--warn)] bg-[var(--warn)]/10 cursor-pointer'
                  : 'border-[var(--line)] hover:bg-[var(--card-2)] cursor-pointer'
              }`}
            >
              <span
                className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                  mode === 'translated' ? 'border-[var(--warn)]' : 'border-[var(--line-2)]'
                }`}
              >
                {mode === 'translated' && (
                  <span className="w-2 h-2 rounded-full bg-[var(--warn)]" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[var(--ink)] flex items-center gap-1.5">
                  <Languages className="w-3.5 h-3.5 text-[var(--warn)]" />
                  <span>Chỉ xóa bản dịch</span>
                </div>
                <p className="text-xs text-[var(--muted)] mt-0.5">
                  {canClearTranslated
                    ? `Xóa bản dịch của ${stats.translatedCount} chương, giữ nguyên bản Raw để dịch lại.`
                    : 'Không có chương nào có bản dịch trong vùng chọn.'}
                </p>
                {mode === 'translated' && stats.translatedOnlyCount > 0 && (
                  <p className="text-[11px] text-[var(--warn)] mt-1 font-medium">
                    Lưu ý: {stats.translatedOnlyCount} chương không có Raw sẽ trở thành chương trống.
                  </p>
                )}
              </div>
            </button>

            <button
              type="button"
              disabled={!canClearRaw}
              onClick={() => canClearRaw && setMode('raw')}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors flex items-start gap-3 ${
                !canClearRaw
                  ? 'border-[var(--line)] opacity-45 cursor-not-allowed'
                  : mode === 'raw'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] cursor-pointer'
                  : 'border-[var(--line)] hover:bg-[var(--card-2)] cursor-pointer'
              }`}
            >
              <span
                className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                  mode === 'raw' ? 'border-[var(--accent)]' : 'border-[var(--line-2)]'
                }`}
              >
                {mode === 'raw' && (
                  <span className="w-2 h-2 rounded-full bg-[var(--accent)]" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[var(--ink)] flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                  <span>Chỉ xóa bản Raw</span>
                </div>
                <p className="text-xs text-[var(--muted)] mt-0.5">
                  {canClearRaw
                    ? `Xóa văn bản tiếng Trung gốc của ${stats.rawCount} chương, giữ nguyên bản dịch.`
                    : 'Không có chương nào có bản Raw trong vùng chọn.'}
                </p>
                {mode === 'raw' && stats.rawOnlyCount > 0 && (
                  <p className="text-[11px] text-[var(--warn)] mt-1 font-medium">
                    Lưu ý: {stats.rawOnlyCount} chương chưa dịch sẽ trở thành chương trống.
                  </p>
                )}
              </div>
            </button>
          </div>

          {mode === 'chapter' && stats.translatedCount > 0 && (
            <div className="flex items-start gap-2 text-xs px-3 py-2 rounded-xl border border-[var(--bad)]/30 bg-[var(--bad)]/8 text-[var(--bad)]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Trong vùng chọn có <strong>{stats.translatedCount} chương đã dịch</strong>. Nếu chỉ muốn dịch lại hoặc bỏ Raw, hãy chọn 1 trong 2 tùy chọn phía trên.
              </span>
            </div>
          )}

          <p className="text-[11px] text-[var(--muted)]">
            Chương xóa sẽ được chuyển vào <strong>Thùng rác 30 ngày</strong> (tự động khôi phục được trong Thống kê &amp; Quản lý) kèm <strong>20 giây Hoàn tác</strong> ngay lập tức.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--line)] bg-[var(--card-2)]/50">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-xl border border-[var(--line-2)] text-xs font-semibold text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={() => onConfirm(mode)}
            className="px-4 py-2 rounded-xl bg-[var(--bad)] hover:opacity-90 text-white text-xs font-semibold cursor-pointer"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
