import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Trash2,
  X,
} from 'lucide-react';
import { isSupabaseConfigured } from '../lib/supabase';
import type { GlossaryEntry, Novel } from '../types/xianxia';
import {
  applyCloudWorkspaceToLocal,
  applyGlossaryDiffPlanUnified,
  applyNovelDiffPlanUnified,
  type CloudWorkspaceSnapshot,
  DEFAULT_WORKSPACE_USER_ID,
  enqueueTranslationJobs,
  fetchTranslationJobQueue,
  fetchWorkspaceUnified,
  getServerSyncCapabilities,
  inspectWorkspaceDiffUnified,
  pushWorkspaceUnified,
  retryFailedTranslationJobs,
  type TranslationJobQueueSummary,
  type WorkspacePushProgress,
} from '../services/supabaseSync';
import {
  buildWorkspaceDiffPlan,
  novelDiffHasChanges,
  type WorkspaceDiffPlan,
} from '../utils/syncDiffPlanner';
import {
  clearAllOutbox,
  clearOutboxChapters,
  getOutboxSnapshot,
  isConflictError,
  type FlushResult,
  type OutboxChapterEntry,
  type OutboxSnapshot,
  removeOutboxChaptersForIds,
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
  onFlushDeltaOutbox?: (options?: {
    forceOverwrite?: boolean;
    skipConflicts?: boolean;
  }) => Promise<FlushResult>;
  onApplyWorkspace: (nextState: {
    novels: Novel[];
    glossary: GlossaryEntry[];
    isDark: boolean;
  }) => void;
}

type ChannelMode = 'checking' | 'postgres' | 'service_role' | 'anon' | 'unconfigured';

function describeChannel(mode: ChannelMode): { label: string; detail: string } {
  switch (mode) {
    case 'postgres':
      return {
        label: 'PostgreSQL Connection String (Máy chủ)',
        detail: 'Hỗ trợ so sánh độ dài chương chính xác & đồng bộ vi sai siêu nhẹ',
      };
    case 'service_role':
      return {
        label: 'Supabase Service Role (Máy chủ)',
        detail: 'Đồng bộ vi sai qua máy chủ không cần đăng nhập Supabase',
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
  const [diffPlan, setDiffPlan] = useState<WorkspaceDiffPlan | null>(null);
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncStatusText, setSyncStatusText] = useState<string | null>(null);
  const [pushProgress, setPushProgress] = useState<WorkspacePushProgress | null>(null);
  const [pullMode, setPullMode] = useState<'merge' | 'overwrite'>('merge');

  const [includeDeletedOnSync, setIncludeDeletedOnSync] = useState(false);
  const [showForceOverwrite, setShowForceOverwrite] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [outboxSnap, setOutboxSnap] = useState<OutboxSnapshot>(() => getOutboxSnapshot());
  const [deltaBusy, setDeltaBusy] = useState(false);
  const [confirmDiscardOutbox, setConfirmDiscardOutbox] = useState(false);
  const [showOutboxDetails, setShowOutboxDetails] = useState(false);
  const [jobSummary, setJobSummary] = useState<TranslationJobQueueSummary | null>(null);
  const [jobBusy, setJobBusy] = useState(false);
  const outboxSectionRef = useRef<HTMLDivElement | null>(null);
  const autoScrolledConflictRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    const unsub = subscribeOutbox(setOutboxSnap);
    return unsub;
  }, [isOpen]);

  const activeUserId = user?.id || DEFAULT_WORKSPACE_USER_ID;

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

  const inspectDiffNow = async () => {
    setLoadingCloud(true);
    setErrorMsg(null);
    try {
      const caps = await getServerSyncCapabilities();
      if (!caps.serverSyncAvailable && !isSupabaseConfigured) {
        setChannelMode('unconfigured');
        setCloudSnapshot(null);
        setDiffPlan(null);
        return;
      }
      setChannelMode(
        caps.serverSyncAvailable
          ? caps.mode === 'postgres'
            ? 'postgres'
            : 'service_role'
          : 'anon'
      );

      // Read-only lightweight metadata diff — NEVER auto-overwrites 100% on open!
      const manifest = await inspectWorkspaceDiffUnified(activeUserId, true);
      const plan = buildWorkspaceDiffPlan(novels, glossary, manifest);
      setDiffPlan(plan);
      setCloudSnapshot(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không kiểm tra được chênh lệch với Database.';
      setErrorMsg(msg);
      setChannelMode(isSupabaseConfigured ? 'anon' : 'checking');
    } finally {
      setLoadingCloud(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setNotice(null);
    setErrorMsg(null);
    setPushProgress(null);
    setSyncStatusText(null);
    setIncludeDeletedOnSync(false);
    setShowForceOverwrite(false);
    setConfirmDiscardOutbox(false);
    setShowOutboxDetails(getOutboxSnapshot().conflictCount > 0 || getOutboxSnapshot().failedCount > 0);
    autoScrolledConflictRef.current = false;
    setChannelMode('checking');
    void inspectDiffNow();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || autoScrolledConflictRef.current) return;
    if (outboxSnap.conflictCount > 0 && outboxSectionRef.current) {
      autoScrolledConflictRef.current = true;
      setShowOutboxDetails(true);
      window.setTimeout(() => {
        outboxSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 120);
    }
  }, [isOpen, outboxSnap.conflictCount]);

  const outboxGroups = useMemo(() => {
    const planByNovelId = new Map((diffPlan?.novels || []).map((p) => [p.localNovelId, p]));
    const groups = new Map<
      string,
      {
        novelId: string;
        title: string;
        entries: OutboxChapterEntry[];
        conflictEntries: OutboxChapterEntry[];
        matchedCloudCount: number;
      }
    >();

    for (const entry of outboxSnap.entries) {
      const novelObj = novels.find((n) => n.id === entry.novelId);
      const title = novelObj?.title || entry.novelTitle || entry.novelId;
      let group = groups.get(entry.novelId);
      if (!group) {
        group = {
          novelId: entry.novelId,
          title,
          entries: [],
          conflictEntries: [],
          matchedCloudCount: 0,
        };
        groups.set(entry.novelId, group);
      }
      group.entries.push(entry);
      const isConflict =
        Boolean(entry.conflictMeta) || (entry.attempts > 0 && isConflictError(entry.lastError));
      if (isConflict) {
        group.conflictEntries.push(entry);
      }
      const novelPlan = planByNovelId.get(entry.novelId);
      if (novelPlan && novelPlan.existsOnCloud) {
        const hasDiff =
          novelPlan.added.some((c) => c.id === entry.chapterId) ||
          novelPlan.modified.some((c) => c.id === entry.chapterId) ||
          novelPlan.conflicts.some((c) => c.id === entry.chapterId) ||
          novelPlan.deleted.some((c) => c.id === entry.chapterId);
        if (!hasDiff) {
          group.matchedCloudCount++;
        }
      }
    }

    return Array.from(groups.values()).map((g) => ({
      ...g,
      entries: [...g.entries].sort((a, b) => a.number - b.number),
      conflictEntries: [...g.conflictEntries].sort((a, b) => a.number - b.number),
    }));
  }, [outboxSnap.entries, novels, diffPlan]);

  if (!isOpen) return null;

  const handleFlushDeltaNow = async (forceOverwrite = false) => {
    if (!onFlushDeltaOutbox) return;
    setDeltaBusy(true);
    setErrorMsg(null);
    setNotice(null);
    setConfirmDiscardOutbox(false);
    try {
      const res = await onFlushDeltaOutbox({ forceOverwrite });
      if (res.failedCount > 0 || res.conflictCount > 0) {
        setShowOutboxDetails(true);
        setErrorMsg(
          res.conflictCount > 0
            ? `Đã xác nhận ${res.syncedCount} chương; còn ${res.conflictCount} chương xung đột nội dung với bản mới hơn trên DB. Bạn có thể chọn "Ghi đè bản máy" hoặc "Xóa mục kẹt".`
            : `Đồng bộ delta gặp lỗi (${res.failedCount} chương vẫn ở hàng đợi): ${
                res.error || 'Lỗi mạng.'
              }`
        );
      } else {
        setNotice(
          res.syncedCount > 0
            ? forceOverwrite
              ? `Đã ghi đè ${res.syncedCount} mục từ máy lên Database và xóa sạch hàng đợi.`
              : `Đã đối chiếu & đồng bộ xong ${res.syncedCount} mục (các chương trùng khớp với DB đã tự động dọn sạch).`
            : 'Không có chương thay đổi nào đang chờ trong hàng đợi.'
        );
        await inspectDiffNow();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Đồng bộ delta thất bại.');
    } finally {
      setDeltaBusy(false);
    }
  };

  const handleDiscardOutbox = async (onlyConflicts: boolean) => {
    setDeltaBusy(true);
    setErrorMsg(null);
    setConfirmDiscardOutbox(false);
    try {
      const removed = onlyConflicts
        ? await clearOutboxChapters({ onlyConflicts: true })
        : await clearAllOutbox();
      setNotice(
        removed > 0
          ? `Đã dọn ${removed} mục kẹt khỏi hàng đợi cục bộ (dữ liệu trên máy và Database vẫn được giữ nguyên).`
          : 'Không có mục nào cần xóa trong hàng đợi.'
      );
      await inspectDiffNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không xóa được hàng đợi.');
    } finally {
      setDeltaBusy(false);
    }
  };

  const handleSmartDiffPush = async () => {
    if (!diffPlan) return;
    setSyncBusy(true);
    setErrorMsg(null);
    setNotice(null);
    const syncStartedAt = Date.now();

    try {
      // 1. Flush only non-conflicting outbox items first so stale conflicts don't stall sync
      if (onFlushDeltaOutbox && outboxSnap.pendingCount > 0) {
        setSyncStatusText('Đang xả hàng đợi thay đổi hợp lệ (outbox)...');
        await onFlushDeltaOutbox({ skipConflicts: true });
      }

      // 2. Apply diff only for novels with actual changes (skip unchanged novels completely)
      let addedTotal = 0;
      let updatedTotal = 0;
      let deletedTotal = 0;
      let novelsTouched = 0;
      const updatedNovelIds = new Set<string>();
      const coverMap = new Map<string, string | null>();

      const changedPlans = diffPlan.novels.filter(
        (p) =>
          !p.existsOnCloud ||
          p.metaChanged ||
          p.added.length > 0 ||
          p.modified.length > 0 ||
          (includeDeletedOnSync && p.deleted.length > 0)
      );

      for (let i = 0; i < changedPlans.length; i++) {
        const plan = changedPlans[i];
        const localNovel = novels.find((n) => n.id === plan.localNovelId);
        if (!localNovel) continue;
        setSyncStatusText(
          `Đang đồng bộ thay đổi (${i + 1}/${changedPlans.length}): ${localNovel.title}...`
        );
        const res = await applyNovelDiffPlanUnified(activeUserId, localNovel, plan, {
          syncMeta: plan.metaChanged,
          syncAdded: true,
          syncModified: true,
          syncDeleted: includeDeletedOnSync,
        });
        // Prune synced chapters from IndexedDB outbox so stale conflict badges clear immediately
        if (res.syncedChapterIds.length > 0) {
          await removeOutboxChaptersForIds(localNovel.id, res.syncedChapterIds, syncStartedAt);
        }
        addedTotal += res.chaptersAdded;
        updatedTotal += res.chaptersUpdated;
        deletedTotal += res.chaptersDeleted;
        novelsTouched++;
        updatedNovelIds.add(localNovel.id);
        if (res.updatedCoverImage !== undefined) {
          coverMap.set(localNovel.id, res.updatedCoverImage);
        }
      }

      // 3. Apply approved glossary diff only
      let gAdded = 0;
      let gMod = 0;
      let gDel = 0;
      if (
        diffPlan.glossary.added.length > 0 ||
        diffPlan.glossary.modified.length > 0 ||
        (includeDeletedOnSync && diffPlan.glossary.deleted.length > 0)
      ) {
        setSyncStatusText('Đang đồng bộ thay đổi từ điển đã duyệt...');
        const gRes = await applyGlossaryDiffPlanUnified(activeUserId, diffPlan.glossary, {
          syncDeleted: includeDeletedOnSync,
        });
        gAdded = gRes.added;
        gMod = gRes.modified;
        gDel = gRes.deleted;
      }

      if (updatedNovelIds.size > 0) {
        const syncedAt = Date.now();
        onApplyWorkspace({
          novels: novels.map((n) => {
            if (!updatedNovelIds.has(n.id)) return n;
            const nextCover = coverMap.get(n.id);
            return {
              ...n,
              ...(nextCover !== undefined ? { coverImage: nextCover || undefined } : {}),
              syncStatus: 'synced' as const,
              lastSyncedAt: syncedAt,
            };
          }),
          glossary,
          isDark,
        });
      }

      const remainingAfter = getOutboxSnapshot();
      const conflictNote =
        remainingAfter.conflictCount > 0
          ? ` (Lưu ý: vẫn còn ${remainingAfter.conflictCount} mục xung đột cũ trong Hàng đợi Delta bên dưới — nhấn "Kiểm tra & xả hàng đợi" để đối chiếu tự động hoặc "Xóa mục kẹt".)`
          : '';
      setNotice(
        `Đã đồng bộ vi sai xong (${novelsTouched} truyện): +${addedTotal} chương mới, ~${updatedTotal} chương sửa${
          deletedTotal > 0 ? `, −${deletedTotal} chương xóa` : ''
        } · Từ điển: +${gAdded} / ~${gMod}${gDel > 0 ? ` / −${gDel}` : ''}.${conflictNote}`
      );
      await inspectDiffNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Đồng bộ thay đổi thất bại.');
    } finally {
      setSyncBusy(false);
      setSyncStatusText(null);
    }
  };

  const runForceOverwriteAll = async () => {
    setSyncBusy(true);
    setErrorMsg(null);
    setNotice(null);
    const startedAt = Date.now();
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
      await clearAllOutbox(startedAt);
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
      setNotice(
        `Đã ghi đè toàn bộ lên Database: ${res.novelsUploaded} truyện, ${res.chaptersUploaded} chương và ${res.glossaryUploaded} thuật ngữ. Đã dọn sạch hàng đợi cũ.`
      );
      setShowForceOverwrite(false);
      await inspectDiffNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ghi đè toàn bộ lên Database thất bại.');
    } finally {
      setSyncBusy(false);
      setPushProgress(null);
    }
  };

  const handlePullFromCloud = async () => {
    setSyncBusy(true);
    setErrorMsg(null);
    setNotice(null);
    const startedAt = Date.now();
    try {
      const { snapshot, channelMode: resolvedMode } = await fetchWorkspaceUnified(activeUserId);
      setChannelMode(resolvedMode);
      const applied = applyCloudWorkspaceToLocal(snapshot, pullMode, {
        novels,
        glossary,
        isDark,
      });
      if (pullMode === 'overwrite') {
        await clearAllOutbox(startedAt);
      } else {
        const normText = (v?: string | null) => (v || '').replace(/\r\n/g, '\n').trim();
        const curSnap = getOutboxSnapshot();
        const matchedIdsByNovel = new Map<string, string[]>();
        for (const e of curSnap.entries) {
          const cloudNovel = snapshot.novels.find((n) => n.id === e.novelId);
          const cloudCh = cloudNovel?.chapters.find((c) => c.id === e.chapterId);
          if (!cloudCh) continue;
          const transOk =
            e.fields === 'raw' || normText(cloudCh.translatedText) === normText(e.translatedText);
          const rawOk = e.fields === 'translated' || normText(cloudCh.rawText) === normText(e.rawText);
          if (transOk && rawOk) {
            const list = matchedIdsByNovel.get(e.novelId) || [];
            list.push(e.chapterId);
            matchedIdsByNovel.set(e.novelId, list);
          }
        }
        for (const [nId, chIds] of matchedIdsByNovel.entries()) {
          await removeOutboxChaptersForIds(nId, chIds, startedAt);
        }
      }
      onApplyWorkspace(applied);
      setCloudSnapshot(snapshot);
      setNotice(
        pullMode === 'overwrite'
          ? `Đã tải về và ghi đè theo Database (${snapshot.novels.length} truyện, ${snapshot.chapterCount} chương). Đã dọn hàng đợi cục bộ cũ.`
          : `Đã gộp dữ liệu từ Database (${snapshot.novels.length} truyện, ${snapshot.glossary.length} thuật ngữ) vào máy.`
      );
      await inspectDiffNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Tải dữ liệu từ Database thất bại.');
    } finally {
      setSyncBusy(false);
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

  const channelMeta = describeChannel(channelMode);
  const changedNovels = diffPlan ? diffPlan.novels.filter(novelDiffHasChanges) : [];
  const unchangedNovelsCount = diffPlan ? diffPlan.novels.length - changedNovels.length : 0;
  const glossaryChangesCount = diffPlan
    ? diffPlan.glossary.added.length +
      diffPlan.glossary.modified.length +
      (includeDeletedOnSync ? diffPlan.glossary.deleted.length : 0)
    : 0;
  const hasSyncableDiff = diffPlan
    ? diffPlan.totalAdded > 0 ||
      diffPlan.totalModified > 0 ||
      changedNovels.some((p) => !p.existsOnCloud || p.metaChanged) ||
      (includeDeletedOnSync && diffPlan.totalDeleted > 0) ||
      glossaryChangesCount > 0
    : false;
  const totalDeleteCount = diffPlan
    ? diffPlan.totalDeleted + diffPlan.glossary.deleted.length
    : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-[22px] border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[var(--line)] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-5 h-5 text-[var(--accent-text)]" />
            <div>
              <h2 className="font-display text-2xl font-semibold leading-tight">
                Đồng Bộ Đám Mây Supabase
              </h2>
              <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                Đối chiếu chênh lệch trước khi gửi — không còn tự ghi đè 100% khi mở cửa sổ
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={syncBusy}
            onClick={onClose}
            aria-label="Đóng cửa sổ"
            className="p-1.5 rounded-md text-[#666058] hover:text-[#1C1917] dark:text-[#9D978E] dark:hover:text-[#EAE6DF] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {notice && (
            <div className="px-4 py-2.5 text-xs rounded-md border border-[var(--accent)]/30 bg-[var(--accent)]/5 text-[var(--accent-text)] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="px-4 py-3 text-xs rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 text-[var(--bad)] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {channelMode === 'unconfigured' ? (
            <div className="p-4 rounded-md border border-[var(--line)] bg-[#F5F1E8]/70  text-xs text-[var(--muted)]">
              Website đang lưu cục bộ trên trình duyệt. Thêm <code>VITE_SUPABASE_URL</code> &amp;{' '}
              <code>VITE_SUPABASE_ANON_KEY</code> (hoặc <code>DATABASE_URL</code>) để bật đồng bộ.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Connection Bar */}
              <div className="p-3.5 rounded-md border border-[var(--line)] bg-[#F5F1E8]/70  flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="inline-flex items-center gap-1.5 text-xs text-[var(--accent-text)] font-medium">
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
                  onClick={() => void inspectDiffNow()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border border-[var(--line-2)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingCloud ? 'animate-spin' : ''}`} />
                  <span>So sánh lại</span>
                </button>
              </div>

              {/* Active Progress */}
              {syncBusy && (syncStatusText || pushProgress) && (
                <div className="p-3.5 rounded-md border border-[var(--accent)]/30 bg-[var(--accent)]/5 text-xs text-[var(--accent-text)] flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">
                    {syncStatusText ||
                      `Đang ghi đè (${pushProgress?.novelIndex}/${pushProgress?.totalNovels}): ${pushProgress?.currentNovelTitle}`}
                  </span>
                </div>
              )}

              {/* Workspace Diff Overview */}
              <div className="rounded-lg border border-[var(--line)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold">1. Chỉ đồng bộ thay đổi (Khuyên dùng)</div>
                  {diffPlan && (
                    <span className="text-[11px] text-[#666058] dark:text-[#9D978E] tabular-nums">
                      +{diffPlan.totalAdded} mới · ~{diffPlan.totalModified} sửa · −{diffPlan.totalDeleted} xóa · {diffPlan.totalUnchanged} không đổi
                    </span>
                  )}
                </div>

                {loadingCloud ? (
                  <div className="flex items-center gap-2 text-xs text-[#666058] dark:text-[#9D978E] py-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2C5E4F]" />
                    <span>Đang đối chiếu metadata giữa máy và Database...</span>
                  </div>
                ) : diffPlan ? (
                  <div className="space-y-2.5 text-xs">
                    {changedNovels.length === 0 &&
                    diffPlan.glossary.added.length === 0 &&
                    diffPlan.glossary.modified.length === 0 &&
                    diffPlan.glossary.deleted.length === 0 ? (
                      <div className="text-[var(--accent-text)]">
                        Tất cả {diffPlan.novels.length} truyện và từ điển đã duyệt đều đã khớp hoàn toàn với Database.
                      </div>
                    ) : (
                      <div className="max-h-44 overflow-y-auto rounded-md border border-[var(--line)] divide-y divide-[#E3DDD1] dark:divide-[#232725]">
                        {changedNovels.map((p) => (
                          <div key={p.localNovelId} className="px-3 py-2 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="font-medium truncate">{p.title}</div>
                              <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                                {!p.existsOnCloud
                                  ? 'Truyện mới trên máy'
                                  : p.metaChanged
                                  ? `Đổi: ${p.metaChangedFields.join(', ')}`
                                  : 'Cập nhật chương'}
                              </div>
                            </div>
                            <div className="shrink-0 text-[11px] tabular-nums flex items-center gap-2">
                              {p.added.length > 0 && (
                                <span className="text-[var(--accent-text)]">+{p.added.length}</span>
                              )}
                              {p.modified.length > 0 && (
                                <span className="text-[#B45309] dark:text-[#FBBF24]">~{p.modified.length}</span>
                              )}
                              {p.deleted.length > 0 && (
                                <span className="text-[var(--bad)]">−{p.deleted.length}</span>
                              )}
                              {p.conflicts.length > 0 && (
                                <span className="text-[#92400E] dark:text-[#FCD34D]">!{p.conflicts.length}</span>
                              )}
                            </div>
                          </div>
                        ))}
                        {(diffPlan.glossary.added.length > 0 ||
                          diffPlan.glossary.modified.length > 0 ||
                          diffPlan.glossary.deleted.length > 0) && (
                          <div className="px-3 py-2 flex items-center justify-between gap-3 bg-[#FAF7F1] ">
                            <span className="font-medium">Từ điển thuật ngữ (đã duyệt)</span>
                            <span className="text-[11px] tabular-nums flex items-center gap-2">
                              {diffPlan.glossary.added.length > 0 && (
                                <span className="text-[var(--accent-text)]">
                                  +{diffPlan.glossary.added.length}
                                </span>
                              )}
                              {diffPlan.glossary.modified.length > 0 && (
                                <span className="text-[#B45309] dark:text-[#FBBF24]">
                                  ~{diffPlan.glossary.modified.length}
                                </span>
                              )}
                              {diffPlan.glossary.deleted.length > 0 && (
                                <span className="text-[var(--bad)]">
                                  −{diffPlan.glossary.deleted.length}
                                </span>
                              )}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {unchangedNovelsCount > 0 && changedNovels.length > 0 && (
                      <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                        Bỏ qua {unchangedNovelsCount} truyện không có thay đổi (0 dữ liệu gửi đi).
                      </div>
                    )}

                    {diffPlan.cloudOnlyNovels.length > 0 && (
                      <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                        Lưu ý: Có {diffPlan.cloudOnlyNovels.length} truyện chỉ đang nằm trên DB (sẽ được giữ nguyên an toàn).
                      </div>
                    )}

                    {diffPlan.totalConflicts > 0 && (
                      <div className="text-[11px] text-[#92400E] dark:text-[#FCD34D]">
                        Có {diffPlan.totalConflicts} chương xung đột (bản DB mới hơn) — mở đồng bộ riêng từng truyện để chọn giữ bản nào.
                      </div>
                    )}

                    {totalDeleteCount > 0 && (
                      <label className="flex items-center gap-2 text-[11px] text-[var(--bad)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={includeDeletedOnSync}
                          onChange={(e) => setIncludeDeletedOnSync(e.target.checked)}
                          className="accent-[#9A3412]"
                        />
                        <span>
                          Đồng thời xóa {diffPlan.totalDeleted} chương và {diffPlan.glossary.deleted.length} thuật ngữ đã bị xóa khỏi máy
                        </span>
                      </label>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        disabled={syncBusy}
                        onClick={() => setShowForceOverwrite((v) => !v)}
                        className="text-[11px] text-[#666058] dark:text-[#9D978E] hover:underline cursor-pointer"
                      >
                        {showForceOverwrite ? 'Ẩn ghi đè toàn bộ' : 'Tùy chọn nâng cao: Ghi đè 100%'}
                      </button>

                      <button
                        type="button"
                        disabled={syncBusy || loadingCloud || !hasSyncableDiff}
                        onClick={() => void handleSmartDiffPush()}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-45 dark:bg-[#5B9A84]  cursor-pointer whitespace-nowrap"
                      >
                        {syncBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CloudUpload className="w-3.5 h-3.5" />
                        )}
                        <span>Đồng bộ thay đổi</span>
                      </button>
                    </div>

                    {showForceOverwrite && (
                      <div className="p-3 rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-[var(--bad)]">
                          Cảnh báo: sẽ đẩy lại 100% {novels.length} truyện, toàn bộ chương và từ điển.
                        </span>
                        <button
                          type="button"
                          disabled={syncBusy}
                          onClick={() => void runForceOverwriteAll()}
                          className="px-3 py-1.5 rounded-md bg-[#9A3412] text-white font-medium hover:bg-[#7C2D12] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                        >
                          Xác nhận ghi đè 100%
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              {/* Auto-Sync Toggle */}
              <label className="flex items-start gap-2.5 text-xs text-[var(--muted)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoSyncEnabled}
                  onChange={(e) => onToggleAutoSync(e.target.checked)}
                  className="mt-0.5 rounded accent-[var(--accent)]"
                />
                <span>Tự động đồng bộ ngầm delta (chương vừa dịch/sửa và từ điển đã duyệt)</span>
              </label>

              {/* Pull From Cloud */}
              <div className="pt-3 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold">2. Tải dữ liệu từ Database về máy</div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted)]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="cloud-pull-mode"
                        checked={pullMode === 'merge'}
                        onChange={() => setPullMode('merge')}
                        className="accent-[var(--accent)]"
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
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md border border-[var(--line-2)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {syncBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                  )}
                  <span>Tải về máy</span>
                </button>
              </div>

              {cloudSnapshot && (
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E] tabular-nums">
                  Lần tải gần nhất: {cloudSnapshot.novels.length} truyện · {cloudSnapshot.chapterCount} chương · {cloudSnapshot.glossary.length} thuật ngữ.
                </div>
              )}

              {/* Delta Outbox & Background Job Queue */}
              <div className="pt-3 border-t border-[var(--line)] space-y-3">
                <div
                  ref={outboxSectionRef}
                  className={`rounded-lg border p-3.5 space-y-3 transition-colors ${
                    outboxSnap.conflictCount > 0
                      ? 'border-amber-500/45 bg-amber-500/8'
                      : outboxSnap.failedCount > 0
                      ? 'border-[var(--bad)]/40 bg-[var(--bad)]/5'
                      : 'border-[var(--line)] bg-[#FAF7F1] dark:bg-[var(--card-2)]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="space-y-1 text-xs min-w-0 flex-1">
                      <div className="font-semibold text-[var(--ink)] flex items-center gap-1.5 flex-wrap">
                        {outboxSnap.conflictCount > 0 && (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0" />
                        )}
                        <span>Hàng đợi đồng bộ Delta (IndexedDB Outbox)</span>
                      </div>
                      <p className="text-[11px] text-[#666058] dark:text-[#9D978E] tabular-nums">
                        {outboxSnap.pendingCount > 0 ? (
                          <>
                            {outboxSnap.pendingCount} mục thay đổi đang chờ lưu
                            {outboxSnap.conflictCount > 0 && (
                              <span className="text-amber-800 dark:text-amber-200 font-semibold">
                                {' '}· {outboxSnap.conflictCount} xung đột phiên bản
                              </span>
                            )}
                            {outboxSnap.failedCount > 0 && (
                              <span className="text-[var(--bad)] font-semibold">
                                {' '}· {outboxSnap.failedCount} đang chờ thử lại
                              </span>
                            )}
                          </>
                        ) : (
                          'Tất cả thay đổi gần nhất đã được xác nhận lưu lên Database.'
                        )}
                      </p>
                      {outboxSnap.lastError && (
                        <p className="text-[11px] text-[#9A3412] dark:text-[#FDBA74]">
                          {outboxSnap.lastError}
                        </p>
                      )}
                    </div>

                    {outboxSnap.pendingCount > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        {onFlushDeltaOutbox && (
                          <button
                            type="button"
                            disabled={deltaBusy || syncBusy}
                            onClick={() => void handleFlushDeltaNow(false)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 text-[var(--accent-text)] hover:bg-[var(--accent)]/20 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                          >
                            {deltaBusy || outboxSnap.isFlushing ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3 h-3" />
                            )}
                            <span>
                              {outboxSnap.conflictCount > 0
                                ? 'Kiểm tra & xả hàng đợi'
                                : 'Xả hàng đợi ngay'}
                            </span>
                          </button>
                        )}
                        {onFlushDeltaOutbox && outboxSnap.conflictCount > 0 && (
                          <button
                            type="button"
                            disabled={deltaBusy || syncBusy}
                            onClick={() => void handleFlushDeltaNow(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-md bg-amber-700 text-white hover:bg-amber-800 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                          >
                            <CloudUpload className="w-3 h-3" />
                            <span>Ghi đè bản máy</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={deltaBusy || syncBusy}
                          onClick={() => setConfirmDiscardOutbox((v) => !v)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--bad)] hover:border-[var(--bad)]/40 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{outboxSnap.conflictCount > 0 ? 'Xóa mục kẹt' : 'Xóa hàng đợi'}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {confirmDiscardOutbox && outboxSnap.pendingCount > 0 && (
                    <div className="p-2.5 rounded-md border border-[var(--bad)]/35 bg-[var(--bad)]/5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-[var(--bad)]">
                        Chỉ xóa các mục chờ trong trình duyệt (không xóa truyện trên máy hoặc Database).
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmDiscardOutbox(false)}
                          className="px-2.5 py-1 rounded-md border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={deltaBusy}
                          onClick={() =>
                            void handleDiscardOutbox(outboxSnap.conflictCount > 0)
                          }
                          className="px-2.5 py-1 rounded-md bg-[var(--bad)] text-white font-medium hover:opacity-90 cursor-pointer"
                        >
                          {outboxSnap.conflictCount > 0
                            ? `Xác nhận xóa ${outboxSnap.conflictCount} xung đột`
                            : `Xác nhận xóa ${outboxSnap.pendingCount} mục`}
                        </button>
                      </div>
                    </div>
                  )}

                  {outboxGroups.length > 0 && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setShowOutboxDetails((v) => !v)}
                        className="text-[11px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                      >
                        {showOutboxDetails
                          ? 'Ẩn chi tiết hàng đợi'
                          : `Xem chi tiết ${outboxSnap.entries.length} chương theo truyện`}
                      </button>

                      {showOutboxDetails && (
                        <div className="max-h-48 overflow-y-auto rounded-md border border-[var(--line)] bg-[var(--card)] divide-y divide-[var(--line)]">
                          {outboxGroups.map((g) => {
                            const sampleNums = g.entries
                              .slice(0, 12)
                              .map((e) => `Ch.${e.number}`)
                              .join(', ');
                            const moreCount = Math.max(0, g.entries.length - 12);
                            const sampleConflict = g.conflictEntries.find((e) => e.conflictMeta)?.conflictMeta;
                            return (
                              <div key={g.novelId} className="px-3 py-2 space-y-1 text-[11px]">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-[var(--ink)] truncate">
                                    {g.title}
                                  </span>
                                  <span className="shrink-0 tabular-nums text-[var(--muted)]">
                                    {g.conflictEntries.length > 0 ? (
                                      <span className="text-amber-800 dark:text-amber-200 font-medium">
                                        {g.conflictEntries.length}/{g.entries.length} xung đột
                                      </span>
                                    ) : (
                                      `${g.entries.length} chương`
                                    )}
                                  </span>
                                </div>
                                <div className="text-[var(--muted)] tabular-nums break-words">
                                  {sampleNums}
                                  {moreCount > 0 ? ` … (+${moreCount} chương)` : ''}
                                </div>
                                {sampleConflict && (
                                  <div className="text-amber-800 dark:text-amber-200 tabular-nums">
                                    Ví dụ khác biệt: máy {sampleConflict.localLen} ký tự · DB{' '}
                                    {sampleConflict.cloudLen} ký tự
                                  </div>
                                )}
                                {g.matchedCloudCount > 0 && (
                                  <div className="text-[var(--accent-text)]">
                                    Có {g.matchedCloudCount}/{g.entries.length} chương trùng độ dài &amp; tiêu đề với DB — nhấn &quot;Kiểm tra &amp; xả hàng đợi&quot; để tự dọn các mục trùng khớp.
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {jobSummary && (
                  <div className="rounded-lg border border-[var(--line)] bg-[#FAF7F1]  p-3 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="space-y-0.5 text-xs">
                      <div className="font-semibold text-[var(--ink)]">
                        Hàng đợi dịch nền (translation_jobs)
                      </div>
                      {jobSummary.schemaMissing ? (
                        <p className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                          Chưa có bảng <code>translation_jobs</code>.
                        </p>
                      ) : (
                        <p className="text-[11px] text-[#666058] dark:text-[#9D978E] tabular-nums">
                          Chờ: {jobSummary.counts.pending} · Đang chạy: {jobSummary.counts.locked} · Xong: {jobSummary.counts.done} · Lỗi: {jobSummary.counts.failed}
                        </p>
                      )}
                    </div>
                    {!jobSummary.schemaMissing && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          disabled={jobBusy}
                          onClick={() => void handleEnqueueUntranslatedJobs()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-md border border-[var(--line-2)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer whitespace-nowrap"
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
