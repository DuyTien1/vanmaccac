import React, { useEffect, useMemo, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Database,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { isSupabaseConfigured } from '../lib/supabase';
import type { Novel } from '../types/xianxia';
import {
  applyNovelDiffPlanUnified,
  checkServerNovelSyncAvailable,
  type CleanOverwriteProgress,
  type CleanOverwriteResult,
  DEFAULT_WORKSPACE_USER_ID,
  type DiffSyncApplyResult,
  type DiffSyncProgress,
  inspectNovelDiffUnified,
  overwriteNovelOnCloud,
  overwriteNovelViaAdminServer,
} from '../services/supabaseSync';
import {
  buildNovelDiffPlan,
  type ChapterDiffItem,
  type NovelDiffPlan,
  novelDiffHasChanges,
} from '../utils/syncDiffPlanner';

interface NovelSyncConfirmModalProps {
  isOpen: boolean;
  novel: Novel | null;
  supabaseUser: User | null;
  onClose: () => void;
  onOpenCloudSync: () => void;
  onSynced: (localNovelId: string, result: CleanOverwriteResult) => void;
}

type SyncChannelMode = 'checking' | 'client' | 'server' | 'unconfigured';

function getStatusLabel(novel: Novel): { text: string; toneClass: string } {
  if (novel.syncStatus === 'local_only') {
    return {
      text: 'Chỉ ở máy',
      toneClass: 'text-[#9A3412] dark:text-[#E07A5F]',
    };
  }
  if (novel.syncStatus === 'dirty') {
    return {
      text: 'Có thay đổi chưa đồng bộ',
      toneClass: 'text-[#B45309] dark:text-[#FBBF24]',
    };
  }
  return {
    text: 'Đã đồng bộ',
    toneClass: 'text-[#2C5E4F] dark:text-[#5B9A84]',
  };
}

export const NovelSyncConfirmModal: React.FC<NovelSyncConfirmModalProps> = ({
  isOpen,
  novel,
  supabaseUser,
  onClose,
  onSynced,
}) => {
  const [channelMode, setChannelMode] = useState<SyncChannelMode>('checking');
  const [inspectLoading, setInspectLoading] = useState(false);
  const [diffPlan, setDiffPlan] = useState<NovelDiffPlan | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const [syncMeta, setSyncMeta] = useState(true);
  const [syncAdded, setSyncAdded] = useState(true);
  const [syncModified, setSyncModified] = useState(true);
  const [syncDeleted, setSyncDeleted] = useState(false);
  const [resolvedConflictIds, setResolvedConflictIds] = useState<Record<string, boolean>>({});
  const [showDetails, setShowDetails] = useState(false);
  const [showForceOverwrite, setShowForceOverwrite] = useState(false);

  const [syncing, setSyncing] = useState(false);
  const [diffProgress, setDiffProgress] = useState<DiffSyncProgress | null>(null);
  const [overwriteProgress, setOverwriteProgress] = useState<CleanOverwriteProgress | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [diffResult, setDiffResult] = useState<DiffSyncApplyResult | null>(null);
  const [overwriteResult, setOverwriteResult] = useState<CleanOverwriteResult | null>(null);

  const effectiveWorkspaceUserId = supabaseUser?.id || DEFAULT_WORKSPACE_USER_ID;

  const runInspect = async (targetNovel: Novel) => {
    setInspectLoading(true);
    setInspectError(null);
    setDiffPlan(null);
    try {
      const manifest = await inspectNovelDiffUnified(effectiveWorkspaceUserId, targetNovel);
      const plan = buildNovelDiffPlan(
        targetNovel,
        manifest.exists ? manifest.novel : undefined,
        manifest.chapters,
        manifest.matchedBy
      );
      setDiffPlan(plan);
      setSyncMeta(plan.metaChanged);
      setSyncAdded(plan.added.length > 0);
      setSyncModified(plan.modified.length > 0);
      setSyncDeleted(false);
      setResolvedConflictIds({});
      setShowDetails(false);
    } catch (err) {
      setInspectError(
        err instanceof Error ? err.message : 'Không đối chiếu được thay đổi với database.'
      );
    } finally {
      setInspectLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !novel) return;
    let active = true;

    setSyncing(false);
    setDiffProgress(null);
    setOverwriteProgress(null);
    setSyncError(null);
    setDiffResult(null);
    setOverwriteResult(null);
    setDiffPlan(null);
    setInspectError(null);
    setShowForceOverwrite(false);
    setChannelMode('checking');

    void checkServerNovelSyncAvailable().then((serverReady) => {
      if (!active) return;
      if (serverReady) {
        setChannelMode('server');
        void runInspect(novel);
      } else if (isSupabaseConfigured) {
        setChannelMode('client');
        void runInspect(novel);
      } else {
        setChannelMode('unconfigured');
      }
    });

    return () => {
      active = false;
    };
  }, [isOpen, novel?.id, supabaseUser?.id]);

  const previewItems = useMemo<ChapterDiffItem[]>(() => {
    if (!diffPlan) return [];
    return [
      ...diffPlan.added,
      ...diffPlan.modified,
      ...diffPlan.conflicts,
      ...diffPlan.deleted,
    ].slice(0, 50);
  }, [diffPlan]);

  if (!isOpen || !novel) return null;

  const translatedCount = novel.chapters.filter((c) => c.translatedText.trim().length > 0).length;
  const statusMeta = getStatusLabel(novel);

  const selectedConflictIds = Object.entries(resolvedConflictIds)
    .filter(([, checked]) => checked)
    .map(([id]) => id);

  const selectedActionCount = diffPlan
    ? (syncMeta && diffPlan.metaChanged ? 1 : 0) +
      (syncAdded ? diffPlan.added.length : 0) +
      (syncModified ? diffPlan.modified.length : 0) +
      (syncDeleted ? diffPlan.deleted.length : 0) +
      selectedConflictIds.length
    : 0;

  const handleSmartDiffSync = async () => {
    if (!diffPlan || (channelMode !== 'client' && channelMode !== 'server')) return;
    setSyncing(true);
    setSyncError(null);
    setDiffResult(null);
    setDiffProgress({ stage: 'meta', done: 0, total: 1 });

    try {
      const res = await applyNovelDiffPlanUnified(effectiveWorkspaceUserId, novel, diffPlan, {
        syncMeta,
        syncAdded,
        syncModified,
        syncDeleted,
        resolvedConflictIds: selectedConflictIds,
        onProgress: setDiffProgress,
      });
      setDiffResult(res);
      onSynced(novel.id, {
        targetNovelId: res.targetNovelId,
        syncedAt: res.syncedAt,
        chaptersUploaded: res.chaptersAdded + res.chaptersUpdated + res.conflictsResolved,
        chaptersDeleted: res.chaptersDeleted,
        ...(res.updatedCoverImage !== undefined
          ? { syncedNovel: { ...novel, coverImage: res.updatedCoverImage || undefined } }
          : {}),
      });
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Đồng bộ thay đổi thất bại.');
    } finally {
      setSyncing(false);
    }
  };

  const handleForceOverwrite = async () => {
    if (channelMode !== 'client' && channelMode !== 'server') return;
    setSyncing(true);
    setSyncError(null);
    setOverwriteResult(null);
    setOverwriteProgress({ stage: 'novel', done: 0, total: 1 });

    try {
      const result =
        channelMode === 'server'
          ? await overwriteNovelViaAdminServer(novel, {
              targetCloudNovelId: diffPlan?.existsOnCloud ? diffPlan.cloudNovelId : undefined,
              targetOwnerUserId: diffPlan?.cloudOwnerUserId,
              onProgress: setOverwriteProgress,
            })
          : await overwriteNovelOnCloud(effectiveWorkspaceUserId, novel, {
              targetCloudNovelId: diffPlan?.existsOnCloud ? diffPlan.cloudNovelId : undefined,
              onProgress: setOverwriteProgress,
            });
      setOverwriteResult(result);
      onSynced(novel.id, result);
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : 'Ghi đè toàn bộ truyện lên Supabase thất bại.'
      );
    } finally {
      setSyncing(false);
    }
  };

  const hasResult = Boolean(diffResult || overwriteResult);
  const progressPercent = diffProgress
    ? diffProgress.total > 0
      ? Math.min(100, Math.round((diffProgress.done / diffProgress.total) * 100))
      : 0
    : overwriteProgress && overwriteProgress.total > 0
    ? Math.min(100, Math.round((overwriteProgress.done / overwriteProgress.total) * 100))
    : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-[22px] border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E3DDD1] dark:border-[#232725] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <CloudUpload className="w-5 h-5 text-[#2C5E4F] dark:text-[#5B9A84]" />
            <div>
              <h2 className="font-display text-2xl font-semibold leading-tight">
                Đồng Bộ Thay Đổi Lên Database
              </h2>
              <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                Chỉ đẩy phần thêm, sửa hoặc xóa đã chọn — không ghi đè các chương không đổi
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={onClose}
            aria-label="Đóng cửa sổ"
            className="p-1.5 rounded-md text-[#666058] hover:text-[#1C1917] dark:text-[#9D978E] dark:hover:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {/* Local Summary */}
          <div className="p-3.5 rounded-lg border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#0D0F0E]/60 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-display text-lg font-semibold text-[#1C1917] dark:text-[#EAE6DF] truncate">
                {novel.title}
              </div>
              <div className="text-[11px] text-[#666058] dark:text-[#9D978E] tabular-nums">
                Trên máy: {novel.chapters.length} chương ({translatedCount} đã dịch)
              </div>
            </div>
            <span className={`text-[11px] font-medium whitespace-nowrap ${statusMeta.toneClass}`}>
              {statusMeta.text}
            </span>
          </div>

          {channelMode === 'unconfigured' && (
            <div className="p-4 rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#FCA5A5]">
              Chưa cấu hình Supabase / DATABASE_URL trên bản triển khai này.
            </div>
          )}

          {channelMode === 'checking' && (
            <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] flex items-center gap-2.5 text-xs text-[#666058] dark:text-[#9D978E]">
              <Loader2 className="w-4 h-4 animate-spin text-[#2C5E4F]" />
              <span>Đang kiểm tra kết nối Database...</span>
            </div>
          )}

          {/* Diff Inspection */}
          {(channelMode === 'client' || channelMode === 'server') && !hasResult && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">
                  Đối chiếu thay đổi ({channelMode === 'server' ? 'Máy chủ' : 'Supabase trực tiếp'})
                </span>
                <button
                  type="button"
                  disabled={inspectLoading || syncing}
                  onClick={() => void runInspect(novel)}
                  className="inline-flex items-center gap-1 text-[#2C5E4F] dark:text-[#5B9A84] hover:underline disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${inspectLoading ? 'animate-spin' : ''}`} />
                  <span>So sánh lại</span>
                </button>
              </div>

              {inspectLoading ? (
                <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] flex items-center gap-2.5 text-xs text-[#666058] dark:text-[#9D978E]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#2C5E4F]" />
                  <span>Đang quét metadata để tìm chương thêm/sửa/xóa...</span>
                </div>
              ) : inspectError ? (
                <div className="p-3.5 rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#FCA5A5]">
                  {inspectError}
                </div>
              ) : diffPlan ? (
                <div className="space-y-3">
                  {/* Stat Strip */}
                  <div className="grid grid-cols-5 gap-2 text-center text-[11px] tabular-nums">
                    <div className="p-2 rounded-md border border-[#2C5E4F]/25 bg-[#2C5E4F]/5">
                      <div className="font-display text-base font-semibold text-[#2C5E4F] dark:text-[#6EE7B7]">
                        +{diffPlan.added.length}
                      </div>
                      <div className="text-[#666058] dark:text-[#9D978E]">Thêm mới</div>
                    </div>
                    <div className="p-2 rounded-md border border-[#B45309]/25 bg-[#B45309]/5">
                      <div className="font-display text-base font-semibold text-[#B45309] dark:text-[#FBBF24]">
                        ~{diffPlan.modified.length}
                      </div>
                      <div className="text-[#666058] dark:text-[#9D978E]">Sửa đổi</div>
                    </div>
                    <div className="p-2 rounded-md border border-[#9A3412]/25 bg-[#9A3412]/5">
                      <div className="font-display text-base font-semibold text-[#9A3412] dark:text-[#FCA5A5]">
                        −{diffPlan.deleted.length}
                      </div>
                      <div className="text-[#666058] dark:text-[#9D978E]">Đã xóa</div>
                    </div>
                    <div className="p-2 rounded-md border border-[#D97706]/30 bg-[#FEF3C7]/40 dark:bg-[#78350F]/20">
                      <div className="font-display text-base font-semibold text-[#92400E] dark:text-[#FCD34D]">
                        {diffPlan.conflicts.length}
                      </div>
                      <div className="text-[#666058] dark:text-[#9D978E]">Xung đột</div>
                    </div>
                    <div className="p-2 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#FAF7F1] dark:bg-[#141715]">
                      <div className="font-display text-base font-semibold text-[#57524C] dark:text-[#A8A29B]">
                        {diffPlan.unchangedCount}
                      </div>
                      <div className="text-[#666058] dark:text-[#9D978E]">Không đổi</div>
                    </div>
                  </div>

                  {!novelDiffHasChanges(diffPlan) ? (
                    <div className="p-4 rounded-md border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 flex items-center gap-2.5 text-xs text-[#2C5E4F] dark:text-[#6EE7B7]">
                      <Database className="w-4 h-4 shrink-0" />
                      <span>Bản trên máy và Database đã khớp hoàn toàn, không có thay đổi nào cần gửi.</span>
                    </div>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {!diffPlan.existsOnCloud && (
                        <div className="px-3 py-2 rounded-md border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-[#2C5E4F] dark:text-[#6EE7B7]">
                          Truyện chưa có trên DB — sẽ khởi tạo đầu truyện mới và đẩy các chương hiện có.
                        </div>
                      )}

                      {diffPlan.existsOnCloud && diffPlan.metaChanged && (
                        <label className="flex items-start gap-2.5 p-2.5 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#FAF7F1] dark:bg-[#141715] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={syncMeta}
                            onChange={(e) => setSyncMeta(e.target.checked)}
                            className="mt-0.5 accent-[#2C5E4F]"
                          />
                          <div>
                            <div className="font-medium">Cập nhật thông tin truyện</div>
                            <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                              Trường thay đổi: {diffPlan.metaChangedFields.join(', ')}
                            </div>
                          </div>
                        </label>
                      )}

                      {diffPlan.added.length > 0 && (
                        <label className="flex items-center justify-between gap-2 p-2.5 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#FAF7F1] dark:bg-[#141715] cursor-pointer">
                          <span className="flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={syncAdded}
                              onChange={(e) => setSyncAdded(e.target.checked)}
                              className="accent-[#2C5E4F]"
                            />
                            <span className="font-medium">Thêm {diffPlan.added.length} chương mới lên DB</span>
                          </span>
                          <span className="text-[11px] text-[#2C5E4F] dark:text-[#6EE7B7]">Mặc định bật</span>
                        </label>
                      )}

                      {diffPlan.modified.length > 0 && (
                        <label className="flex items-center justify-between gap-2 p-2.5 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#FAF7F1] dark:bg-[#141715] cursor-pointer">
                          <span className="flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={syncModified}
                              onChange={(e) => setSyncModified(e.target.checked)}
                              className="accent-[#2C5E4F]"
                            />
                            <span className="font-medium">
                              Cập nhật {diffPlan.modified.length} chương đã sửa (chỉ gửi cột đổi)
                            </span>
                          </span>
                          <span className="text-[11px] text-[#B45309] dark:text-[#FBBF24]">Mặc định bật</span>
                        </label>
                      )}

                      {diffPlan.deleted.length > 0 && (
                        <label className="flex items-start gap-2.5 p-2.5 rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={syncDeleted}
                            onChange={(e) => setSyncDeleted(e.target.checked)}
                            className="mt-0.5 accent-[#9A3412]"
                          />
                          <div className="space-y-0.5">
                            <div className="font-medium text-[#9A3412] dark:text-[#FCA5A5] inline-flex items-center gap-1">
                              <Trash2 className="w-3.5 h-3.5" />
                              Xóa {diffPlan.deleted.length} chương trên DB (không còn trên máy)
                            </div>
                            <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                              Tắt mặc định để an toàn. Chỉ bật nếu bạn chủ ý xóa các chương này.
                            </div>
                          </div>
                        </label>
                      )}

                      {diffPlan.conflicts.length > 0 && (
                        <div className="p-2.5 rounded-md border border-[#D97706]/35 bg-[#FEF3C7]/30 dark:bg-[#78350F]/15 space-y-2">
                          <div className="flex items-center gap-1.5 font-medium text-[#92400E] dark:text-[#FCD34D]">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>
                              Phát hiện {diffPlan.conflicts.length} chương có bản mới hơn trên DB (tick nếu muốn ghi đè bằng bản máy)
                            </span>
                          </div>
                          <div className="space-y-1 max-h-28 overflow-y-auto pl-1">
                            {diffPlan.conflicts.map((c) => (
                              <label key={c.id} className="flex items-center gap-2 text-[11px] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(resolvedConflictIds[c.id])}
                                  onChange={(e) =>
                                    setResolvedConflictIds((prev) => ({
                                      ...prev,
                                      [c.id]: e.target.checked,
                                    }))
                                  }
                                  className="accent-[#B45309]"
                                />
                                <span className="truncate">
                                  Ch.{c.number}: {c.title}
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}

                      {diffPlan.skippedUnloadedCount > 0 && (
                        <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                          Đã tự động bỏ qua {diffPlan.skippedUnloadedCount} chương chưa tải nội dung về máy (không bị ghi đè trống).
                        </div>
                      )}

                      {/* Preview Details Toggle */}
                      {previewItems.length > 0 && (
                        <div>
                          <button
                            type="button"
                            onClick={() => setShowDetails((v) => !v)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2C5E4F] dark:text-[#5B9A84] hover:underline cursor-pointer"
                          >
                            {showDetails ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {showDetails ? 'Ẩn danh sách chi tiết' : `Xem chi tiết thay đổi (${previewItems.length}${diffPlan.added.length + diffPlan.modified.length + diffPlan.deleted.length + diffPlan.conflicts.length > 50 ? '+' : ''})`}
                            </span>
                          </button>
                          {showDetails && (
                            <div className="mt-2 max-h-44 overflow-y-auto rounded-md border border-[#E3DDD1] dark:border-[#232725] divide-y divide-[#E3DDD1] dark:divide-[#232725] bg-white dark:bg-[#141715]">
                              {previewItems.map((item) => (
                                <div
                                  key={`${item.kind}-${item.id}`}
                                  className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                                >
                                  <span className="truncate">
                                    <span className="font-mono-code mr-1.5 opacity-70">Ch.{item.number}</span>
                                    {item.title}
                                  </span>
                                  <span
                                    className={`shrink-0 font-medium ${
                                      item.kind === 'added'
                                        ? 'text-[#2C5E4F] dark:text-[#6EE7B7]'
                                        : item.kind === 'modified'
                                        ? 'text-[#B45309] dark:text-[#FBBF24]'
                                        : item.kind === 'deleted'
                                        ? 'text-[#9A3412] dark:text-[#FCA5A5]'
                                        : 'text-[#92400E] dark:text-[#FCD34D]'
                                    }`}
                                  >
                                    {item.reason}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* Sync Progress */}
          {syncing && (diffProgress || overwriteProgress) && (
            <div className="p-3.5 rounded-md border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2 font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>
                    {diffProgress
                      ? diffProgress.stage === 'images'
                        ? 'Đang tải ảnh bìa mới...'
                        : diffProgress.stage === 'meta'
                        ? 'Đang cập nhật thông tin truyện...'
                        : diffProgress.stage === 'delete'
                        ? `Đang xóa chương đã chọn (${diffProgress.done}/${diffProgress.total})...`
                        : `Đang đẩy thay đổi (${diffProgress.done}/${diffProgress.total})...`
                      : `Đang ghi đè toàn bộ (${overwriteProgress?.done}/${overwriteProgress?.total})...`}
                  </span>
                </span>
                <span className="tabular-nums">{progressPercent}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#E3DDD1] dark:bg-[#232725] overflow-hidden">
                <div
                  className="h-full bg-[#2C5E4F] dark:bg-[#5B9A84] transition-all duration-200"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {syncError && (
            <div className="px-4 py-3 text-xs rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 text-[#9A3412] dark:text-[#FCA5A5]">
              {syncError}
            </div>
          )}

          {diffResult && (
            <div className="p-4 rounded-md border border-[#2C5E4F]/35 bg-[#2C5E4F]/8 space-y-1 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#2C5E4F] dark:text-[#6EE7B7]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Đã đồng bộ phần thay đổi thành công</span>
              </div>
              <p className="text-[#57524C] dark:text-[#D5CFC6] tabular-nums">
                Thêm: <strong>{diffResult.chaptersAdded}</strong> · Sửa:{' '}
                <strong>{diffResult.chaptersUpdated}</strong> · Xóa:{' '}
                <strong>{diffResult.chaptersDeleted}</strong>
                {diffResult.conflictsResolved > 0
                  ? ` · Xử lý xung đột: ${diffResult.conflictsResolved}`
                  : ''}
                {diffResult.metaUpdated ? ' · Đã cập nhật thông tin truyện.' : '.'}
              </p>
            </div>
          )}

          {overwriteResult && (
            <div className="p-4 rounded-md border border-[#2C5E4F]/35 bg-[#2C5E4F]/8 space-y-1 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#2C5E4F] dark:text-[#6EE7B7]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Đã ghi đè toàn bộ truyện lên Supabase</span>
              </div>
              <p className="text-[#57524C] dark:text-[#D5CFC6] tabular-nums">
                Đã tải <strong>{overwriteResult.chaptersUploaded} chương</strong>
                {overwriteResult.chaptersDeleted > 0
                  ? ` và dọn ${overwriteResult.chaptersDeleted} chương thừa.`
                  : '.'}
              </p>
            </div>
          )}

          {/* Optional Advanced Force Overwrite */}
          {!hasResult && (channelMode === 'client' || channelMode === 'server') && (
            <div className="pt-1">
              <button
                type="button"
                disabled={syncing}
                onClick={() => setShowForceOverwrite((v) => !v)}
                className="text-[11px] text-[#666058] dark:text-[#9D978E] hover:underline cursor-pointer"
              >
                {showForceOverwrite
                  ? 'Ẩn tùy chọn nâng cao'
                  : 'Tùy chọn nâng cao: Ghi đè toàn bộ 100%'}
              </button>
              {showForceOverwrite && (
                <div className="mt-2 p-3 rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#9A3412] dark:text-[#FCA5A5]">
                    Chỉ dùng khi cần sửa dữ liệu lệch: tải lại toàn bộ {novel.chapters.length} chương và xóa chương thừa trên DB.
                  </span>
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => void handleForceOverwrite()}
                    className="px-3 py-1.5 rounded-md bg-[#9A3412] text-white font-medium hover:bg-[#7C2D12] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                  >
                    Ghi đè toàn bộ
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Footer Buttons */}
          <div className="pt-3 border-t border-[#E3DDD1] dark:border-[#232725] flex flex-wrap items-center justify-end gap-2.5">
            {hasResult ? (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer whitespace-nowrap"
              >
                Hoàn tất &amp; Đóng
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  Hủy
                </button>
                {(channelMode === 'client' || channelMode === 'server') && (
                  <button
                    type="button"
                    disabled={syncing || inspectLoading || !diffPlan || selectedActionCount === 0}
                    onClick={() => void handleSmartDiffSync()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-45 dark:bg-[#5B9A84] dark:text-[#0D0F0E] dark:hover:bg-[#6DAE97] cursor-pointer whitespace-nowrap"
                  >
                    {syncing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {selectedActionCount > 0
                        ? `Đồng bộ thay đổi (${selectedActionCount})`
                        : 'Không có thay đổi được chọn'}
                    </span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
