import React, { useEffect, useMemo, useState } from 'react';
import { Check, Edit3, GitCompare, X } from 'lucide-react';
import { computeWordDiff } from '../utils/textDiff';

interface DiffReviewModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  oldText: string;
  newText: string;
  confirmLabel?: string;
  onAccept: (finalText: string) => void;
  onReject: () => void;
}

export const DiffReviewModal: React.FC<DiffReviewModalProps> = ({
  isOpen,
  title,
  subtitle,
  oldText,
  newText,
  confirmLabel = 'Áp dụng bản mới',
  onAccept,
  onReject,
}) => {
  const [viewMode, setViewMode] = useState<'unified' | 'split' | 'edit'>('unified');
  const [editedText, setEditedText] = useState(newText);

  useEffect(() => {
    if (isOpen) {
      setEditedText(newText);
      setViewMode('unified');
    }
  }, [isOpen, newText]);

  const diff = useMemo(() => computeWordDiff(oldText, editedText), [oldText, editedText]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E3DDD1] dark:border-[#232725] flex items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
              <GitCompare className="w-3.5 h-3.5" />
              <span>Đối Chiếu Thay Đổi Trước Khi Ghi Đè</span>
            </div>
            <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-[#666058] dark:text-[#9D978E]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onReject}
            aria-label="Đóng và giữ bản cũ"
            className="p-2 rounded-lg text-[#666058] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode & Diff Summary Strip */}
        <div className="px-6 py-3 border-b border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#101311] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E]">
            {(
              [
                { id: 'unified', label: 'Diff gộp nổi bật' },
                { id: 'split', label: 'Song song Trước / Sau' },
                { id: 'edit', label: 'Sửa bản mới trước khi lưu' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id)}
                className={`px-3 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === tab.id
                    ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                    : 'text-[#666058] dark:text-[#9D978E]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
            <span className="font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
              +{diff.addedWords} từ thêm
            </span>
            <span aria-hidden="true" className="text-[#8C867E]">
              ·
            </span>
            <span className="font-medium text-[#9A3412] dark:text-[#E07A5F]">
              -{diff.removedWords} từ bỏ
            </span>
            <span aria-hidden="true" className="text-[#8C867E]">
              ·
            </span>
            <span className="text-[#666058] dark:text-[#9D978E]">
              {diff.unchangedWords} từ giữ nguyên
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {viewMode === 'unified' && (
            <div className="p-4 rounded-lg border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[15px] leading-[1.8] whitespace-pre-wrap break-words text-[#1C1917] dark:text-[#EAE6DF]">
              {diff.tokens.map((tok, idx) => {
                if (tok.type === 'added') {
                  return (
                    <ins
                      key={idx}
                      className="no-underline bg-[#2C5E4F]/15 dark:bg-[#5B9A84]/25 text-[#1E463A] dark:text-[#A7F3D0] rounded px-0.5"
                    >
                      {tok.value}
                    </ins>
                  );
                }
                if (tok.type === 'removed') {
                  return (
                    <del
                      key={idx}
                      className="bg-[#9A3412]/12 dark:bg-[#E07A5F]/20 text-[#9A3412] dark:text-[#FCA5A5] line-through rounded px-0.5"
                    >
                      {tok.value}
                    </del>
                  );
                }
                return <React.Fragment key={idx}>{tok.value}</React.Fragment>;
              })}
            </div>
          )}

          {viewMode === 'split' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[#9A3412] dark:text-[#E07A5F]">
                  Bản cũ đang lưu
                </div>
                <div className="p-4 rounded-lg border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/50 dark:bg-[#0D0F0E] text-sm leading-relaxed whitespace-pre-wrap break-words text-[#57524C] dark:text-[#A8A29B] max-h-[52vh] overflow-y-auto">
                  {oldText}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
                  Bản mới đề xuất
                </div>
                <div className="p-4 rounded-lg border border-[#2C5E4F]/30 dark:border-[#5B9A84]/35 bg-[#FBF9F5] dark:bg-[#0D0F0E] text-sm leading-relaxed whitespace-pre-wrap break-words text-[#1C1917] dark:text-[#EAE6DF] max-h-[52vh] overflow-y-auto">
                  {editedText}
                </div>
              </div>
            </div>
          )}

          {viewMode === 'edit' && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs text-[#666058] dark:text-[#9D978E]">
                <Edit3 className="w-3.5 h-3.5" />
                <span>Chỉnh sửa nhanh nội dung mới trước khi áp dụng đè lên bản cũ:</span>
              </div>
              <textarea
                value={editedText}
                onChange={(e) => setEditedText(e.target.value)}
                rows={14}
                className="w-full p-4 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-sm leading-relaxed text-[#1C1917] dark:text-[#EAE6DF] focus:outline-none focus:border-[#2C5E4F]"
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/60 dark:bg-[#101311] flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[#666058] dark:text-[#9D978E]">
            Chú thích: <span className="text-[#1E463A] dark:text-[#A7F3D0] font-medium">nền ngọc</span> là phần thêm ·{' '}
            <span className="text-[#9A3412] dark:text-[#FCA5A5] line-through">gạch ngang</span> là phần bỏ
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onReject}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] whitespace-nowrap cursor-pointer"
            >
              Giữ bản cũ
            </button>
            <button
              type="button"
              disabled={!editedText.trim()}
              onClick={() => onAccept(editedText.trim())}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] disabled:opacity-45 whitespace-nowrap cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{confirmLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
