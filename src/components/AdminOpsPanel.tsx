import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  EyeOff,
  MessageSquare,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  deleteCommentById,
  loadAllComments,
  loadCommunitySettings,
  moderateComment,
  saveCommunitySettings,
  type ChapterComment,
  type CommunitySettings,
} from '../utils/communityComments';
import {
  clearOpsErrors,
  getWebVitalsSnapshot,
  isBackupDue,
  loadBackupSchedule,
  loadOpsErrors,
  saveBackupSchedule,
  type BackupFrequency,
  type BackupScheduleState,
  type RuntimeErrorEvent,
} from '../utils/opsMonitor';
import { formatByteSize, getOfflineStorageEstimate } from '../utils/offlineNovelCache';

interface AdminOpsPanelProps {
  onOpenBackup?: () => void;
}

interface HealthState {
  status: 'loading' | 'ok' | 'error';
  dbMode?: string;
  latencyMs?: number;
}

export const AdminOpsPanel: React.FC<AdminOpsPanelProps> = ({ onOpenBackup }) => {
  const [health, setHealth] = useState<HealthState>({ status: 'loading' });
  const [storageLabel, setStorageLabel] = useState('Chưa đo');
  const [vitals, setVitals] = useState(() => getWebVitalsSnapshot());
  const [errors, setErrors] = useState<RuntimeErrorEvent[]>(() => loadOpsErrors());
  const [schedule, setSchedule] = useState<BackupScheduleState>(() => loadBackupSchedule());

  // Community moderation state
  const [communitySettings, setCommunitySettings] = useState<CommunitySettings>(() =>
    loadCommunitySettings()
  );
  const [comments, setComments] = useState<ChapterComment[]>(() => loadAllComments());
  const [commentFilter, setCommentFilter] = useState<'pending' | 'reported' | 'all'>('pending');

  const checkHealth = async () => {
    setHealth({ status: 'loading' });
    const start = performance.now();
    try {
      const res = await fetch('/api/health');
      const latencyMs = Math.round(performance.now() - start);
      if (!res.ok) {
        setHealth({ status: 'error', latencyMs });
        return;
      }
      const data = (await res.json()) as {
        hasDatabaseUrl?: boolean;
        hasSupabaseServiceRole?: boolean;
      };
      const dbMode = data.hasDatabaseUrl
        ? 'PostgreSQL trực tiếp'
        : data.hasSupabaseServiceRole
        ? 'Supabase Service Role'
        : 'Chưa nối DB máy chủ';
      setHealth({ status: 'ok', dbMode, latencyMs });
    } catch {
      setHealth({ status: 'error' });
    }
  };

  useEffect(() => {
    void checkHealth();
    setVitals(getWebVitalsSnapshot());
    setErrors(loadOpsErrors());
    setComments(loadAllComments());
    void getOfflineStorageEstimate().then((est) => {
      if (est.supported && est.quotaBytes > 0) {
        setStorageLabel(`${formatByteSize(est.usageBytes)} / ${formatByteSize(est.quotaBytes)}`);
      }
    });
  }, []);

  const updateSchedule = (patch: Partial<BackupScheduleState>) => {
    const next = { ...schedule, ...patch };
    setSchedule(next);
    saveBackupSchedule(next);
  };

  const updateCommunity = (patch: Partial<CommunitySettings>) => {
    const next = { ...communitySettings, ...patch };
    setCommunitySettings(next);
    saveCommunitySettings(next);
  };

  const pendingCommentsCount = comments.filter((c) => c.status === 'pending').length;
  const reportedCommentsCount = comments.filter((c) => (c.reports || 0) > 0).length;
  const filteredComments = comments.filter((c) => {
    if (commentFilter === 'pending') return c.status === 'pending';
    if (commentFilter === 'reported') return (c.reports || 0) > 0;
    return true;
  });

  const backupDue = isBackupDue(schedule);

  return (
    <div className="space-y-5 mt-5">
      {/* Row A: System Status & Web Vitals + Backup Schedule */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[var(--accent-text)]" />
              <h2 className="text-[15px] font-semibold text-[var(--ink)]">
                Trạng thái hệ thống &amp; Hiệu năng
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                void checkHealth();
                setVitals(getWebVitalsSnapshot());
                setErrors(loadOpsErrors());
              }}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-[var(--line-2)] text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Kiểm tra lại</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs tabular-nums">
            <div className="rounded-xl border border-[var(--line)] bg-[var(--page)] p-3">
              <div className="text-[11px] text-[var(--muted)]">API /api/health</div>
              <div
                className={`font-semibold mt-0.5 ${
                  health.status === 'ok'
                    ? 'text-[var(--good)]'
                    : health.status === 'error'
                    ? 'text-[var(--bad)]'
                    : 'text-[var(--muted)]'
                }`}
              >
                {health.status === 'ok'
                  ? `Ổn định (${health.latencyMs ?? 0}ms)`
                  : health.status === 'error'
                  ? 'Lỗi kết nối'
                  : 'Đang kiểm tra…'}
              </div>
              {health.dbMode && (
                <div className="text-[10.5px] text-[var(--muted)] mt-0.5 truncate">{health.dbMode}</div>
              )}
            </div>

            <div className="rounded-xl border border-[var(--line)] bg-[var(--page)] p-3">
              <div className="text-[11px] text-[var(--muted)]">Dung lượng trình duyệt</div>
              <div className="font-semibold text-[var(--ink)] mt-0.5 truncate">{storageLabel}</div>
            </div>

            <div className="rounded-xl border border-[var(--line)] bg-[var(--page)] p-3">
              <div className="text-[11px] text-[var(--muted)]">FCP / LCP</div>
              <div className="font-semibold text-[var(--ink)] mt-0.5">
                {vitals.fcpMs !== undefined ? `${vitals.fcpMs}ms` : '—'} /{' '}
                {vitals.lcpMs !== undefined ? `${vitals.lcpMs}ms` : '—'}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--line)] bg-[var(--page)] p-3">
              <div className="text-[11px] text-[var(--muted)]">CLS / Lỗi runtime</div>
              <div
                className={`font-semibold mt-0.5 ${
                  errors.length > 0 ? 'text-[var(--warn)]' : 'text-[var(--good)]'
                }`}
              >
                {vitals.cls !== undefined ? vitals.cls : '—'} / {errors.length} lỗi
              </div>
            </div>
          </div>

          {errors.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-[var(--line)]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--ink-2)] flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-[var(--bad)]" />
                  <span>Nhật ký lỗi gần nhất</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    clearOpsErrors();
                    setErrors([]);
                  }}
                  className="text-[11px] text-[var(--muted)] hover:text-[var(--bad)] cursor-pointer"
                >
                  Xóa nhật ký
                </button>
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                {errors.slice(0, 10).map((err) => (
                  <div
                    key={err.id}
                    className="rounded-lg bg-[var(--bad)]/6 border border-[var(--bad)]/20 px-2.5 py-1.5 text-[11px]"
                  >
                    <p className="text-[var(--bad)] font-medium line-clamp-2">{err.message}</p>
                    <p className="text-[10px] text-[var(--muted)] tabular-nums mt-0.5">
                      {err.kind} {err.source ? `· ${err.source}` : ''} ·{' '}
                      {new Date(err.ts).toLocaleString('vi-VN')}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-[var(--accent-text)]" />
            <h2 className="text-[15px] font-semibold text-[var(--ink)]">
              Lịch sao lưu &amp; Kiểm tra khôi phục
            </h2>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--ink-2)]">Chu kỳ nhắc sao lưu</span>
              <select
                value={schedule.frequency}
                onChange={(e) => updateSchedule({ frequency: e.target.value as BackupFrequency })}
                className="h-8 px-2.5 rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-xs text-[var(--ink)]"
              >
                <option value="daily">Hàng ngày</option>
                <option value="weekly">Hàng tuần</option>
                <option value="monthly">Hàng tháng</option>
              </select>
            </div>

            <div className="rounded-xl border border-[var(--line)] bg-[var(--page)] p-3 space-y-1.5 tabular-nums">
              <div className="flex justify-between">
                <span className="text-[var(--muted)]">Sao lưu gần nhất</span>
                <span className={backupDue ? 'text-[var(--warn)] font-semibold' : 'text-[var(--good)] font-semibold'}>
                  {schedule.lastBackupAt
                    ? new Date(schedule.lastBackupAt).toLocaleDateString('vi-VN')
                    : 'Chưa ghi nhận'}
                  {backupDue ? ' (Đến hạn)' : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--muted)]">Kiểm tra khôi phục gần nhất</span>
                <span className="text-[var(--ink)] font-medium">
                  {schedule.lastRestoreTestAt
                    ? new Date(schedule.lastRestoreTestAt).toLocaleDateString('vi-VN')
                    : 'Chưa kiểm tra'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {onOpenBackup && (
                <button
                  type="button"
                  onClick={onOpenBackup}
                  className="h-9 px-3.5 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  Sao lưu ngay
                </button>
              )}
              <button
                type="button"
                onClick={() => updateSchedule({ lastBackupAt: Date.now() })}
                className="h-9 px-3 rounded-lg border border-[var(--line-2)] text-xs font-medium text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
              >
                Đánh dấu đã sao lưu
              </button>
              <button
                type="button"
                onClick={() => updateSchedule({ lastRestoreTestAt: Date.now() })}
                className="h-9 px-3 rounded-lg border border-[var(--line-2)] text-xs font-medium text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
              >
                Đã test khôi phục
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Row B: Community Moderation Panel (3.1) */}
      <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-[var(--accent-text)]" />
            <h2 className="text-[15px] font-semibold text-[var(--ink)]">
              Kiểm duyệt bình luận cộng đồng
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--ink-2)]">
              <input
                type="checkbox"
                checked={communitySettings.enabled}
                onChange={(e) => updateCommunity({ enabled: e.target.checked })}
                className="accent-[var(--accent)]"
              />
              <span>Mở bình luận công cộng</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--ink-2)]">
              <input
                type="checkbox"
                checked={communitySettings.requireModeration}
                onChange={(e) => updateCommunity({ requireModeration: e.target.checked })}
                className="accent-[var(--accent)]"
              />
              <span>Bắt buộc duyệt trước khi hiện</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(
            [
              ['pending', `Chờ duyệt (${pendingCommentsCount})`],
              ['reported', `Bị báo cáo (${reportedCommentsCount})`],
              ['all', `Tất cả (${comments.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setCommentFilter(key)}
              className={`h-8 px-3 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                commentFilter === key
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'border-[var(--line)] text-[var(--muted)] hover:bg-[var(--card-2)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {filteredComments.length === 0 ? (
          <p className="text-xs text-[var(--muted)] py-4 text-center">
            Không có bình luận nào trong mục này.
          </p>
        ) : (
          <div className="divide-y divide-[var(--line)] max-h-72 overflow-y-auto pr-1">
            {filteredComments.map((cmt) => (
              <div
                key={cmt.id}
                className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[var(--ink)]">{cmt.authorName}</span>
                    <span className="text-[var(--muted)]">
                      {cmt.novelTitle} · Ch.{cmt.chapterNumber}
                    </span>
                    <span
                      className={`text-[10.5px] font-semibold ${
                        cmt.status === 'approved'
                          ? 'text-[var(--good)]'
                          : cmt.status === 'hidden'
                          ? 'text-[var(--muted)]'
                          : 'text-[var(--warn)]'
                      }`}
                    >
                      {cmt.status === 'approved'
                        ? 'Đã duyệt'
                        : cmt.status === 'hidden'
                        ? 'Đã ẩn'
                        : 'Chờ duyệt'}
                    </span>
                    {cmt.reports > 0 && (
                      <span className="text-[10.5px] font-semibold text-[var(--bad)]">
                        {cmt.reports} báo cáo
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--ink-2)] whitespace-pre-wrap">{cmt.content}</p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {cmt.status !== 'approved' && (
                    <button
                      type="button"
                      onClick={() => setComments(moderateComment(cmt.id, 'approved'))}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-[11px] font-semibold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Duyệt</span>
                    </button>
                  )}
                  {cmt.status !== 'hidden' && (
                    <button
                      type="button"
                      onClick={() => setComments(moderateComment(cmt.id, 'hidden'))}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-[var(--line-2)] text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
                    >
                      <EyeOff className="w-3 h-3" />
                      <span>Ẩn</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setComments(deleteCommentById(cmt.id))}
                    title="Xóa bình luận"
                    className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted)] hover:text-[var(--bad)] hover:bg-[var(--bad)]/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
