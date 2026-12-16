import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDriveDownload,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import type { AIConfig, GlossaryEntry, Novel } from '../types/xianxia';
import {
  applyWorkspaceBackupToStorage,
  createWorkspaceBackupPayload,
  type ParsedBackupPreview,
  parseWorkspaceBackupJson,
} from '../utils/workspaceBackup';

interface WorkspaceBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  novels: Novel[];
  glossary: GlossaryEntry[];
  aiConfig: AIConfig;
  isDark: boolean;
  onRestoreWorkspace: (nextState: {
    novels: Novel[];
    glossary: GlossaryEntry[];
    aiConfig: AIConfig;
    isDark: boolean;
  }) => void;
}

export const WorkspaceBackupModal: React.FC<WorkspaceBackupModalProps> = ({
  isOpen,
  onClose,
  novels,
  glossary,
  aiConfig,
  isDark,
  onRestoreWorkspace,
}) => {
  const [includeApiKeys, setIncludeApiKeys] = useState(false);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'overwrite'>('merge');
  const [preview, setPreview] = useState<ParsedBackupPreview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const totalChapters = novels.reduce((acc, n) => acc + n.chapters.length, 0);
  const totalTranslated = novels.reduce(
    (acc, n) => acc + n.chapters.filter((c) => c.translatedText.trim().length > 0).length,
    0
  );

  const handleExportBackup = () => {
    setErrorMsg(null);
    const payload = createWorkspaceBackupPayload({
      novels,
      glossary,
      aiConfig,
      isDark,
      includeApiKeys,
    });
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const dateSlug = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `van-mac-cac-backup-${dateSlug}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    setNotice(
      `Đã xuất tệp sao lưu toàn bộ không gian làm việc (${novels.length} truyện, ${totalChapters} chương, ${glossary.length} thuật ngữ${
        includeApiKeys ? ', kèm API Keys' : ', không kèm API Keys'
      }).`
    );
  };

  const handleLoadBackupFile = async (file: File) => {
    setErrorMsg(null);
    setNotice(null);
    try {
      const text = await file.text();
      const parsed = parseWorkspaceBackupJson(text);
      setPreview(parsed);
    } catch (err) {
      setPreview(null);
      setErrorMsg(err instanceof Error ? err.message : 'Không thể đọc tệp sao lưu JSON.');
    }
  };

  const handleConfirmRestore = () => {
    if (!preview) return;
    try {
      const next = applyWorkspaceBackupToStorage(preview.payload, restoreMode, {
        novels,
        glossary,
        aiConfig,
        isDark,
      });
      onRestoreWorkspace(next);
      setNotice(
        restoreMode === 'merge'
          ? `Đã gộp thành công dữ liệu từ bản sao lưu (hiện có ${next.novels.length} truyện, ${next.glossary.length} mục từ điển).`
          : `Đã khôi phục toàn bộ không gian làm việc từ bản sao lưu lúc ${preview.exportedAtLabel}.`
      );
      setPreview(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi khôi phục dữ liệu.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E3DDD1] dark:border-[#232725] flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs text-[#2C5E4F] dark:text-[#6EE7B7] font-medium">
              <HardDriveDownload className="w-3.5 h-3.5" />
              <span>Bảo Toàn Thư Viện Cục Bộ</span>
            </div>
            <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              Sao Lưu &amp; Khôi Phục Không Gian Làm Việc
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-2 rounded-lg text-[#666058] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Export Section */}
          <section className="p-4 rounded-lg border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#101311] space-y-3.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  1. Xuất bản sao lưu (.json)
                </h3>
                <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                  Đóng gói toàn bộ Tàng Kinh Các, chương truyện, Từ điển, Hồ sơ văn phong từng truyện, Tiến trình đọc và Dấu trang/Ghi chú cá nhân.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-xs">
              <div className="px-3 py-2 rounded border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715]">
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Tác phẩm</div>
                <div className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums">
                  {novels.length} bộ
                </div>
              </div>
              <div className="px-3 py-2 rounded border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715]">
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Chương truyện</div>
                <div className="font-display text-xl font-semibold text-[#2C5E4F] dark:text-[#6EE7B7] tabular-nums">
                  {totalTranslated}/{totalChapters} đã dịch
                </div>
              </div>
              <div className="px-3 py-2 rounded border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715]">
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Từ điển</div>
                <div className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums">
                  {glossary.length} mục
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-start gap-2 text-xs text-[#57524C] dark:text-[#A8A29B] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeApiKeys}
                  onChange={(e) => setIncludeApiKeys(e.target.checked)}
                  className="mt-0.5 rounded accent-[#2C5E4F]"
                />
                <span>
                  Kèm cả API Keys (Gemini &amp; XingchiAPI){' '}
                  <span className="text-[#78716C] dark:text-[#8C867E]">
                    — giữ tắt nếu chia sẻ tệp cho người khác
                  </span>
                </span>
              </label>

              <button
                type="button"
                onClick={handleExportBackup}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Tải xuống bản sao lưu (.json)</span>
              </button>
            </div>
          </section>

          {/* Import / Restore Section */}
          <section className="p-4 rounded-lg border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#101311] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  2. Khôi phục từ tệp sao lưu (.json)
                </h3>
                <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                  Nạp lại dữ liệu khi đổi trình duyệt, chuyển máy tính hoặc khôi phục sau khi xóa cache.
                </p>
              </div>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Chọn tệp .json</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleLoadBackupFile(file);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            {preview && (
              <div className="p-4 rounded-md border border-[#2C5E4F]/35 bg-[#FBF9F5] dark:bg-[#141715] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#2C5E4F] dark:text-[#6EE7B7]">
                    Đã kiểm tra tệp sao lưu hợp lệ
                  </span>
                  <span className="text-[#666058] dark:text-[#9D978E] tabular-nums">
                    Xuất lúc: {preview.exportedAtLabel}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-[#1C1917] dark:text-[#EAE6DF] tabular-nums">
                  <span>{preview.novelCount} tác phẩm</span>
                  <span aria-hidden="true">·</span>
                  <span>{preview.chapterCount} chương</span>
                  <span aria-hidden="true">·</span>
                  <span>{preview.glossaryCount} từ điển</span>
                  <span aria-hidden="true">·</span>
                  <span>{preview.profileCount} hồ sơ văn phong</span>
                  {preview.hasApiKeys && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-[#9A3412] dark:text-[#E07A5F]">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Có kèm API Keys</span>
                      </span>
                    </>
                  )}
                </div>

                <div className="space-y-2 pt-2 border-t border-[#E3DDD1] dark:border-[#232725] text-xs">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="restore-mode"
                      checked={restoreMode === 'merge'}
                      onChange={() => setRestoreMode('merge')}
                      className="mt-0.5 accent-[#2C5E4F]"
                    />
                    <span>
                      <strong className="text-[#1C1917] dark:text-[#EAE6DF]">
                        Gộp thêm vào dữ liệu hiện có (An toàn)
                      </strong>
                      <span className="block text-[11px] text-[#666058] dark:text-[#9D978E]">
                        Giữ nguyên truyện/từ điển đang mở, bổ sung các truyện, chương và thuật ngữ từ bản sao lưu.
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="restore-mode"
                      checked={restoreMode === 'overwrite'}
                      onChange={() => setRestoreMode('overwrite')}
                      className="mt-0.5 accent-[#9A3412]"
                    />
                    <span>
                      <strong className="text-[#9A3412] dark:text-[#E07A5F]">
                        Ghi đè toàn bộ dữ liệu hiện tại
                      </strong>
                      <span className="block text-[11px] text-[#666058] dark:text-[#9D978E]">
                        Thay thế hoàn toàn thư viện, từ điển, tiến trình đọc và cài đặt đọc bằng bản sao lưu.
                      </span>
                    </span>
                  </label>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    className="px-3 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#666058] dark:text-[#9D978E] cursor-pointer"
                  >
                    Hủy tệp này
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmRestore}
                    className={`px-4 py-1.5 text-xs font-medium rounded-md text-[#FBF9F5] cursor-pointer ${
                      restoreMode === 'overwrite'
                        ? 'bg-[#9A3412] hover:bg-[#7C2D12] dark:bg-[#E07A5F] dark:text-[#0D0F0E]'
                        : 'bg-[#2C5E4F] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E]'
                    }`}
                  >
                    {restoreMode === 'overwrite'
                      ? 'Xác nhận ghi đè toàn bộ'
                      : 'Xác nhận gộp dữ liệu'}
                  </button>
                </div>
              </div>
            )}
          </section>

          {notice && (
            <div className="flex items-start gap-2 px-4 py-3 text-xs rounded-md border border-[#2C5E4F]/35 bg-[#2C5E4F]/8 text-[#2C5E4F] dark:text-[#6EE7B7]">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 px-4 py-3 text-xs rounded-md border border-[#9A3412]/35 bg-[#9A3412]/8 text-[#9A3412] dark:text-[#FCA5A5]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
