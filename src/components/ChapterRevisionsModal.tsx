import React, { useEffect, useState } from 'react';
import { History, RotateCcw, X } from 'lucide-react';
import {
  formatRevisionReason,
  listChapterRevisions,
  type ChapterRevisionRecord,
} from '../utils/chapterRevisions';

interface ChapterRevisionsModalProps {
  isOpen: boolean;
  novelId: string;
  chapterId: string;
  chapterTitle: string;
  onClose: () => void;
  onRestore: (record: ChapterRevisionRecord) => void;
}

export const ChapterRevisionsModal: React.FC<ChapterRevisionsModalProps> = ({
  isOpen,
  novelId,
  chapterId,
  chapterTitle,
  onClose,
  onRestore,
}) => {
  const [records, setRecords] = useState<ChapterRevisionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !novelId || !chapterId) return;
    let active = true;
    setLoading(true);
    void listChapterRevisions(novelId, chapterId).then((items) => {
      if (!active) return;
      setRecords(items);
      setSelectedId(items[0]?.id ?? null);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [isOpen, novelId, chapterId]);

  if (!isOpen) return null;

  const selected = records.find((r) => r.id === selectedId) || records[0] || null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Lịch sử bản lưu chương"
    >
      <div
        className="w-full max-w-3xl max-h-[85vh] rounded-2xl border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[var(--line)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <History className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
              <span className="truncate">Lịch sử bản lưu (tối đa 5 phiên bản)</span>
            </div>
            <p className="text-xs text-[var(--muted)] truncate mt-0.5">{chapterTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg hover:bg-[var(--card-2)] cursor-pointer text-[var(--muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {loading ? (
            <div className="py-12 text-center text-xs text-[var(--muted)]">
              Đang tải lịch sử bản lưu…
            </div>
          ) : records.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm font-medium text-[var(--ink)]">Chưa có bản chụp nào cho chương này</p>
              <p className="text-xs text-[var(--muted)]">
                Hệ thống tự động lưu bản chụp trước mỗi lần AI dịch lại, sửa đoạn hoặc thay thế hàng loạt.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-5 space-y-2">
                {records.map((rec) => {
                  const isActive = selected?.id === rec.id;
                  const charCount = rec.translatedText.trim().length;
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => setSelectedId(rec.id)}
                      className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer space-y-1 ${
                        isActive
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                          : 'border-[var(--line)] hover:bg-[var(--card-2)]'
                      }`}
                    >
                      <div className="text-xs font-semibold text-[var(--ink)]">
                        {formatRevisionReason(rec.reason)}
                      </div>
                      <div className="text-[11px] text-[var(--muted)] tabular-nums">
                        {new Date(rec.createdAt).toLocaleString('vi-VN')} ·{' '}
                        {charCount.toLocaleString('vi-VN')} ký tự
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="md:col-span-7 flex flex-col gap-3 min-w-0">
                {selected && (
                  <>
                    <div className="rounded-xl border border-[var(--line)] bg-[var(--page)] p-3.5 max-h-[42vh] overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-[var(--ink-2)]">
                      {selected.translatedText.slice(0, 3500)}
                      {selected.translatedText.length > 3500 ? '\n\n… (xem trước 3.500 ký tự đầu)' : ''}
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={onClose}
                        className="h-9 px-4 rounded-full border border-[var(--line-2)] text-xs font-medium hover:bg-[var(--card-2)] cursor-pointer"
                      >
                        Đóng
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onRestore(selected);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:bg-[var(--accent-hi)] cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Khôi phục bản này</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
