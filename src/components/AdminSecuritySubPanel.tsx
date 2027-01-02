import React, { useEffect, useState } from 'react';
import {
  Check,
  KeyRound,
  Loader2,
  Monitor,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import { buildAdminJsonHeaders } from '../services/aiClient';

interface AuditLogRow {
  id: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
  ip: string;
  createdAt: number;
}

interface ActiveSessionRow {
  sid: string;
  username: string;
  userAgent: string;
  ip: string;
  createdAt: number;
  lastSeenAt: number;
  revokedAt: number | null;
}

async function callSecurityApi<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/admin/security', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string' && data.error.trim()
        ? data.error
        : `Lỗi máy chủ (HTTP ${res.status})`
    );
  }
  return data as T;
}

function formatTs(ts: number): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('vi-VN');
  } catch {
    return '—';
  }
}

function summarizeUa(ua: string): string {
  if (!ua) return 'Thiết bị không xác định';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
    ? 'Chrome'
    : /Firefox\//.test(ua)
    ? 'Firefox'
    : /Safari\//.test(ua)
    ? 'Safari'
    : 'Trình duyệt';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X/.test(ua)
    ? 'macOS'
    : /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
    ? 'iOS'
    : /Linux/.test(ua)
    ? 'Linux'
    : 'OS';
  return `${browser} · ${os}`;
}

export const AdminSecuritySubPanel: React.FC = () => {
  const [subTab, setSubTab] = useState<'2fa' | 'sessions' | 'audit'>('2fa');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [totpEnabled, setTotpEnabled] = useState(false);
  const [pendingSecret, setPendingSecret] = useState<string | null>(null);
  const [pendingUri, setPendingUri] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');

  const [sessions, setSessions] = useState<ActiveSessionRow[]>([]);
  const [currentSid, setCurrentSid] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);

  const loadTab = async (tab: '2fa' | 'sessions' | 'audit') => {
    setLoading(true);
    setErr(null);
    try {
      if (tab === '2fa') {
        const res = await callSecurityApi<{ enabled?: boolean }>({ action: 'totp_status' });
        setTotpEnabled(Boolean(res.enabled));
      } else if (tab === 'sessions') {
        const res = await callSecurityApi<{ sessions?: ActiveSessionRow[]; currentSid?: string | null }>({
          action: 'sessions',
        });
        setSessions(Array.isArray(res.sessions) ? res.sessions : []);
        setCurrentSid(res.currentSid ?? null);
      } else {
        const res = await callSecurityApi<{ logs?: AuditLogRow[] }>({
          action: 'audit_logs',
          limit: 60,
        });
        setAuditLogs(Array.isArray(res.logs) ? res.logs : []);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Không thể tải dữ liệu bảo mật.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTab(subTab);
  }, [subTab]);

  const handleSetupTotp = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await callSecurityApi<{ secret: string; otpauthUri: string }>({
        action: 'totp_setup',
      });
      setPendingSecret(res.secret);
      setPendingUri(res.otpauthUri);
      setTotpCode('');
      setMsg('Đã tạo khóa 2FA. Nhập khóa này vào Google Authenticator / Authy rồi xác nhận mã 6 số.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Không thể khởi tạo 2FA.');
    } finally {
      setBusy(false);
    }
  };

  const handleEnableTotp = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await callSecurityApi({ action: 'totp_enable', code: totpCode.trim() });
      setTotpEnabled(true);
      setPendingSecret(null);
      setPendingUri(null);
      setTotpCode('');
      setMsg('Đã bật xác thực 2 bước (TOTP) cho tài khoản hiện tại.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Không thể bật 2FA.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisableTotp = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await callSecurityApi({ action: 'totp_disable', code: totpCode.trim() });
      setTotpEnabled(false);
      setTotpCode('');
      setMsg('Đã tắt xác thực 2 bước (TOTP).');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Không thể tắt 2FA.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeSession = async (sid: string) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await callSecurityApi({ action: 'revoke_session', sid });
      setMsg('Đã thu hồi phiên đăng nhập từ xa.');
      await loadTab('sessions');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Không thể thu hồi phiên.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[var(--accent-text)]" />
          <h3 className="text-sm font-semibold text-[var(--ink)]">
            Bảo mật tài khoản &amp; Nhật ký hoạt động
          </h3>
        </div>
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--card-2)]">
          {(
            [
              { id: '2fa', label: 'Xác thực 2FA', icon: KeyRound },
              { id: 'sessions', label: 'Phiên đăng nhập', icon: Monitor },
              { id: 'audit', label: 'Nhật ký Audit', icon: ScrollText },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  subTab === item.id
                    ? 'bg-[var(--card)] text-[var(--ink)] shadow-xs'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => void loadTab(subTab)}
            title="Làm mới"
            className="p-1.5 rounded-md text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {msg && (
        <div className="px-3 py-2 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent-soft)]/50 text-xs text-[var(--accent-text)] flex items-center gap-2">
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="px-3 py-2 rounded-lg border border-[#9A3412]/35 bg-[#9A3412]/5 text-xs text-[var(--bad)]">
          {err}
        </div>
      )}

      {loading ? (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-[var(--muted)]">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Đang tải…</span>
        </div>
      ) : subTab === '2fa' ? (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-[var(--line)] bg-[var(--page)]/70">
            <div className="space-y-0.5">
              <p className="font-semibold text-[var(--ink)]">
                Trạng thái 2FA (TOTP — Google Authenticator / Authy):{' '}
                <span className={totpEnabled ? 'text-[var(--accent-text)]' : 'text-[var(--muted)]'}>
                  {totpEnabled ? 'Đang bật' : 'Chưa bật'}
                </span>
              </p>
              <p className="text-[var(--muted)]">
                Mật khẩu Admin tối thiểu 12 ký tự và tự động khóa 15 phút sau 5 lần đăng nhập sai.
              </p>
            </div>
            {!totpEnabled && !pendingSecret && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSetupTotp()}
                className="px-3.5 py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] font-semibold cursor-pointer disabled:opacity-50"
              >
                Thiết lập 2FA
              </button>
            )}
          </div>

          {!totpEnabled && pendingSecret && (
            <div className="p-3.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)]/30 space-y-2.5">
              <p className="font-medium text-[var(--ink)]">
                Bước 1: Thêm khóa bí mật sau vào ứng dụng Authenticator:
              </p>
              <div className="font-mono-code text-sm tracking-wider px-3 py-2 rounded-md border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] select-all break-all">
                {pendingSecret}
              </div>
              {pendingUri && (
                <p className="text-[11px] text-[var(--muted)] break-all">
                  URI: <span className="font-mono-code">{pendingUri}</span>
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Nhập mã 6 số"
                  className="w-36 px-3 py-1.5 rounded-md border border-[var(--line-2)] bg-[var(--card)] font-mono-code text-sm tracking-widest"
                />
                <button
                  type="button"
                  disabled={busy || totpCode.length !== 6}
                  onClick={() => void handleEnableTotp()}
                  className="px-3.5 py-1.5 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] font-semibold disabled:opacity-50 cursor-pointer"
                >
                  Xác nhận &amp; Bật 2FA
                </button>
              </div>
            </div>
          )}

          {totpEnabled && (
            <div className="p-3.5 rounded-lg border border-[var(--line)] bg-[var(--page)]/70 flex flex-wrap items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Mã 6 số hiện tại"
                className="w-36 px-3 py-1.5 rounded-md border border-[var(--line-2)] bg-[var(--card)] font-mono-code text-sm tracking-widest"
              />
              <button
                type="button"
                disabled={busy || totpCode.length !== 6}
                onClick={() => void handleDisableTotp()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#9A3412]/40 text-[var(--bad)] font-medium hover:bg-[#9A3412]/10 disabled:opacity-50 cursor-pointer"
              >
                <ShieldOff className="w-3.5 h-3.5" />
                <span>Tắt 2FA</span>
              </button>
            </div>
          )}
        </div>
      ) : subTab === 'sessions' ? (
        <div className="overflow-x-auto">
          {sessions.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--muted)]">
              Chưa có phiên đăng nhập nào được ghi nhận.
            </p>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--line)] text-[var(--muted)]">
                  <th className="py-2 pr-3 font-medium">Tài khoản</th>
                  <th className="py-2 pr-3 font-medium">Thiết bị</th>
                  <th className="py-2 pr-3 font-medium">IP</th>
                  <th className="py-2 pr-3 font-medium">Đăng nhập</th>
                  <th className="py-2 pr-3 font-medium">Trạng thái</th>
                  <th className="py-2 text-right font-medium">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]/60">
                {sessions.map((s) => {
                  const isCurrent = Boolean(currentSid && s.sid === currentSid);
                  const revoked = Boolean(s.revokedAt);
                  return (
                    <tr key={s.sid}>
                      <td className="py-2 pr-3 font-medium text-[var(--ink)]">{s.username}</td>
                      <td className="py-2 pr-3 text-[var(--muted)]">{summarizeUa(s.userAgent)}</td>
                      <td className="py-2 pr-3 font-mono-code text-[var(--muted)]">{s.ip || '—'}</td>
                      <td className="py-2 pr-3 tabular-nums text-[var(--muted)]">{formatTs(s.createdAt)}</td>
                      <td className="py-2 pr-3">
                        {revoked ? (
                          <span className="text-[var(--bad)]">Đã thu hồi</span>
                        ) : isCurrent ? (
                          <span className="text-[var(--accent-text)] font-medium">Phiên hiện tại</span>
                        ) : (
                          <span className="text-[var(--ink-2)]">Đang hoạt động</span>
                        )}
                      </td>
                      <td className="py-2 text-right">
                        {!revoked && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRevokeSession(s.sid)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--line-2)] text-[var(--bad)] hover:bg-[#9A3412]/10 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Thu hồi</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          {auditLogs.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--muted)]">
              Chưa có nhật ký hoạt động nào.
            </p>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--line)] text-[var(--muted)]">
                  <th className="py-2 pr-3 font-medium">Thời gian</th>
                  <th className="py-2 pr-3 font-medium">Người thực hiện</th>
                  <th className="py-2 pr-3 font-medium">Hành động</th>
                  <th className="py-2 pr-3 font-medium">Chi tiết</th>
                  <th className="py-2 font-medium">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]/60">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 tabular-nums text-[var(--muted)] whitespace-nowrap">
                      {formatTs(log.createdAt)}
                    </td>
                    <td className="py-2 pr-3 font-medium text-[var(--ink)]">{log.actor}</td>
                    <td className="py-2 pr-3 font-mono-code text-[var(--accent-text)]">{log.action}</td>
                    <td className="py-2 pr-3 text-[var(--ink-2)]">{log.detail || log.target || '—'}</td>
                    <td className="py-2 font-mono-code text-[var(--muted)]">{log.ip || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
};
