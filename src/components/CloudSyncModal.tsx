import React, { useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Database,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { isSupabaseConfigured } from '../lib/supabase';
import type { GlossaryEntry, Novel } from '../types/xianxia';
import {
  applyCloudWorkspaceToLocal,
  type CloudWorkspaceSnapshot,
  DEFAULT_WORKSPACE_USER_ID,
  enqueueTranslationJobs,
  fetchTranslationJobQueue,
  fetchWorkspaceUnified,
  getServerSyncCapabilities,
  pushWorkspaceUnified,
  retryFailedTranslationJobs,
  type TranslationJobQueueSummary,
  type WorkspacePushProgress,
} from '../services/supabaseSync';
import {
  getOutboxSnapshot,
  type FlushResult,
  type OutboxSnapshot,
  subscribeOutbox,
} from '../utils/syncOutbox';

interface CloudSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  autoSyncEnabled: boolean;
  onToggleAutoSync: (enabled: boolean) => void;
  novels: Novel[];
  activeNovelId?: string;
  glossary: GlossaryEntry[];
  isDark: boolean;
  onFlushDeltaOutbox?: () => Promise<FlushResult>;
  onApplyWorkspace: (nextState: {
    novels: Novel[];
    glossary: GlossaryEntry[];
    isDark: boolean;
  }) => void;
}

const SAMPLE_NOVEL_IDS = new Set(['novel-thanh-van', 'novel-bach-lien']);

type ChannelMode = 'checking' | 'postgres' | 'service_role' | 'anon' | 'unconfigured';

function describeChannel(mode: ChannelMode): { label: string; detail: string } {
  switch (mode) {
    case 'postgres':
      return {
        label: 'PostgreSQL Connection String (Máy chủ)',
        detail: 'Kết nối trực tiếp DATABASE_URL không cần đăng nhập Supabase',
      };
    case 'service_role':
      return {
        label: 'Supabase Service Role (Máy chủ)',
        detail: 'Đồng bộ qua máy chủ không cần đăng nhập Supabase',
      };
    case 'anon':
      return {
        label: 'Supabase Workspace (Không đăng nhập)',
        detail: 'Kết nối trực tiếp qua VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY',
      };
    case 'checking':
      return {
        label: 'Đang kiểm tra kết nối...',
        detail: 'Đang kiểm tra cấu hình máy chủ và Supabase',
      };
    default:
      return {
        label: 'Chưa cấu hình Database',
        detail: 'Cần VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY hoặc DATABASE_URL',
      };
  }
}

export const CloudSyncModal: React.FC<CloudSyncModalProps> = ({
  isOpen,
  onClose,
  user,
  autoSyncEnabled,
  onToggleAutoSync,
  novels,
  activeNovelId,
  glossary,
  isDark,
  onFlushDeltaOutbox,
  onApplyWorkspace,
}) => {
  const [channelMode, setChannelMode] = useState<ChannelMode>('checking');
  const [cloudSnapshot, setCloudSnapshot] = useState<CloudWorkspaceSnapshot | null>(null);
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [pushProgress, setPushProgress] = useState<WorkspacePushProgress | null>(null);
  const [pullMode, setPullMode] = useState<'merge' | 'overwrite'>('merge');

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [outboxSnap, setOutboxSnap] = useState<OutboxSnapshot>(() => getOutboxSnapshot());
  const [deltaBusy, setDeltaBusy] = useState(false);
  const [jobSummary, setJobSummary] = useState<TranslationJobQueueSummary | null>(null);
  const [jobBusy, setJobBusy] = useState(false);

  const autoPushedThisOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    const unsub = subscribeOutbox(setOutboxSnap);
    return unsub;
  }, [isOpen]);

  const loadJobQueueSummary = async () => {
    try {
      const summary = await fetchTranslationJobQueue(activeNovelId || undefined);
      setJobSummary(summary);
    } catch {
      setJobSummary(null);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void loadJobQueueSummary();
  }, [isOpen, activeNovelId]);

  const handleFlushDeltaNow = async () => {
    if (!onFlushDeltaOutbox) return;
    setDeltaBusy(true);
    setErrorMsg(null);
    try {
      const res = await onFlushDeltaOutbox();
      if (res.failedCount > 0 || res.conflictCount > 0) {
        setErrorMsg(
          res.conflictCount > 0
            ? `Đã lưu ${res.syncedCount} chương; ${res.conflictCount} chương xung đột phiên bản mới hơn trên DB.`
            : `Đồng bộ delta gặp lỗi (${res.failedCount} chương vẫn ở hàng đợi): ${
                res.error || 'Lỗi mạng.'
              }`
        );
      } else {
        setNotice(
          res.syncedCount > 0
            ? `Đã đồng bộ delta ${res.syncedCount} chương thay đổi lên Database.`
            : 'Không có chương thay đổi nào đang chờ trong hàng đợi.'
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Đồng bộ delta thất bại.');
    } finally {
      setDeltaBusy(false);
    }
  };

  const handleEnqueueUntranslatedJobs = async () => {
    const target = novels.find((n) => n.id === activeNovelId) || novels[0];
    if (!target) return;
    const untranslated = target.chapters
      .filter((c) => c.rawText.trim().length > 0 && c.translatedText.trim().length === 0)
      .map((c) => ({ chapterId: c.id, chapterIndex: c.number }));
    if (untranslated.length === 0) {
      setNotice(`"${target.title}" không còn chương chưa dịch nào để xếp vào hàng đợi nền.`);
      return;
    }
    setJobBusy(true);
    setErrorMsg(null);
    try {
      const res = await enqueueTranslationJobs(target.id, target.novelSlug, untranslated);
      setNotice(
        `Đã xếp ${res.enqueued}/${res.requested} chương chưa dịch của "${target.title}" vào hàng đợi translation_jobs.`
      );
      await loadJobQueueSummary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể xếp hàng đợi nền.');
    } finally {
      setJobBusy(false);
    }
  };

  const handleRetryFailedJobs = async () => {
    setJobBusy(true);
    setErrorMsg(null);
    try {
      const res = await retryFailedTranslationJobs(activeNovelId || undefined);
      setNotice(`Đã đưa ${res.retried} job lỗi quay lại hàng đợi chờ xử lý.`);
      await loadJobQueueSummary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể thử lại job lỗi.');
    } finally {
      setJobBusy(false);
    }
  };

  const activeUserId = user?.id || DEFAULT_WORKSPACE_USER_ID;

  const runPushToCloud = async (isAutomatic = false) => {
    setSyncBusy(true);
    setErrorMsg(null);
    if (!isAutomatic) setNotice(null);
    setPushProgress({
      novelIndex: 0,
      totalNovels: novels.length,
      currentNovelTitle: novels[0]?.title || 'Chuẩn bị dữ liệu',
      stage: 'novel',
      done: 0,
      total: Math.max(1, novels.length),
    });

    try {
      const res = await pushWorkspaceUnified(
        activeUserId,
        { novels, glossary, isDark },
        (progress) => setPushProgress(progress)
      );
      const syncedAt = Date.now();
      onApplyWorkspace({
        novels: novels.map((n) => ({
          ...n,
          syncStatus: 'synced' as const,
          lastSyncedAt: syncedAt,
        })),
        glossary,
        isDark,
      });

      const refreshed = await fetchWorkspaceUnified(activeUserId).catch(() => null);
      if (refreshed) {
        setCloudSnapshot(refreshed.snapshot);
        setChannelMode(refreshed.channelMode);
      }

      setNotice(
        `${isAutomatic ? 'Đã tự động đồng bộ' : 'Đã đồng bộ'} toàn bộ lên Database: ${res.novelsUploaded} truyện, ${res.chaptersUploaded} chương và ${res.glossaryUploaded} thuật ngữ.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Đồng bộ lên Database thất bại.'
      );
    } finally {
      setSyncBusy(false);
      setPushProgress(null);
    }
  };

  const refreshCloudStats = async (allowAutoPush = false) => {
    setLoadingCloud(true);
    setErrorMsg(null);
    try {
      const caps = await getServerSyncCapabilities();
      if (!caps.serverSyncAvailable && !isSupabaseConfigured) {
        setChannelMode('unconfigured');
        setCloudSnapshot(null);
        return;
      }

      const { snapshot, channelMode: resolvedMode } = await fetchWorkspaceUnified(activeUserId);
      setChannelMode(resolvedMode);
      setCloudSnapshot(snapshot);

      const hasUserModifications = novels.some(
        (n) =>
          n.syncStatus === 'dirty' ||
          (n.syncStatus === 'local_only' && !SAMPLE_NOVEL_IDS.has(n.id))
      );
      const shouldAutoPush =
        allowAutoPush &&
        !autoPushedThisOpenRef.current &&
        novels.length > 0 &&
        (snapshot.novels.length === 0 || hasUserModifications);

      if (shouldAutoPush) {
        autoPushedThisOpenRef.current = true;
        setLoadingCloud(false);
        await runPushToCloud(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không kết nối được với Database.';
      setErrorMsg(msg);
      setChannelMode(isSupabaseConfigured ? 'anon' : 'checking');
    } finally {
      setLoadingCloud(false);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      autoPushedThisOpenRef.current = false;
      return;
    }
    setNotice(null);
    setErrorMsg(null);
    setPushProgress(null);
    setChannelMode('checking');
    void refreshCloudStats(true);
  }, [isOpen]);

  if (!isOpen) return null;

  const localChapterCount = novels.reduce((sum, n) => sum + n.chapters.length, 0);
  const channelMeta = describeChannel(channelMode);

  const handlePullFromCloud = async () => {
    setSyncBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const { snapshot, channelMode: resolvedMode } = await fetchWorkspaceUnified(activeUserId);
      setChannelMode(resolvedMode);
      const applied = applyCloudWorkspaceToLocal(snapshot, pullMode, {
        novels,
        glossary,
        isDark,
      });
      onApplyWorkspace(applied);
      setCloudSnapshot(snapshot);
      setNotice(
        pullMode === 'overwrite'
          ? `Đã tải về và ghi đè theo Database (${snapshot.novels.length} truyện, ${snapshot.chapterCount} chương).`
          : `Đã gộp dữ liệu từ Database (${snapshot.novels.length} truyện, ${snapshot.glossary.length} thuật ngữ) vào máy.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Tải dữ liệu từ Database thất bại.');
    } finally {
      setSyncBusy(false);
    }
  };

  const isRlsOrFkHint =
    errorMsg &&
    (errorMsg.toLowerCase().includes('row-level security') ||
      errorMsg.toLowerCase().includes('auth.users') ||
      errorMsg.toLowerCase().includes('user_id_fkey') ||
      errorMsg.toLowerCase().includes('schema.sql') ||
      errorMsg.toLowerCase().includes('shared_schema.sql'));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-[22px] border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] shadow-2xl">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#E3DDD1] dark:border-[#232725] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-5 h-5 text-[#2C5E4F] dark:text-[#5B9A84]" />
            <div>
              <h2 className="font-display text-2xl font-semibold leading-tight">
                Đồng Bộ Đám Mây Supabase
              </h2>
              <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                Tự động lưu toàn bộ truyện, chương &amp; từ điển trực tiếp vào Database không cần đăng nhập
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={syncBusy}
            onClick={onClose}
            aria-label="Đóng cửa sổ"
            className="p-1.5 rounded-md text-[#666058] hover:text-[#1C1917] dark:text-[#9D978E] dark:hover:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {notice && (
            <div className="px-4 py-2.5 text-xs rounded-md border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-[#2C5E4F] dark:text-[#6EE7B7] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="px-4 py-3 text-xs rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 text-[#9A3412] dark:text-[#FCA5A5] space-y-2">
              <div className="flex items-start gap-2 font-medium">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              {isRlsOrFkHint && (
                <div className="pl-6 text-[11px] text-[#57524C] dark:text-[#D5CFC6] leading-relaxed">
                  <strong>Cách xử lý nhanh (chọn 1 trong 2):</strong>
                  <ul className="list-disc pl-4 mt-1 space-y-0.5">
                    <li>
                      Mở Supabase Dashboard → <strong>SQL Editor</strong> và chạy lại nội dung file{' '}
                      <code className="font-mono-code">supabase/shared_schema.sql</code> để mở chế độ đồng bộ không cần đăng nhập.
                    </li>
                    <li>
                      Hoặc thêm Connection String vào biến môi trường{' '}
                      <code className="font-mono-code">DATABASE_URL</code> trên máy chủ để ghi trực tiếp mà không phụ thuộc RLS trình duyệt.
                    </li>
                  </ul>
                </div>
              )}
            </div>
          )}

          {channelMode === 'unconfigured' ? (
            <div className="space-y-4">
              <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#0D0F0E]/60 space-y-2">
                <h3 className="text-sm font-semibold">Chưa kết nối biến môi trường Database</h3>
                <p className="text-xs text-[#57524C] dark:text-[#A8A29B] leading-relaxed">
                  Website đang lưu cục bộ trên trình duyệt. Để lưu toàn bộ truyện lên Database mà không cần đăng nhập, hãy cấu hình:
                </p>
                <ol className="list-decimal pl-5 space-y-1.5 text-xs text-[#57524C] dark:text-[#A8A29B]">
                  <li>
                    Thêm <code className="font-mono-code">VITE_SUPABASE_URL</code> và{' '}
                    <code className="font-mono-code">VITE_SUPABASE_ANON_KEY</code> (và chạy{' '}
                    <code className="font-mono-code">supabase/shared_schema.sql</code> trong SQL Editor).
                  </li>
                  <li>
                    Hoặc thêm thẳng PostgreSQL Connection String vào biến{' '}
                    <code className="font-mono-code">DATABASE_URL</code> trên máy chủ.
                  </li>
                </ol>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Connection Status Summary */}
              <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#0D0F0E]/60 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="inline-flex items-center gap-1.5 text-xs text-[#2C5E4F] dark:text-[#6EE7B7] font-medium">
                    <Database className="w-3.5 h-3.5" />
                    <span>{channelMeta.label}</span>
                  </div>
                  <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                    {channelMeta.detail}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={loadingCloud || syncBusy}
                  onClick={() => void refreshCloudStats(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingCloud ? 'animate-spin' : ''}`} />
                  <span>Kiểm tra lại</span>
                </button>
              </div>

              {/* Active Push Progress */}
              {syncBusy && pushProgress && (
                <div className="p-4 rounded-md border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2 font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
                    <span className="inline-flex items-center gap-2 truncate">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span className="truncate">
                        {pushProgress.stage === 'meta'
                          ? 'Đang lưu từ điển thuật ngữ & thiết lập...'
                          : pushProgress.stage === 'images'
                          ? `Đang xử lý ảnh bìa (${pushProgress.novelIndex}/${pushProgress.totalNovels})...`
                          : pushProgress.stage === 'chapters'
                          ? `Đang lưu chương (${pushProgress.done}/${pushProgress.total}) · ${pushProgress.currentNovelTitle}`
                          : `Đang đồng bộ (${pushProgress.novelIndex}/${pushProgress.totalNovels}): ${pushProgress.currentNovelTitle}`}
                      </span>
                    </span>
                  </div>
                  {pushProgress.total > 0 && (
                    <div className="h-1.5 w-full rounded-full bg-[#E3DDD1] dark:bg-[#232725] overflow-hidden">
                      <div
                        className="h-full bg-[#2C5E4F] dark:bg-[#5B9A84] transition-all duration-200"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round((pushProgress.done / Math.max(1, pushProgress.total)) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Local vs Cloud Overview */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] space-y-1.5">
                  <div className="text-xs text-[#666058] dark:text-[#9D978E]">Trên thiết bị này</div>
                  <div className="font-display text-2xl font-semibold tabular-nums">
                    {novels.length} truyện · {localChapterCount} chương
                  </div>
                  <div className="text-xs text-[#666058] dark:text-[#9D978E] tabular-nums">
                    {glossary.length} thuật ngữ từ điển
                  </div>
                </div>

                <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] space-y-1.5">
                  <div className="text-xs text-[#666058] dark:text-[#9D978E]">Trên Database</div>
                  {loadingCloud ? (
                    <div className="flex items-center gap-2 text-xs py-2 text-[#666058] dark:text-[#9D978E]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Đang tải thống kê...</span>
                    </div>
                  ) : cloudSnapshot ? (
                    <>
                      <div className="font-display text-2xl font-semibold tabular-nums">
                        {cloudSnapshot.novels.length} truyện · {cloudSnapshot.chapterCount} chương
                      </div>
                      <div className="text-xs text-[#666058] dark:text-[#9D978E] tabular-nums">
                        {cloudSnapshot.glossary.length} thuật ngữ từ điển
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-[#666058] dark:text-[#9D978E]">
                      Chưa có dữ liệu trên Database
                    </div>
                  )}
                </div>
              </div>

              {/* Auto-Sync Toggle */}
              <label className="flex items-start gap-2.5 text-xs text-[#57524C] dark:text-[#A8A29B] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoSyncEnabled}
                  onChange={(e) => onToggleAutoSync(e.target.checked)}
                  className="mt-0.5 rounded accent-[#2C5E4F]"
                />
                <span>
                  Tự động đồng bộ ngầm từ điển khi thêm/sửa/xóa và tự động lưu truyện mới khi mở Đồng bộ đám mây
                </span>
              </label>

              {/* Pull & Push Actions */}
              <div className="pt-2 border-t border-[#E3DDD1] dark:border-[#232725] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold">1. Lưu toàn bộ dữ liệu lên Database</div>
                    <p className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                      Đẩy toàn bộ truyện, chương dịch, ảnh bìa và từ điển hiện tại lên PostgreSQL.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={syncBusy || loadingCloud}
                    onClick={() => void runPushToCloud(false)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-50 dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer whitespace-nowrap"
                  >
                    {syncBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="w-3.5 h-3.5" />
                    )}
                    <span>Đồng bộ toàn bộ lên Database</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E3DDD1] dark:border-[#232725]">
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold">2. Tải dữ liệu từ Database về máy</div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#57524C] dark:text-[#A8A29B]">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="cloud-pull-mode"
                          checked={pullMode === 'merge'}
                          onChange={() => setPullMode('merge')}
                          className="accent-[#2C5E4F]"
                        />
                        <span>Gộp thêm truyện &amp; từ điển còn thiếu</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="cloud-pull-mode"
                          checked={pullMode === 'overwrite'}
                          onChange={() => setPullMode('overwrite')}
                          className="accent-[#9A3412]"
                        />
                        <span>Thay thế hoàn toàn theo Database</span>
                      </label>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={syncBusy || loadingCloud}
                    onClick={handlePullFromCloud}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {syncBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudDownload className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                    )}
                    <span>Tải về máy</span>
                  </button>
                </div>
              </div>

              {/* Delta Outbox & Background Job Queue */}
              <div className="pt-3 border-t border-[#E3DDD1] dark:border-[#232725] space-y-3">
                <div className="rounded-lg border border-[#E3DDD1] dark:border-[#232725] bg-[#FAF7F1] dark:bg-[#141715] p-3 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="space-y-0.5 text-xs">
                    <div className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                      Hàng đợi đồng bộ Delta (IndexedDB Outbox)
                    </div>
                    <p className="text-[11px] text-[#666058] dark:text-[#9D978E] tabular-nums">
                      {outboxSnap.pendingCount > 0
                        ? `${outboxSnap.pendingCount} chương thay đổi đang chờ lưu${
                            outboxSnap.failedCount > 0
                              ? ` · ${outboxSnap.failedCount} đang chờ thử lại`
                              : ''
                          }`
                        : 'Tất cả thay đổi gần nhất đã được xác nhận lưu lên Database.'}
                    </p>
                    {outboxSnap.lastError && (
                      <p className="text-[11px] text-[#9A3412] dark:text-[#FDBA74]">
                        {outboxSnap.lastError}
                      </p>
                    )}
                  </div>
                  {onFlushDeltaOutbox && (
                    <button
                      type="button"
                      disabled={deltaBusy || syncBusy || outboxSnap.pendingCount === 0}
                      onClick={() => void handleFlushDeltaNow()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-md border border-[#2C5E4F]/40 bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#86BFA8] hover:bg-[#2C5E4F]/20 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                    >
                      {deltaBusy || outboxSnap.isFlushing ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      <span>Lưu phần thay đổi ngay</span>
                    </button>
                  )}
                </div>

                {jobSummary && (
                  <div className="rounded-lg border border-[#E3DDD1] dark:border-[#232725] bg-[#FAF7F1] dark:bg-[#141715] p-3 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="space-y-0.5 text-xs">
                      <div className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                        Hàng đợi dịch nền (translation_jobs)
                      </div>
                      {jobSummary.schemaMissing ? (
                        <p className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                          Chưa có bảng <code>translation_jobs</code>. Hãy chạy lại file{' '}
                          <code>supabase/shared_schema.sql</code> trong SQL Editor để bật worker nền.
                        </p>
                      ) : (
                        <p className="text-[11px] text-[#666058] dark:text-[#9D978E] tabular-nums">
                          Chờ: {jobSummary.counts.pending} · Đang chạy: {jobSummary.counts.locked} ·
                          Xong: {jobSummary.counts.done} · Lỗi: {jobSummary.counts.failed}
                        </p>
                      )}
                    </div>
                    {!jobSummary.schemaMissing && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          disabled={jobBusy}
                          onClick={() => void handleEnqueueUntranslatedJobs()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                        >
                          <span>Xếp chương chưa dịch</span>
                        </button>
                        {jobSummary.counts.failed > 0 && (
                          <button
                            type="button"
                            disabled={jobBusy}
                            onClick={() => void handleRetryFailedJobs()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-md border border-[#9A3412]/35 text-[#9A3412] dark:text-[#FDBA74] hover:bg-[#9A3412]/10 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                          >
                            <span>Thử lại job lỗi</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
