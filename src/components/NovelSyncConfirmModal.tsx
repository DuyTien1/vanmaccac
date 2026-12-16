import React, { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Database,
  Loader2,
  LogIn,
  RefreshCw,
  X,
} from 'lucide-react';
import { isSupabaseConfigured } from '../lib/supabase';
import type { Novel } from '../types/xianxia';
import {
  checkServerNovelSyncAvailable,
  type CleanOverwriteProgress,
  type CleanOverwriteResult,
  type CloudNovelMatchInfo,
  inspectNovelOnCloud,
  inspectNovelViaAdminServer,
  overwriteNovelOnCloud,
  overwriteNovelViaAdminServer,
} from '../services/supabaseSync';

interface NovelSyncConfirmModalProps {
  isOpen: boolean;
  novel: Novel | null;
  supabaseUser: User | null;
  onClose: () => void;
  onOpenCloudSync: () => void;
  onSynced: (localNovelId: string, result: CleanOverwriteResult) => void;
}

type SyncChannelMode = 'checking' | 'client' | 'server' | 'needs_auth' | 'unconfigured';

function getStatusLabel(novel: Novel): { text: string; toneClass: string } {
  if (novel.syncStatus === 'local_only') {
    return {
      text: 'Chỉ ở máy',
      toneClass: 'text-[#9A3412] dark:text-[#E07A5F]',
    };
  }
  if (novel.syncStatus === 'dirty') {
    return {
      text: 'Chưa đồng bộ thay đổi',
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
  onOpenCloudSync,
  onSynced,
}) => {
  const [channelMode, setChannelMode] = useState<SyncChannelMode>('checking');
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectInfo, setInspectInfo] = useState<CloudNovelMatchInfo | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [progress, setProgress] = useState<CleanOverwriteProgress | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<CleanOverwriteResult | null>(null);

  const runInspect = async (mode: 'client' | 'server', targetNovel: Novel) => {
    setInspectLoading(true);
    setInspectError(null);
    setInspectInfo(null);
    try {
      const info =
        mode === 'client' && supabaseUser
          ? await inspectNovelOnCloud(supabaseUser.id, targetNovel)
          : await inspectNovelViaAdminServer(targetNovel);
      setInspectInfo(info);
    } catch (err) {
      setInspectError(
        err instanceof Error ? err.message : 'Không kiểm tra được trạng thái trên database.'
      );
    } finally {
      setInspectLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !novel) return;
    let active = true;

    setSyncing(false);
    setProgress(null);
    setSyncError(null);
    setSyncResult(null);
    setInspectInfo(null);
    setInspectError(null);

    if (!isSupabaseConfigured) {
      setChannelMode('unconfigured');
      return;
    }

    if (supabaseUser) {
      setChannelMode('client');
      void runInspect('client', novel);
      return;
    }

    setChannelMode('checking');
    void checkServerNovelSyncAvailable().then((serverReady) => {
      if (!active) return;
      if (serverReady) {
        setChannelMode('server');
        void runInspect('server', novel);
      } else {
        setChannelMode('needs_auth');
      }
    });

    return () => {
      active = false;
    };
  }, [isOpen, novel?.id, supabaseUser?.id]);

  if (!isOpen || !novel) return null;

  const translatedCount = novel.chapters.filter((c) => c.translatedText.trim().length > 0).length;
  const untranslatedCount = novel.chapters.length - translatedCount;
  const statusMeta = getStatusLabel(novel);

  const handleConfirmSync = async () => {
    if (channelMode !== 'client' && channelMode !== 'server') return;
    setSyncing(true);
    setSyncError(null);
    setSyncResult(null);
    setProgress({ stage: 'novel', done: 0, total: 1 });

    try {
      const result =
        channelMode === 'client' && supabaseUser
          ? await overwriteNovelOnCloud(supabaseUser.id, novel, {
              targetCloudNovelId: inspectInfo?.cloudNovelId,
              onProgress: setProgress,
            })
          : await overwriteNovelViaAdminServer(novel, {
              targetCloudNovelId: inspectInfo?.cloudNovelId,
              targetOwnerUserId: inspectInfo?.cloudOwnerUserId,
              onProgress: setProgress,
            });

      setSyncResult(result);
      onSynced(novel.id, result);
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : 'Đồng bộ truyện lên Supabase thất bại.'
      );
    } finally {
      setSyncing(false);
    }
  };

  const progressPercent =
    progress && progress.stage === 'chapters' && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : progress?.stage === 'cleanup'
      ? 14
      : progress?.stage === 'novel'
      ? 8
      : progress?.stage === 'images'
      ? 4
      : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-lg border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E3DDD1] dark:border-[#232725] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <CloudUpload className="w-5 h-5 text-[#2C5E4F] dark:text-[#5B9A84]" />
            <div>
              <h2 className="font-display text-2xl font-semibold leading-tight">
                Đồng Bộ Truyện Lên Database
              </h2>
              <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                Lưu toàn bộ bản hiện tại trên máy lên Supabase và ghi đè bản cũ nếu đã tồn tại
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

        <div className="p-6 space-y-5">
          {/* Local Summary */}
          <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#0D0F0E]/60 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#666058] dark:text-[#9D978E]">Bản đang giữ trên máy</span>
              <span className={`font-medium ${statusMeta.toneClass}`}>{statusMeta.text}</span>
            </div>

            <div className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] leading-snug">
              {novel.title}
              {novel.chineseTitle ? (
                <span className="ml-2 text-sm font-normal text-[#78716C] dark:text-[#8C867E]">
                  {novel.chineseTitle}
                </span>
              ) : null}
            </div>

            <div className="grid grid-cols-3 gap-3 pt-1 text-xs tabular-nums">
              <div className="p-2.5 rounded border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715]">
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Tổng số chương</div>
                <div className="font-display text-lg font-semibold mt-0.5">
                  {novel.chapters.length}
                </div>
              </div>
              <div className="p-2.5 rounded border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715]">
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Đã dịch</div>
                <div className="font-display text-lg font-semibold text-[#2C5E4F] dark:text-[#5B9A84] mt-0.5">
                  {translatedCount}
                </div>
              </div>
              <div className="p-2.5 rounded border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715]">
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Chưa dịch</div>
                <div className="font-display text-lg font-semibold mt-0.5">
                  {untranslatedCount}
                </div>
              </div>
            </div>
          </div>

          {/* Auth / Channel Check */}
          {channelMode === 'unconfigured' && (
            <div className="p-4 rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#FCA5A5] space-y-1.5">
              <div className="font-semibold">Chưa cấu hình biến môi trường Supabase</div>
              <p>
                Vui lòng thêm <code className="font-mono-code">VITE_SUPABASE_URL</code> và{' '}
                <code className="font-mono-code">VITE_SUPABASE_ANON_KEY</code> để đồng bộ truyện lên database.
              </p>
            </div>
          )}

          {channelMode === 'checking' && (
            <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] flex items-center gap-2.5 text-xs text-[#666058] dark:text-[#9D978E]">
              <Loader2 className="w-4 h-4 animate-spin text-[#2C5E4F] dark:text-[#5B9A84]" />
              <span>Đang kiểm tra kết nối Supabase...</span>
            </div>
          )}

          {channelMode === 'needs_auth' && (
            <div className="p-4 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#F5F1E8]/60 dark:bg-[#0D0F0E]/60 space-y-3">
              <div className="flex items-start gap-2.5">
                <Database className="w-4 h-4 text-[#9A3412] dark:text-[#E07A5F] shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                    Cần đăng nhập tài khoản Supabase để ghi dữ liệu
                  </div>
                  <p className="text-[#57524C] dark:text-[#A8A29B] leading-relaxed">
                    Tiến độ truyện của bạn vẫn đang được tự động lưu an toàn trong trình duyệt. Để đẩy bộ truyện này lên bảng Supabase, hãy đăng nhập tài khoản ở mục Đám mây (hoặc cấu hình{' '}
                    <code className="font-mono-code">SUPABASE_SERVICE_ROLE_KEY</code> trên máy chủ).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCloudSync();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Mở đăng nhập Supabase</span>
              </button>
            </div>
          )}

          {/* Database Inspection Card */}
          {(channelMode === 'client' || channelMode === 'server') && !syncResult && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">
                  Đối chiếu bản trên Supabase
                  {channelMode === 'client' && supabaseUser?.email
                    ? ` (${supabaseUser.email})`
                    : ' (Quyền Admin máy chủ)'}
                </span>
                <button
                  type="button"
                  disabled={inspectLoading || syncing}
                  onClick={() => void runInspect(channelMode, novel)}
                  className="inline-flex items-center gap-1 text-[#2C5E4F] dark:text-[#5B9A84] hover:underline disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-3 h-3 ${inspectLoading ? 'animate-spin' : ''}`} />
                  <span>Kiểm tra lại</span>
                </button>
              </div>

              {inspectLoading ? (
                <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] flex items-center gap-2.5 text-xs text-[#666058] dark:text-[#9D978E]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#2C5E4F] dark:text-[#5B9A84]" />
                  <span>Đang kiểm tra truyện trùng trên Supabase...</span>
                </div>
              ) : inspectError ? (
                <div className="p-4 rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#FCA5A5]">
                  {inspectError}
                </div>
              ) : inspectInfo?.exists ? (
                <div className="p-4 rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 space-y-2 text-xs">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-[#9A3412] dark:text-[#E07A5F] shrink-0 mt-0.5" />
                    <div className="space-y-1.5">
                      <div className="font-semibold text-[#9A3412] dark:text-[#E07A5F]">
                        Phát hiện bản cũ trên Database — Sẽ ghi đè sạch
                      </div>
                      <p className="text-[#57524C] dark:text-[#D5CFC6] leading-relaxed">
                        Trên database đang có bản cũ{' '}
                        <strong className="text-[#1C1917] dark:text-[#EAE6DF]">
                          &ldquo;{inspectInfo.cloudTitle}&rdquo;
                        </strong>{' '}
                        gồm{' '}
                        <strong className="tabular-nums text-[#1C1917] dark:text-[#EAE6DF]">
                          {inspectInfo.cloudChapterCount ?? 0} chương
                        </strong>{' '}
                        (khớp theo{' '}
                        {inspectInfo.matchedBy === 'id'
                          ? 'mã truyện'
                          : inspectInfo.matchedBy === 'slug'
                          ? 'slug'
                          : 'tên truyện'}
                        ).
                      </p>
                      <p className="text-[#666058] dark:text-[#9D978E] leading-relaxed">
                        Khi xác nhận, toàn bộ thông tin và{' '}
                        <strong className="tabular-nums">{novel.chapters.length} chương</strong> trên máy sẽ ghi đè lên bản cũ đó; các chương dư thừa đã xóa trên máy cũng sẽ được xóa khỏi database.
                      </p>
                    </div>
                  </div>
                </div>
              ) : inspectInfo ? (
                <div className="p-4 rounded-md border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 space-y-1.5 text-xs">
                  <div className="flex items-start gap-2.5">
                    <Database className="w-4 h-4 text-[#2C5E4F] dark:text-[#5B9A84] shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="font-semibold text-[#2C5E4F] dark:text-[#5B9A84]">
                        Chưa có bản cũ trên Database
                      </div>
                      <p className="text-[#57524C] dark:text-[#D5CFC6] leading-relaxed">
                        Hệ thống sẽ tạo mới đầu truyện và đẩy toàn bộ{' '}
                        <strong className="tabular-nums">{novel.chapters.length} chương</strong> lên Supabase.
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* Sync Progress */}
          {syncing && progress && (
            <div className="p-4 rounded-md border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>
                    {progress.stage === 'images'
                      ? `Đang tải ảnh bìa & album lên Supabase Storage (${progress.done}/${progress.total})...`
                      : progress.stage === 'novel'
                      ? 'Đang cập nhật thông tin bộ truyện...'
                      : progress.stage === 'cleanup'
                      ? 'Đang dọn dẹp các chương cũ không còn trên máy...'
                      : `Đang đẩy chương ${progress.done}/${progress.total}...`}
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

          {/* Error */}
          {syncError && (
            <div className="px-4 py-3 text-xs rounded-md border border-[#9A3412]/35 bg-[#9A3412]/5 text-[#9A3412] dark:text-[#FCA5A5]">
              {syncError}
            </div>
          )}

          {/* Success */}
          {syncResult && (
            <div className="p-4 rounded-md border border-[#2C5E4F]/35 bg-[#2C5E4F]/8 space-y-1.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#2C5E4F] dark:text-[#6EE7B7]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Đồng bộ truyện lên Supabase thành công</span>
              </div>
              <p className="text-[#57524C] dark:text-[#D5CFC6] tabular-nums">
                Đã ghi đè hoàn chỉnh <strong>{syncResult.chaptersUploaded} chương</strong> lên database
                {syncResult.chaptersDeleted > 0
                  ? ` và dọn ${syncResult.chaptersDeleted} chương thừa cũ.`
                  : '.'}
              </p>
            </div>
          )}

          {/* Footer Buttons */}
          <div className="pt-2 border-t border-[#E3DDD1] dark:border-[#232725] flex flex-wrap items-center justify-end gap-2.5">
            {syncResult ? (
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
                    disabled={syncing || inspectLoading}
                    onClick={handleConfirmSync}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-45 dark:bg-[#5B9A84] dark:text-[#0D0F0E] dark:hover:bg-[#6DAE97] cursor-pointer whitespace-nowrap"
                  >
                    {syncing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {inspectInfo?.exists
                        ? 'Xác nhận đồng bộ & ghi đè'
                        : 'Xác nhận đẩy lên Database'}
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
