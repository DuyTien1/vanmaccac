import React, { useEffect, useState } from 'react';
import {
  Check,
  Crown,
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
import {
  ADMIN_PERMISSION_META,
  type AdminPermission,
  ALL_ADMIN_PERMISSIONS,
  sanitizeAdminPermissions,
} from '../types/permissions';

interface AdminUserRow {
  id: string;
  username: string;
  displayName: string;
  isActive: boolean;
  permissions: AdminPermission[];
  isOwner: boolean;
  lastLoginAt: number | null;
  createdAt: number;
  updatedAt: number;
}

interface AdminUsersListResponse {
  schemaMissing?: boolean;
  rbacColumnsMissing?: boolean;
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
  const [savingPermUserId, setSavingPermUserId] = useState<string | null>(null);
  const [savedPermUserId, setSavedPermUserId] = useState<string | null>(null);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [rbacColumnsMissing, setRbacColumnsMissing] = useState(false);
  const [envMasterUsername, setEnvMasterUsername] = useState<string | null>(null);
  const [currentUid, setCurrentUid] = useState<string | null>(null);
  const [currentUsername, setCurrentUsername] = useState<string | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);

  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newConfirmPassword, setNewConfirmPassword] = useState('');
  const [newPermissions, setNewPermissions] = useState<AdminPermission[]>(['editor']);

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
      setRbacColumnsMissing(Boolean(data.rbacColumnsMissing));
      setEnvMasterUsername(data.envMasterUsername ?? null);
      setCurrentUid(data.currentUid ?? null);
      setCurrentUsername(data.currentUsername ?? null);
      setUsers(
        Array.isArray(data.users)
          ? data.users.map((u) => ({
              ...u,
              permissions: u.isOwner
                ? [...ALL_ADMIN_PERMISSIONS]
                : sanitizeAdminPermissions(u.permissions),
            }))
          : []
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải danh sách tài khoản.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, []);

  const toggleNewPermission = (perm: AdminPermission) => {
    setNewPermissions((prev) => {
      const set = new Set(prev);
      if (set.has(perm)) set.delete(perm);
      else set.add(perm);
      return ALL_ADMIN_PERMISSIONS.filter((p) => set.has(p));
    });
  };

  const handleToggleUserPermission = async (row: AdminUserRow, perm: AdminPermission) => {
    if (row.isOwner || savingPermUserId === row.id) return;
    setNotice(null);
    setErrorMsg(null);

    const prevPermissions = row.permissions;
    const nextSet = new Set(prevPermissions);
    if (nextSet.has(perm)) nextSet.delete(perm);
    else nextSet.add(perm);
    const nextPermissions = ALL_ADMIN_PERMISSIONS.filter((p) => nextSet.has(p));

    // Optimistic checkbox update
    setUsers((prev) =>
      prev.map((u) => (u.id === row.id ? { ...u, permissions: nextPermissions } : u))
    );
    setSavingPermUserId(row.id);

    try {
      const res = await callAdminUsersApi<{ user?: AdminUserRow }>({
        action: 'update_permissions',
        id: row.id,
        permissions: nextPermissions,
      });
      if (res.user) {
        setUsers((prev) =>
          prev.map((u) =>
            u.id === row.id
              ? {
                  ...u,
                  permissions: res.user!.isOwner
                    ? [...ALL_ADMIN_PERMISSIONS]
                    : sanitizeAdminPermissions(res.user!.permissions),
                }
              : u
          )
        );
      }
      setSavedPermUserId(row.id);
      window.setTimeout(() => {
        setSavedPermUserId((curr) => (curr === row.id ? null : curr));
      }, 1500);
    } catch (err) {
      // Roll back cleanly on failure
      setUsers((prev) =>
        prev.map((u) => (u.id === row.id ? { ...u, permissions: prevPermissions } : u))
      );
      setErrorMsg(err instanceof Error ? err.message : 'Không thể cập nhật quyền tài khoản.');
    } finally {
      setSavingPermUserId(null);
    }
  };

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
        permissions: newPermissions,
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewConfirmPassword('');
      setNewPermissions(['editor']);
      setNotice(`Đã tạo tài khoản "${cleanUser}".`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tạo tài khoản.');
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
    if (row.isOwner) return;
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
    if (row.isOwner) return;
    setNotice(null);
    setErrorMsg(null);
    setBusy(true);
    try {
      await callAdminUsersApi({ action: 'delete', id: row.id });
      setConfirmDeleteId(null);
      setNotice(`Đã xóa tài khoản "${row.username}".`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể xóa tài khoản.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="p-5 sm:p-6 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/60 dark:bg-[#141715] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#2C5E4F] dark:text-[#6EE7B7]" />
              <span>Quản lý tài khoản &amp; Phân quyền</span>
            </h2>
            <p className="text-xs text-[#6B655E] dark:text-[#9D978E] mt-0.5 leading-relaxed">
              Tick trực tiếp từng quyền độc lập cho mỗi tài khoản — thay đổi có hiệu lực ngay lập tức
              ở cả giao diện và máy chủ. Tài khoản <strong>Admin mặc định</strong> luôn giữ toàn bộ
              quyền và không thể bị gỡ quyền, khóa hay xóa.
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

        {/* Permission legend */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
          {ADMIN_PERMISSION_META.map((meta) => (
            <div
              key={meta.id}
              className="px-3 py-2 rounded-lg border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5]/80 dark:bg-[#0F1210] space-y-0.5"
            >
              <div className="text-xs font-semibold text-[#2C5E4F] dark:text-[#6EE7B7]">
                {meta.label}
              </div>
              <p className="text-[11px] leading-relaxed text-[#6B655E] dark:text-[#9D978E]">
                {meta.description}
              </p>
            </div>
          ))}
        </div>

        {envMasterUsername && (
          <div className="px-3.5 py-2.5 rounded-lg border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-xs text-[#2C5E4F] dark:text-[#86BFA8] flex flex-wrap items-center gap-2">
            <Crown className="w-3.5 h-3.5 shrink-0" />
            <span>
              Tài khoản gốc từ máy chủ: <strong>{envMasterUsername}</strong> — luôn giữ toàn bộ 3
              quyền + quản lý phân quyền (không thể gỡ).
            </span>
          </div>
        )}

        {(schemaMissing || rbacColumnsMissing) && (
          <div className="px-4 py-3 rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#FDBA74] leading-relaxed">
            {schemaMissing ? (
              <>
                Chưa tìm thấy bảng <code>public.admin_users</code> trên Supabase. Hãy copy và chạy
                lại file <code>supabase/shared_schema.sql</code> trong Supabase SQL Editor rồi nhấn
                Làm mới.
              </>
            ) : (
              <>
                Bảng <code>public.admin_users</code> cần thêm cột phân quyền (
                <code>permissions</code>, <code>is_owner</code>, <code>token_version</code>). Hãy
                copy và chạy lại file <code>supabase/shared_schema.sql</code> trong Supabase SQL
                Editor để bật lưu tick phân quyền.
              </>
            )}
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

        {/* Create new user form with permission checkboxes */}
        {!schemaMissing && (
          <form
            onSubmit={handleCreate}
            className="space-y-3 pt-3 border-t border-[#E5DFD3] dark:border-[#242826]"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                  Username *
                </label>
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="vd: bientap_minh"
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
                <input
                  type="password"
                  value={newConfirmPassword}
                  onChange={(e) => setNewConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="••••••••"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <span className="text-[11px] font-medium text-[#57524C] dark:text-[#A8A29B]">
                  Quyền cấp ban đầu:
                </span>
                {ADMIN_PERMISSION_META.map((meta) => {
                  const checked = newPermissions.includes(meta.id);
                  return (
                    <label
                      key={meta.id}
                      className="inline-flex items-center gap-2 text-xs text-[#1C1917] dark:text-[#EAE6DF] cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleNewPermission(meta.id)}
                        className="w-4 h-4 rounded border-[#B8B0A0] accent-[#2C5E4F] dark:accent-[#5B9A84] cursor-pointer"
                      />
                      <span className={checked ? 'font-medium' : 'opacity-80'}>{meta.label}</span>
                    </label>
                  );
                })}
              </div>

              <button
                type="submit"
                disabled={busy || rbacColumnsMissing}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-50 dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer whitespace-nowrap"
              >
                {busy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserPlus className="w-3.5 h-3.5" />
                )}
                <span>Thêm tài khoản</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Permission Matrix Table */}
      {!schemaMissing && (
        <div className="rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#111412] overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-[#6B655E] dark:text-[#9D978E] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Đang tải danh sách tài khoản...</span>
            </div>
          ) : users.length === 0 && !envMasterUsername ? (
            <div className="p-8 text-center space-y-1.5 text-xs text-[#6B655E] dark:text-[#9D978E]">
              <Plus className="w-6 h-6 mx-auto opacity-50" />
              <p>Chưa có tài khoản nào trong database.</p>
              <p className="text-[11px]">
                Dùng biểu mẫu phía trên để tạo tài khoản và tick quyền tương ứng.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F2EDE3] dark:bg-[#171B19] text-[#57524C] dark:text-[#A8A29B]">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">
                      Tài khoản
                    </th>
                    {ADMIN_PERMISSION_META.map((meta) => (
                      <th
                        key={meta.id}
                        className="px-3 py-2.5 text-center font-semibold whitespace-nowrap"
                        title={meta.description}
                      >
                        {meta.label}
                      </th>
                    ))}
                    <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">
                      Trạng thái
                    </th>
                    <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3] dark:divide-[#242826]">
                  {/* Show env master row explicitly so owner sees immutable full-rights row */}
                  {envMasterUsername && (
                    <tr className="bg-[#2C5E4F]/[0.035] dark:bg-[#5B9A84]/[0.06]">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-semibold text-[#1C1917] dark:text-[#EAE6DF] flex items-center gap-1.5">
                          <Crown className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#6EE7B7] shrink-0" />
                          <span>{envMasterUsername}</span>
                          <span className="text-[10.5px] font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
                            (mặc định)
                          </span>
                        </div>
                        <div className="text-[11px] text-[#6B655E] dark:text-[#9D978E]">
                          Admin tối cao · Toàn quyền cố định
                        </div>
                      </td>
                      {ADMIN_PERMISSION_META.map((meta) => (
                        <td key={meta.id} className="px-3 py-3 text-center">
                          <input
                            type="checkbox"
                            checked
                            disabled
                            readOnly
                            aria-label={`${meta.label} - luôn bật cho Admin mặc định`}
                            className="w-4 h-4 rounded accent-[#2C5E4F] dark:accent-[#5B9A84] opacity-75 cursor-not-allowed"
                          />
                        </td>
                      ))}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="text-[11px] font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
                          Cố định · Bảo vệ
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap text-[11px] text-[#6B655E] dark:text-[#9D978E]">
                        Không thể chỉnh sửa
                      </td>
                    </tr>
                  )}

                  {users.map((row) => {
                    const isSelf = currentUid
                      ? currentUid === row.id
                      : currentUsername === row.username;
                    const isRowSaving = savingPermUserId === row.id;
                    const isRowSaved = savedPermUserId === row.id;
                    return (
                      <React.Fragment key={row.id}>
                        <tr className={row.isOwner ? 'bg-[#2C5E4F]/[0.03] dark:bg-[#5B9A84]/[0.05]' : ''}>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="font-semibold text-[#1C1917] dark:text-[#EAE6DF] flex items-center gap-1.5">
                              {row.isOwner && (
                                <Crown className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#6EE7B7] shrink-0" />
                              )}
                              <span>{row.username}</span>
                              {isSelf && (
                                <span className="text-[10.5px] font-medium text-[#2C5E4F] dark:text-[#6EE7B7]">
                                  (đang đăng nhập)
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#6B655E] dark:text-[#9D978E] flex items-center gap-1.5">
                              <span>
                                {row.isOwner
                                  ? 'Admin tối cao · Toàn quyền cố định'
                                  : row.displayName || formatDateTime(row.lastLoginAt)}
                              </span>
                              {isRowSaving && (
                                <Loader2 className="w-3 h-3 animate-spin text-[#2C5E4F] dark:text-[#6EE7B7]" />
                              )}
                              {!isRowSaving && isRowSaved && (
                                <span className="inline-flex items-center gap-0.5 text-[#2C5E4F] dark:text-[#6EE7B7] font-medium">
                                  <Check className="w-3 h-3" />
                                  Đã lưu
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Independent Permission Checkboxes in a Row */}
                          {ADMIN_PERMISSION_META.map((meta) => {
                            const checked = row.isOwner || row.permissions.includes(meta.id);
                            const disabled = row.isOwner || isRowSaving || rbacColumnsMissing;
                            return (
                              <td key={meta.id} className="px-3 py-3 text-center">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={disabled}
                                  onChange={() => void handleToggleUserPermission(row, meta.id)}
                                  aria-label={`${meta.label} cho ${row.username}`}
                                  title={
                                    row.isOwner
                                      ? 'Admin tối cao luôn có quyền này'
                                      : `${checked ? 'Bỏ quyền' : 'Cấp quyền'} ${meta.label}`
                                  }
                                  className={`w-4 h-4 rounded border-[#B8B0A0] accent-[#2C5E4F] dark:accent-[#5B9A84] ${
                                    disabled ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'
                                  }`}
                                />
                              </td>
                            );
                          })}

                          <td className="px-3 py-3 whitespace-nowrap">
                            <span
                              className={`text-[11px] font-medium ${
                                row.isActive
                                  ? 'text-[#2C5E4F] dark:text-[#6EE7B7]'
                                  : 'text-[#9A3412] dark:text-[#FCA5A5]'
                              }`}
                            >
                              {row.isOwner
                                ? 'Bảo vệ'
                                : row.isActive
                                ? 'Hoạt động'
                                : 'Tạm khóa'}
                            </span>
                            {!row.isOwner && row.displayName && (
                              <div className="text-[10.5px] text-[#78716C] tabular-nums">
                                {formatDateTime(row.lastLoginAt)}
                              </div>
                            )}
                          </td>

                          <td className="px-4 py-3 text-right whitespace-nowrap">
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
                                <span>Mật khẩu</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy || isSelf || row.isOwner}
                                onClick={() => void handleToggleActive(row)}
                                title={
                                  row.isOwner
                                    ? 'Không thể khóa Admin mặc định'
                                    : row.isActive
                                    ? 'Tạm khóa tài khoản'
                                    : 'Mở lại tài khoản'
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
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
                                  disabled={busy || isSelf || row.isOwner}
                                  onClick={() => setConfirmDeleteId(row.id)}
                                  title={
                                    row.isOwner ? 'Không thể xóa Admin mặc định' : 'Xóa tài khoản'
                                  }
                                  className="p-1.5 rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#78716C] hover:text-[#9A3412] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {resetTargetId === row.id && (
                          <tr className="bg-[#FAF7F1] dark:bg-[#151917]">
                            <td colSpan={6} className="px-4 py-3">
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
