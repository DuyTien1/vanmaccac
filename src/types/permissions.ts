export type AdminPermission = 'editor' | 'translator' | 'api';

export const ALL_ADMIN_PERMISSIONS: readonly AdminPermission[] = [
  'editor',
  'translator',
  'api',
] as const;

export interface AdminPermissionMeta {
  id: AdminPermission;
  label: string;
  shortLabel: string;
  description: string;
}

export const ADMIN_PERMISSION_META: readonly AdminPermissionMeta[] = [
  {
    id: 'editor',
    label: 'Biên tập',
    shortLabel: 'Biên tập',
    description:
      'Dùng toàn bộ công cụ chỉnh sửa dữ liệu trong trang Đọc truyện (sửa văn bản, thay thế từ, xóa chương, từ điển, đồng bộ database).',
  },
  {
    id: 'translator',
    label: 'Dịch thuật',
    shortLabel: 'Dịch thuật',
    description:
      'Mở tab Dịch hàng loạt và Rà soát Hán tự, chạy AI dịch bằng cấu hình sẵn trên máy chủ và lưu kết quả dịch.',
  },
  {
    id: 'api',
    label: 'Cấu hình API',
    shortLabel: 'API',
    description:
      'Mở mục Cấu hình AI để quản lý API Key, nhà cung cấp và model.',
  },
] as const;

export interface PermissionSubject {
  isOwner?: boolean;
  permissions?: readonly AdminPermission[] | null;
}

export function sanitizeAdminPermissions(input: unknown): AdminPermission[] {
  if (!Array.isArray(input)) return [];
  const allowed = new Set<string>(ALL_ADMIN_PERMISSIONS);
  const out = new Set<AdminPermission>();
  for (const item of input) {
    if (typeof item === 'string' && allowed.has(item)) {
      out.add(item as AdminPermission);
    }
  }
  return ALL_ADMIN_PERMISSIONS.filter((p) => out.has(p));
}

export function getEffectivePermissions(
  subject: PermissionSubject | null | undefined
): AdminPermission[] {
  if (!subject) return [];
  if (subject.isOwner) return [...ALL_ADMIN_PERMISSIONS];
  return sanitizeAdminPermissions(subject.permissions);
}

export function hasAdminPermission(
  subject: PermissionSubject | null | undefined,
  perm: AdminPermission
): boolean {
  if (!subject) return false;
  if (subject.isOwner) return true;
  return Array.isArray(subject.permissions) && subject.permissions.includes(perm);
}

export function formatPermissionSummary(
  subject: PermissionSubject | null | undefined
): string {
  if (!subject) return 'Chế độ Đọc giả';
  if (subject.isOwner) return 'Admin tối cao · Toàn quyền';
  const perms = getEffectivePermissions(subject);
  if (perms.length === 0) return 'Chưa cấp quyền';
  return perms
    .map((p) => ADMIN_PERMISSION_META.find((m) => m.id === p)?.shortLabel || p)
    .join(' · ');
}
