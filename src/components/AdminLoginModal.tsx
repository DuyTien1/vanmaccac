import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';

import {
  type AdminPermission,
  ALL_ADMIN_PERMISSIONS,
  sanitizeAdminPermissions,
} from '../types/permissions';

export interface AdminSession {
  token: string;
  username: string;
  isOwner?: boolean;
  permissions?: AdminPermission[];
}

interface AdminLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticated: (session: AdminSession) => void;
}

interface AdminStatusResponse {
  needsSetup?: boolean;
  envConfigured?: boolean;
}

export const AdminLoginModal: React.FC<AdminLoginModalProps> = ({
  isOpen,
  onClose,
  onAuthenticated,
}) => {
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envConfigured, setEnvConfigured] = useState(false);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setCheckingStatus(true);
    setErrorMsg(null);
    setUsername('');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);

    fetch('/api/admin/status')
      .then(async (res) => {
        const data = (await res.json()) as AdminStatusResponse;
        if (!active) return;
        setNeedsSetup(Boolean(data.needsSetup));
        setEnvConfigured(Boolean(data.envConfigured));
      })
      .catch(() => {
        if (!active) return;
        setNeedsSetup(false);
        setEnvConfigured(false);
      })
      .finally(() => {
        if (active) setCheckingStatus(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanUser = username.trim();
    if (!cleanUser) {
      setErrorMsg('Vui lòng nhập tên tài khoản Admin.');
      return;
    }
    if (!password) {
      setErrorMsg('Vui lòng nhập mật khẩu Admin.');
      return;
    }

    if (needsSetup) {
      if (cleanUser.length < 3) {
        setErrorMsg('Tên tài khoản Admin cần tối thiểu 3 ký tự.');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('Mật khẩu Admin cần tối thiểu 6 ký tự.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Mật khẩu xác nhận không khớp.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/admin/setup' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, password }),
      });
      const data = (await res.json()) as {
        token?: string;
        username?: string;
        isOwner?: boolean;
        permissions?: unknown;
        error?: string;
        needsSetup?: boolean;
      };

      if (!res.ok) {
        if (res.status === 409 && needsSetup) {
          setNeedsSetup(false);
          setErrorMsg('Tài khoản Admin đã được thiết lập trước đó. Vui lòng đăng nhập.');
          return;
        }
        if (res.status === 409 && data.needsSetup) {
          setNeedsSetup(true);
          setErrorMsg(data.error || 'Chưa thiết lập tài khoản Admin.');
          return;
        }
        setErrorMsg(data.error || 'Đăng nhập Admin thất bại.');
        return;
      }

      if (!data.token || !data.username) {
        setErrorMsg('Máy chủ không trả về phiên xác thực hợp lệ.');
        return;
      }

      const isOwner = Boolean(data.isOwner);
      const permissions = isOwner
        ? [...ALL_ADMIN_PERMISSIONS]
        : sanitizeAdminPermissions(data.permissions);

      onAuthenticated({
        token: data.token,
        username: data.username,
        isOwner,
        permissions,
      });
      onClose();
    } catch {
      setErrorMsg('Không thể kết nối tới máy chủ xác thực.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1C1917]/50 dark:bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
    >
      <div className="w-full max-w-md rounded-[22px] border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#E3DDD1] dark:border-[#232725] flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-[#2C5E4F] dark:text-[#5B9A84] font-medium">
              {needsSetup ? <KeyRound className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              <span>{needsSetup ? 'Khởi tạo Quản trị viên' : 'Xác thực Quản trị viên'}</span>
            </div>
            <h2 id="admin-modal-title" className="font-display text-2xl font-semibold tracking-tight">
              {needsSetup ? 'Thiết Lập Tài Khoản Admin' : 'Đăng Nhập Admin'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ đăng nhập"
            className="p-1.5 rounded-md text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6">
          {checkingStatus ? (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-xs text-[#666058] dark:text-[#9D978E]">
              <Loader2 className="w-5 h-5 animate-spin text-[#2C5E4F] dark:text-[#5B9A84]" />
              <span>Đang kiểm tra trạng thái quản trị...</span>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <p className="text-xs leading-relaxed text-[#57524C] dark:text-[#A8A29B]">
                {needsSetup
                  ? 'Máy chủ chưa có mật khẩu Admin trong biến môi trường. Hãy tạo tài khoản quản trị lần đầu để mở khóa toàn bộ công cụ dịch AI, từ điển và quản lý truyện.'
                  : 'Khi chưa đăng nhập, khách chỉ có thể chọn và đọc truyện. Đăng nhập Admin để mở toàn bộ chức năng dịch AI, thêm/sửa/xóa và đồng bộ.'}
              </p>

              {needsSetup && !envConfigured && (
                <div className="p-3 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/70 dark:bg-[#141715] text-[11.5px] leading-relaxed text-[#57524C] dark:text-[#A8A29B]">
                  Lưu ý khi deploy lên Vercel: hãy đặt cố định biến{' '}
                  <span className="font-mono-code font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                    ADMIN_USERNAME
                  </span>{' '}
                  và{' '}
                  <span className="font-mono-code font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                    ADMIN_PASSWORD
                  </span>{' '}
                  trong Environment Variables để giữ tài khoản Admin ổn định qua mọi lần khởi động lại.
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="admin-username"
                  className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]"
                >
                  Tên tài khoản
                </label>
                <input
                  id="admin-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Nhập tên tài khoản"
                  className="w-full px-3 py-2 text-sm rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] focus:outline-none focus:border-[#2C5E4F] dark:focus:border-[#5B9A84]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="admin-password"
                  className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]"
                >
                  Mật khẩu
                </label>
                <div className="relative">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={needsSetup ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={needsSetup ? 'Tối thiểu 6 ký tự' : 'Nhập mật khẩu Admin'}
                    className="w-full pl-3 pr-10 py-2 text-sm rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] focus:outline-none focus:border-[#2C5E4F] dark:focus:border-[#5B9A84]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {needsSetup && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="admin-confirm-password"
                    className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]"
                  >
                    Xác nhận mật khẩu
                  </label>
                  <input
                    id="admin-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu"
                    className="w-full px-3 py-2 text-sm rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] focus:outline-none focus:border-[#2C5E4F] dark:focus:border-[#5B9A84]"
                  />
                </div>
              )}

              {errorMsg && (
                <div className="px-3 py-2 rounded-md border border-[#9A3412]/30 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#FCA5A5]">
                  {errorMsg}
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] cursor-pointer"
                >
                  Tiếp tục đọc
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] disabled:opacity-50 cursor-pointer"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{needsSetup ? 'Tạo tài khoản & Mở khóa' : 'Đăng nhập Admin'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
