import React, { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  Cloud,
  CloudDownload,
  CloudUpload,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  X,
} from 'lucide-react';
import { isSupabaseConfigured } from '../lib/supabase';
import type { GlossaryEntry, Novel } from '../types/xianxia';
import {
  applyCloudWorkspaceToLocal,
  type CloudWorkspaceSnapshot,
  fetchCloudWorkspace,
  pushEntireWorkspaceToCloud,
  sendMagicLinkEmail,
  signInWithEmailPassword,
  signInWithGoogleOAuth,
  signOutSupabase,
  signUpWithEmailPassword,
} from '../services/supabaseSync';

interface CloudSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  autoSyncEnabled: boolean;
  onToggleAutoSync: (enabled: boolean) => void;
  novels: Novel[];
  glossary: GlossaryEntry[];
  isDark: boolean;
  onApplyWorkspace: (nextState: {
    novels: Novel[];
    glossary: GlossaryEntry[];
    isDark: boolean;
  }) => void;
}

type AuthMode = 'signin' | 'signup' | 'magic';

export const CloudSyncModal: React.FC<CloudSyncModalProps> = ({
  isOpen,
  onClose,
  user,
  autoSyncEnabled,
  onToggleAutoSync,
  novels,
  glossary,
  isDark,
  onApplyWorkspace,
}) => {
  const [authMode, setAuthMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [cloudSnapshot, setCloudSnapshot] = useState<CloudWorkspaceSnapshot | null>(null);
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [pullMode, setPullMode] = useState<'merge' | 'overwrite'>('merge');

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshCloudStats = async (targetUser: User) => {
    setLoadingCloud(true);
    setErrorMsg(null);
    try {
      const snap = await fetchCloudWorkspace(targetUser.id);
      setCloudSnapshot(snap);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được dữ liệu từ Supabase.');
    } finally {
      setLoadingCloud(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setNotice(null);
    setErrorMsg(null);
    if (user && isSupabaseConfigured) {
      void refreshCloudStats(user);
    } else {
      setCloudSnapshot(null);
    }
  }, [isOpen, user?.id]);

  if (!isOpen) return null;

  const localChapterCount = novels.reduce((sum, n) => sum + n.chapters.length, 0);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setErrorMsg('Vui lòng nhập địa chỉ email.');
      return;
    }
    setAuthBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      if (authMode === 'magic') {
        await sendMagicLinkEmail(email);
        setNotice(`Đã gửi liên kết đăng nhập tới ${email.trim()}. Hãy kiểm tra hộp thư.`);
      } else if (authMode === 'signup') {
        if (password.length < 6) {
          throw new Error('Mật khẩu cần tối thiểu 6 ký tự.');
        }
        const res = await signUpWithEmailPassword(email, password);
        if (res.needsEmailConfirmation) {
          setNotice(
            `Đã tạo tài khoản. Vui lòng kiểm tra email ${email.trim()} để xác nhận trước khi đăng nhập.`
          );
        } else {
          setNotice('Đăng ký và đăng nhập thành công.');
        }
      } else {
        if (!password) {
          throw new Error('Vui lòng nhập mật khẩu.');
        }
        await signInWithEmailPassword(email, password);
        setNotice('Đăng nhập Supabase thành công.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Đăng nhập thất bại.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleLogin = async () => {
    setAuthBusy(true);
    setErrorMsg(null);
    try {
      await signInWithGoogleOAuth();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể mở đăng nhập Google.');
      setAuthBusy(false);
    }
  };

  const handlePushToCloud = async () => {
    if (!user) return;
    setSyncBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await pushEntireWorkspaceToCloud(user.id, {
        novels,
        glossary,
        isDark,
      });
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
        `Đã đồng bộ lên Supabase: ${res.novelsUploaded} truyện, ${res.chaptersUploaded} chương và ${res.glossaryUploaded} thuật ngữ.`
      );
      await refreshCloudStats(user);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Đồng bộ lên Supabase thất bại.');
    } finally {
      setSyncBusy(false);
    }
  };

  const handlePullFromCloud = async () => {
    if (!user) return;
    setSyncBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const snap = cloudSnapshot || (await fetchCloudWorkspace(user.id));
      const applied = applyCloudWorkspaceToLocal(snap, pullMode, {
        novels,
        glossary,
        isDark,
      });
      onApplyWorkspace(applied);
      setCloudSnapshot(snap);
      setNotice(
        pullMode === 'overwrite'
          ? `Đã tải về và ghi đè theo Cloud (${snap.novels.length} truyện, ${snap.chapterCount} chương).`
          : `Đã gộp dữ liệu từ Cloud (${snap.novels.length} truyện, ${snap.glossary.length} thuật ngữ) vào máy.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Tải dữ liệu từ Cloud thất bại.');
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSignOut = async () => {
    setSyncBusy(true);
    setErrorMsg(null);
    try {
      await signOutSupabase();
      setCloudSnapshot(null);
      setNotice('Đã đăng xuất tài khoản Supabase. Dữ liệu cục bộ vẫn được giữ nguyên.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể đăng xuất.');
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-lg border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] shadow-2xl">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#E3DDD1] dark:border-[#232725] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-5 h-5 text-[#2C5E4F] dark:text-[#5B9A84]" />
            <div>
              <h2 className="font-display text-2xl font-semibold leading-tight">
                Đồng Bộ Đám Mây Supabase
              </h2>
              <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                Lưu trữ PostgreSQL miễn phí, đọc &amp; dịch liền mạch giữa máy tính và điện thoại
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ"
            className="p-1.5 rounded-md text-[#666058] hover:text-[#1C1917] dark:text-[#9D978E] dark:hover:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {notice && (
            <div className="px-4 py-2.5 text-xs rounded-md border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-[#2C5E4F] dark:text-[#6EE7B7]">
              {notice}
            </div>
          )}
          {errorMsg && (
            <div className="px-4 py-2.5 text-xs rounded-md border border-[#9A3412]/30 bg-[#9A3412]/5 text-[#9A3412] dark:text-[#FCA5A5]">
              {errorMsg}
            </div>
          )}

          {!isSupabaseConfigured ? (
            <div className="space-y-4">
              <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#0D0F0E]/60 space-y-2">
                <h3 className="text-sm font-semibold">Chưa kết nối biến môi trường Supabase</h3>
                <p className="text-xs text-[#57524C] dark:text-[#A8A29B] leading-relaxed">
                  Website vẫn hoạt động bình thường ở chế độ lưu cục bộ. Để bật đồng bộ đám mây trên Vercel + Supabase miễn phí, hãy làm 3 bước:
                </p>
                <ol className="list-decimal pl-5 space-y-1.5 text-xs text-[#57524C] dark:text-[#A8A29B]">
                  <li>
                    Tạo project miễn phí tại <strong>supabase.com</strong> và chạy nội dung file{' '}
                    <code className="font-mono-code text-[#2C5E4F] dark:text-[#6EE7B7]">
                      supabase/schema.sql
                    </code>{' '}
                    trong SQL Editor.
                  </li>
                  <li>
                    Vào <strong>Project Settings → API</strong> để lấy{' '}
                    <code className="font-mono-code">Project URL</code> và{' '}
                    <code className="font-mono-code">anon public key</code>.
                  </li>
                  <li>
                    Thêm 2 biến môi trường{' '}
                    <code className="font-mono-code">VITE_SUPABASE_URL</code> và{' '}
                    <code className="font-mono-code">VITE_SUPABASE_ANON_KEY</code> vào Vercel
                    Environment Variables (hoặc file <code className="font-mono-code">.env</code> khi chạy local) rồi deploy lại.
                  </li>
                </ol>
              </div>
            </div>
          ) : !user ? (
            <div className="space-y-5">
              {/* Auth Mode Tabs */}
              <div className="inline-flex items-center p-1 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E]">
                {(
                  [
                    { id: 'signin', label: 'Đăng nhập' },
                    { id: 'signup', label: 'Tạo tài khoản' },
                    { id: 'magic', label: 'Magic Link' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setAuthMode(tab.id);
                      setErrorMsg(null);
                      setNotice(null);
                    }}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      authMode === tab.id
                        ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                        : 'text-[#666058] dark:text-[#9D978E]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                    Email
                  </label>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E]"
                    />
                  </div>
                </div>

                {authMode !== 'magic' && (
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                      Mật khẩu
                    </label>
                    <div className="relative">
                      <KeyRound className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Tối thiểu 6 ký tự"
                        className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E]"
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-50 dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer"
                  >
                    {authBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>
                      {authMode === 'signin'
                        ? 'Đăng nhập bằng Email'
                        : authMode === 'signup'
                        ? 'Đăng ký tài khoản mới'
                        : 'Gửi liên kết đăng nhập'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={handleGoogleLogin}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
                  >
                    <span>Tiếp tục với Google</span>
                  </button>
                </div>
              </form>

              <p className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                API Key Gemini &amp; XingchiAPI vẫn lưu riêng tại trình duyệt hoặc biến môi trường máy chủ Vercel, không tự động đẩy lên database.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Signed-in Account Summary */}
              <div className="p-4 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#0D0F0E]/60 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs text-[#2C5E4F] dark:text-[#6EE7B7] font-medium">
                    Đã kết nối Supabase
                  </div>
                  <div className="text-sm font-medium">{user.email || user.id}</div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loadingCloud || syncBusy}
                    onClick={() => refreshCloudStats(user)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingCloud ? 'animate-spin' : ''}`} />
                    <span>Kiểm tra lại</span>
                  </button>

                  <button
                    type="button"
                    disabled={syncBusy}
                    onClick={handleSignOut}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#9A3412] dark:text-[#E07A5F] hover:bg-[#9A3412]/5 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Đăng xuất</span>
                  </button>
                </div>
              </div>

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
                  <div className="text-xs text-[#666058] dark:text-[#9D978E]">Trên Supabase Cloud</div>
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
                      Chưa có dữ liệu trên Cloud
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
                  Tự động đồng bộ ngầm từ điển và chương của truyện đã đồng bộ (truyện tải từ file lên luôn lưu nháp tại máy cho tới khi bấm Đồng bộ truyện)
                </span>
              </label>

              {/* Pull & Push Actions */}
              <div className="pt-2 border-t border-[#E3DDD1] dark:border-[#232725] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold">1. Đẩy toàn bộ dữ liệu máy lên Cloud</div>
                    <p className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                      Phù hợp lần đầu chuyển truyện và từ điển từ trình duyệt lên Supabase.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={syncBusy}
                    onClick={handlePushToCloud}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-50 dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer whitespace-nowrap"
                  >
                    {syncBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="w-3.5 h-3.5" />
                    )}
                    <span>Đẩy lên Supabase</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E3DDD1] dark:border-[#232725]">
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold">2. Tải dữ liệu từ Supabase về máy</div>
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
                        <span>Thay thế hoàn toàn theo Cloud</span>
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
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
