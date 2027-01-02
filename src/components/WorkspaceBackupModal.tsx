import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  computeBackupDiff,
  computeLibraryMetrics,
  formatSyncTime,
} from '../utils/novelMetrics';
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

  const [cloudStats, setCloudStats] = useState<{
    novelCount: number;
    totalChapters: number;
    totalTranslated: number;
    updatedAt: number;
  } | null>(null);
  const [diffAcknowledged, setDiffAcknowledged] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch('/api/stats/summary')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d?.ok) return;
        setCloudStats({
          novelCount: Number(d.novelCount || 0),
          totalChapters: Number(d.totalChapters || 0),
          totalTranslated: Number(d.totalTranslated || 0),
          updatedAt: Number(d.updatedAt || Date.now()),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen]);

  const localMetrics = useMemo(() => computeLibraryMetrics(novels), [novels]);
  const backupDiff = useMemo(
    () => (preview ? computeBackupDiff(novels, preview.payload.data.novels || []) : null),
    [novels, preview]
  );

  if (!isOpen) return null;

  const totalChapters = localMetrics.totalChapters;
  const totalTranslated = localMetrics.totalTranslated;
  const lastSyncTs = novels.reduce((max, n) => Math.max(max, n.lastSyncedAt || 0), 0);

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
      setDiffAcknowledged(false);
    } catch (err) {
      setPreview(null);
      setDiffAcknowledged(false);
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
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-[22px] border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[var(--line)] flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs text-[var(--accent-text)] font-medium">
              <HardDriveDownload className="w-3.5 h-3.5" />
              <span>Bảo Toàn Thư Viện Cục Bộ</span>
            </div>
            <h2 className="font-display text-2xl font-semibold text-[var(--ink)]">
              Sao Lưu &amp; Khôi Phục Không Gian Làm Việc
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-2 rounded-lg text-[#666058] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Export Section */}
          <section className="p-4 rounded-lg border border-[var(--line)] bg-[#F5F1E8]/70 dark:bg-[#101311] space-y-3.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[var(--ink)]">
                  1. Xuất bản sao lưu (.json)
                </h3>
                <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                  Đóng gói toàn bộ Tàng Kinh Các, chương truyện, Từ điển, Hồ sơ văn phong từng truyện, Tiến trình đọc và Dấu trang/Ghi chú cá nhân.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="px-3 py-2 rounded border border-[var(--line)] bg-[var(--card)]">
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Máy này (Local)</div>
                <div className="font-display text-lg font-semibold text-[var(--accent-text)] tabular-nums">
                  {totalTranslated.toLocaleString('vi-VN')}/{totalChapters.toLocaleString('vi-VN')} đã dịch
                </div>
                <div className="text-[10.5px] text-[var(--muted)] tabular-nums">
                  {novels.length} bộ · Chờ dịch: {localMetrics.pending.toLocaleString('vi-VN')}
                </div>
              </div>
              <div className="px-3 py-2 rounded border border-[var(--line)] bg-[var(--card)]">
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Cloud (Supabase)</div>
                <div className="font-display text-lg font-semibold text-[var(--ink)] tabular-nums">
                  {cloudStats
                    ? `${cloudStats.totalTranslated.toLocaleString('vi-VN')}/${cloudStats.totalChapters.toLocaleString('vi-VN')} đã dịch`
                    : 'Chưa kết nối'}
                </div>
                <div className="text-[10.5px] text-[var(--muted)] tabular-nums">
                  {cloudStats ? `${cloudStats.novelCount} bộ` : 'Chỉ dùng dữ liệu máy này'} · Sync: {formatSyncTime(lastSyncTs)}
                </div>
              </div>
              <div className="px-3 py-2 rounded border border-[var(--line)] bg-[var(--card)]">
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Từ điển</div>
                <div className="font-display text-lg font-semibold text-[var(--ink)] tabular-nums">
                  {glossary.length.toLocaleString('vi-VN')} mục
                </div>
                <div className="text-[10.5px] text-[var(--muted)]">
                  Cập nhật: {formatSyncTime(localMetrics.updatedAt)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-start gap-2 text-xs text-[var(--muted)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeApiKeys}
                  onChange={(e) => setIncludeApiKeys(e.target.checked)}
                  className="mt-0.5 rounded accent-[var(--accent)]"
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
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Tải xuống bản sao lưu (.json)</span>
              </button>
            </div>
          </section>

          {/* Import / Restore Section */}
          <section className="p-4 rounded-lg border border-[var(--line)] bg-[#F5F1E8]/70 dark:bg-[#101311] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-[var(--ink)]">
                  2. Khôi phục từ tệp sao lưu (.json)
                </h3>
                <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                  Nạp lại dữ liệu khi đổi trình duyệt, chuyển máy tính hoặc khôi phục sau khi xóa cache.
                </p>
              </div>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] hover:bg-[var(--card-2)]  whitespace-nowrap shrink-0 cursor-pointer"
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
              <div className="p-4 rounded-md border border-[var(--accent)]/35 bg-[var(--card)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[var(--accent-text)]">
                    Đã kiểm tra tệp sao lưu hợp lệ
                  </span>
                  <span className="text-[#666058] dark:text-[#9D978E] tabular-nums">
                    Xuất lúc: {preview.exportedAtLabel}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--ink)] tabular-nums">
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

                <div className="space-y-2 pt-2 border-t border-[var(--line)] text-xs">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="restore-mode"
                      checked={restoreMode === 'merge'}
                      onChange={() => setRestoreMode('merge')}
                      className="mt-0.5 accent-[var(--accent)]"
                    />
                    <span>
                      <strong className="text-[var(--ink)]">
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

                {backupDiff && (
                  <div className="p-3 rounded-md border border-[var(--line)] bg-[var(--page)]/80 space-y-1.5 text-xs">
                    <div className="font-semibold text-[var(--ink)]">
                      Xem trước thay đổi (Diff trước khi khôi phục):
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums text-[11.5px]">
                      <span className="text-[var(--accent-text)]">
                        +{backupDiff.addedNovels} truyện mới / +{backupDiff.addedChapters} chương mới
                      </span>
                      <span className={backupDiff.overwrittenChapters > 0 ? 'text-[var(--bad)] font-medium' : 'text-[var(--muted)]'}>
                        {backupDiff.overwrittenChapters} chương sẽ bị ghi đè
                      </span>
                      <span className="text-[var(--muted)]">
                        {backupDiff.keptChapters} chương giống hệt
                      </span>
                    </div>
                    {backupDiff.previewTitles.length > 0 && (
                      <ul className="text-[11px] text-[var(--muted)] space-y-0.5 pt-1">
                        {backupDiff.previewTitles.map((line, i) => (
                          <li key={i} className="truncate">{line}</li>
                        ))}
                      </ul>
                    )}
                    <label className="flex items-center gap-2 pt-1.5 text-[11.5px] text-[var(--ink)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={diffAcknowledged}
                        onChange={(e) => setDiffAcknowledged(e.target.checked)}
                        className="rounded accent-[var(--accent)]"
                      />
                      <span>Tôi đã kiểm tra diff và xác nhận khôi phục dữ liệu.</span>
                    </label>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPreview(null);
                      setDiffAcknowledged(false);
                    }}
                    className="px-3 py-1.5 text-xs rounded-md border border-[var(--line-2)] text-[#666058] dark:text-[#9D978E] cursor-pointer"
                  >
                    Hủy tệp này
                  </button>
                  <button
                    type="button"
                    disabled={!diffAcknowledged}
                    onClick={handleConfirmRestore}
                    className={`px-4 py-1.5 text-xs font-medium rounded-md text-[var(--accent-ink)] disabled:opacity-40 cursor-pointer ${
                      restoreMode === 'overwrite'
                        ? 'bg-[#9A3412] hover:bg-[#7C2D12] dark:bg-[#E07A5F] '
                        : 'bg-[#2C5E4F] hover:bg-[#234C40] dark:bg-[#5B9A84] '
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
            <div className="flex items-start gap-2 px-4 py-3 text-xs rounded-md border border-[var(--accent)]/35 bg-[var(--accent)]/8 text-[var(--accent-text)]">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 px-4 py-3 text-xs rounded-md border border-[#9A3412]/35 bg-[#9A3412]/8 text-[var(--bad)]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
