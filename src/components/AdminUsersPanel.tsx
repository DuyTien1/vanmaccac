import React, { useEffect, useState } from 'react';
import {
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  UserPlus,
} from 'lucide-react';
import { buildAdminJsonHeaders } from '../services/aiClient';

interface AdminUserRow {
  id: string;
  username: string;
  displayName: string;
  isActive: boolean;
  lastLoginAt: number | null;
  createdAt: number;
  updatedAt: number;
}

interface AdminUsersListResponse {
  schemaMissing?: boolean;
  envMasterUsername?: string | null;
  currentUsername?: string | null;
  currentUid?: string | null;
  users?: AdminUserRow[];
  error?: string;
}

async function callAdminUsersApi<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/admin/users', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    payload = {};
  }
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' && payload.error.trim()
        ? payload.error
        : `Lỗi máy chủ (HTTP ${res.status}).`
    );
  }
  return payload as T;
}

function formatDateTime(ts: number | null | undefined): string {
  if (!ts) return 'Chưa đăng nhập';
  try {
    return new Date(ts).toLocaleString('vi-VN');
  } catch {
    return '—';
  }
}

export const AdminUsersPanel: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [envMasterUsername, setEnvMasterUsername] = useState<string | null>(null);
  const [currentUid, setCurrentUid] = useState<string | null>(null);
  const [currentUsername, setCurrentUsername] = useState<string | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);

  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newConfirmPassword, setNewConfirmPassword] = useState('');

  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadUsers = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await callAdminUsersApi<AdminUsersListResponse>({ action: 'list' });
      setSchemaMissing(Boolean(data.schemaMissing));
      setEnvMasterUsername(data.envMasterUsername ?? null);
      setCurrentUid(data.currentUid ?? null);
      setCurrentUsername(data.currentUsername ?? null);
      setUsers(Array.isArray(data.users) ? data.users : []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải danh sách tài khoản Admin.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    const cleanUser = newUsername.trim();
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(cleanUser)) {
      setErrorMsg(
        'Username phải dài 3–64 ký tự (chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang).'
      );
      return;
    }
    if (newPassword.length < 6) {
      setErrorMsg('Mật khẩu cần tối thiểu 6 ký tự.');
      return;
    }
    if (newPassword !== newConfirmPassword) {
      setErrorMsg('Mật khẩu xác nhận không khớp.');
      return;
    }

    setBusy(true);
    try {
      await callAdminUsersApi({
        action: 'create',
        username: cleanUser,
        displayName: newDisplayName.trim(),
        password: newPassword,
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewConfirmPassword('');
      setNotice(`Đã tạo tài khoản Admin "${cleanUser}".`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tạo tài khoản Admin.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (id: string, username: string) => {
    setNotice(null);
    setErrorMsg(null);
    if (resetPassword.length < 6) {
      setErrorMsg('Mật khẩu mới cần tối thiểu 6 ký tự.');
      return;
    }
    setBusy(true);
    try {
      await callAdminUsersApi({ action: 'reset_password', id, password: resetPassword });
      setResetTargetId(null);
      setResetPassword('');
      setNotice(`Đã đổi mật khẩu cho tài khoản "${username}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể đổi mật khẩu.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (row: AdminUserRow) => {
    setNotice(null);
    setErrorMsg(null);
    setBusy(true);
    try {
      await callAdminUsersApi({
        action: 'toggle_active',
        id: row.id,
        isActive: !row.isActive,
      });
      setNotice(
        !row.isActive
          ? `Đã mở lại tài khoản "${row.username}".`
          : `Đã tạm khóa tài khoản "${row.username}".`
      );
      await loadUsers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái tài khoản.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (row: AdminUserRow) => {
    setNotice(null);
    setErrorMsg(null);
    setBusy(true);
    try {
      await callAdminUsersApi({ action: 'delete', id: row.id });
      setConfirmDeleteId(null);
      setNotice(`Đã xóa tài khoản Admin "${row.username}".`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể xóa tài khoản Admin.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="p-6 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/60 dark:bg-[#141715] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#2C5E4F] dark:text-[#6EE7B7]" />
              <span>Quản lý nhiều tài khoản Admin (Supabase)</span>
            </h2>
            <p className="text-xs text-[#6B655E] dark:text-[#9D978E] mt-0.5">
              Tạo nhiều username và mật khẩu riêng biệt lưu trong bảng <code>admin_users</code>.
              Mật khẩu được băm bằng scrypt phía máy chủ và không thể đọc lại dạng thô.
            </p>
          </div>
          <button
            type="button"
            disabled={loading || busy}
            onClick={() => void loadUsers()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </button>
        </div>

        {envMasterUsername && (
          <div className="px-3.5 py-2.5 rounded-lg border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-xs text-[#2C5E4F] dark:text-[#86BFA8]">
            Tài khoản gốc từ biến môi trường đang hoạt động: <strong>{envMasterUsername}</strong>{' '}
            (luôn giữ quyền dự phòng để không bao giờ bị khóa ngoài).
          </div>
        )}

        {schemaMissing && (
          <div className="px-4 py-3 rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#FDBA74]">
            Chưa tìm thấy bảng <code>public.admin_users</code> trên Supabase. Hãy copy và chạy lại
            file <code>supabase/shared_schema.sql</code> trong Supabase SQL Editor rồi nhấn Làm mới.
          </div>
        )}

        {notice && (
          <div className="px-4 py-2.5 text-xs rounded-lg border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-[#2C5E4F] dark:text-[#6EE7B7]">
            {notice}
          </div>
        )}
        {errorMsg && (
          <div className="px-4 py-2.5 text-xs rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/5 text-[#9A3412] dark:text-[#FCA5A5]">
            {errorMsg}
          </div>
        )}

        {/* Create new admin user form */}
        {!schemaMissing && (
          <form
            onSubmit={handleCreate}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[#E5DFD3] dark:border-[#242826]"
          >
            <div>
              <label className="block text-[11px] font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Username *
              </label>
              <input
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="vd: editor_minh"
                autoComplete="off"
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Tên hiển thị
              </label>
              <input
                type="text"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                placeholder="vd: Biên tập viên 2"
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Mật khẩu * (&ge; 6 ký tự)
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="••••••••"
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Xác nhận mật khẩu *
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={newConfirmPassword}
                  onChange={(e) => setNewConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="••••••••"
                  className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-50 dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer whitespace-nowrap"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <UserPlus className="w-3.5 h-3.5" />
                  )}
                  <span>Thêm</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* List of DB Admin Users */}
      {!schemaMissing && (
        <div className="rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#111412] overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-[#6B655E] dark:text-[#9D978E] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Đang tải danh sách tài khoản...</span>
            </div>
          ) : users.length === 0 ? (
            <div className="p-8 text-center space-y-1.5 text-xs text-[#6B655E] dark:text-[#9D978E]">
              <Plus className="w-6 h-6 mx-auto opacity-50" />
              <p>Chưa có tài khoản Admin nào trong database.</p>
              <p className="text-[11px]">
                Dùng biểu mẫu phía trên để tạo 2 hoặc nhiều tài khoản riêng biệt.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F2EDE3] dark:bg-[#171B19] text-[#57524C] dark:text-[#A8A29B]">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-semibold">Tài khoản</th>
                    <th className="px-4 py-2.5 text-left font-semibold">Trạng thái</th>
                    <th className="px-4 py-2.5 text-left font-semibold">Đăng nhập gần nhất</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3] dark:divide-[#242826]">
                  {users.map((row) => {
                    const isSelf = currentUid
                      ? currentUid === row.id
                      : currentUsername === row.username;
                    return (
                      <React.Fragment key={row.id}>
                        <tr>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                              {row.username}
                              {isSelf && (
                                <span className="ml-2 text-[10.5px] font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
                                  (đang đăng nhập)
                                </span>
                              )}
                            </div>
                            {row.displayName && (
                              <div className="text-[11px] text-[#6B655E] dark:text-[#9D978E]">
                                {row.displayName}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`text-[11px] font-medium ${
                                row.isActive
                                  ? 'text-[#2C5E4F] dark:text-[#6EE7B7]'
                                  : 'text-[#9A3412] dark:text-[#FCA5A5]'
                              }`}
                            >
                              {row.isActive ? 'Đang hoạt động' : 'Đang tạm khóa'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-[#6B655E] dark:text-[#9D978E] tabular-nums">
                            {formatDateTime(row.lastLoginAt)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setResetTargetId(resetTargetId === row.id ? null : row.id);
                                  setResetPassword('');
                                }}
                                title="Đổi mật khẩu"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
                              >
                                <KeyRound className="w-3 h-3" />
                                <span>Đổi mật khẩu</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy || isSelf}
                                onClick={() => void handleToggleActive(row)}
                                title={row.isActive ? 'Tạm khóa tài khoản' : 'Mở lại tài khoản'}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] disabled:opacity-40 cursor-pointer"
                              >
                                {row.isActive ? (
                                  <>
                                    <Lock className="w-3 h-3" />
                                    <span>Khóa</span>
                                  </>
                                ) : (
                                  <>
                                    <Unlock className="w-3 h-3" />
                                    <span>Mở</span>
                                  </>
                                )}
                              </button>
                              {confirmDeleteId === row.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleDelete(row)}
                                    className="px-2 py-1 text-[11px] font-semibold rounded bg-[#9A3412] text-white cursor-pointer"
                                  >
                                    Xác nhận xóa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2 py-1 text-[11px] rounded border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy || isSelf}
                                  onClick={() => setConfirmDeleteId(row.id)}
                                  title="Xóa tài khoản"
                                  className="p-1.5 rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#78716C] hover:text-[#9A3412] disabled:opacity-40 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {resetTargetId === row.id && (
                          <tr className="bg-[#FAF7F1] dark:bg-[#151917]">
                            <td colSpan={4} className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-medium text-[#57524C] dark:text-[#A8A29B]">
                                  Mật khẩu mới cho <strong>{row.username}</strong>:
                                </span>
                                <input
                                  type="password"
                                  value={resetPassword}
                                  onChange={(e) => setResetPassword(e.target.value)}
                                  placeholder="Tối thiểu 6 ký tự"
                                  autoComplete="new-password"
                                  className="px-3 py-1.5 text-xs rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E]"
                                />
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleResetPassword(row.id, row.username)}
                                  className="px-3 py-1.5 text-xs font-semibold rounded bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer"
                                >
                                  Lưu mật khẩu mới
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResetTargetId(null);
                                    setResetPassword('');
                                  }}
                                  className="px-2.5 py-1.5 text-xs rounded border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
                                >
                                  Đóng
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
