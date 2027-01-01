import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, CloudOff, Loader2, RefreshCw } from 'lucide-react';
import type { OutboxSnapshot } from '../utils/syncOutbox';

interface AutoSaveIndicatorProps {
  snapshot: OutboxSnapshot;
  enabled: boolean;
  onRetryNow: () => void;
  onOpenCloudSync: () => void;
}

/**
 * Calm, unobtrusive top-bar indicator for background database auto-save.
 * Stays hidden when completely idle so it never clutters the reading workspace.
 */
export const AutoSaveIndicator: React.FC<AutoSaveIndicatorProps> = ({
  snapshot,
  enabled,
  onRetryNow,
  onOpenCloudSync,
}) => {
  const [showSavedToast, setShowSavedToast] = useState(false);

  useEffect(() => {
    if (!snapshot.lastFlushedAt || snapshot.pendingCount > 0 || snapshot.isFlushing) return;
    const age = Date.now() - snapshot.lastFlushedAt;
    if (age > 6000) return;
    setShowSavedToast(true);
    const timer = window.setTimeout(() => setShowSavedToast(false), 3200);
    return () => window.clearTimeout(timer);
  }, [snapshot.lastFlushedAt, snapshot.pendingCount, snapshot.isFlushing]);

  if (!enabled && snapshot.pendingCount === 0 && !snapshot.isFlushing) {
    return null;
  }

  // 1. Version conflict warning — click to open Cloud Sync dialog
  if (snapshot.conflictCount > 0 && !snapshot.isFlushing) {
    return (
      <button
        type="button"
        onClick={onOpenCloudSync}
        title={`${snapshot.lastError || 'Phát hiện xung đột phiên bản trên database'} — Nhấn để kiểm tra và xử lý`}
        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200 text-xs font-medium hover:bg-amber-500/20 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
      >
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline tabular-nums">
          Xung đột {snapshot.conflictCount} chương
        </span>
        <span className="sm:hidden tabular-nums">{snapshot.conflictCount}</span>
      </button>
    );
  }

  // 2. Actively flushing background queue
  if (snapshot.isFlushing) {
    const showProgress = snapshot.flushTotal > 1;
    return (
      <div
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-[var(--card)] border border-[var(--line)] text-[var(--muted)] text-xs font-medium shrink-0 whitespace-nowrap"
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-text)] shrink-0" />
        <span className="hidden sm:inline tabular-nums">
          {showProgress
            ? `Đang lưu ${Math.min(snapshot.flushCompleted, snapshot.flushTotal)}/${snapshot.flushTotal}…`
            : 'Đang lưu nền…'}
        </span>
        {showProgress && (
          <span className="sm:hidden tabular-nums">
            {Math.min(snapshot.flushCompleted, snapshot.flushTotal)}/{snapshot.flushTotal}
          </span>
        )}
      </div>
    );
  }

  // 3. Pending items waiting for retry / offline
  if (snapshot.failedCount > 0) {
    return (
      <button
        type="button"
        onClick={onRetryNow}
        title={`${snapshot.lastError || 'Chưa kết nối được database'} — Nhấn để thử lưu lại ngay`}
        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-200 text-xs font-medium hover:bg-rose-500/20 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
      >
        <CloudOff className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline tabular-nums">
          Lưu tạm · {snapshot.pendingCount} mục
        </span>
        <RefreshCw className="w-3 h-3 shrink-0 opacity-80" />
      </button>
    );
  }

  // 4. Queued briefly during debounce before auto-flush fires
  if (snapshot.pendingCount > 0) {
    return (
      <button
        type="button"
        onClick={onRetryNow}
        title="Đang chờ tự động lưu lên database — nhấn để lưu ngay"
        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-[var(--card)] border border-[var(--line)] text-[var(--muted)] text-xs font-medium hover:border-[var(--line-2)] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
      >
        <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
        <span className="hidden sm:inline tabular-nums">
          Chờ lưu ({snapshot.pendingCount})
        </span>
      </button>
    );
  }

  // 5. Brief confirmation right after completing a save
  if (showSavedToast) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-[var(--card)] border border-[var(--line)] text-[var(--accent-text)] text-xs font-medium shrink-0 whitespace-nowrap transition-opacity"
      >
        <Check className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">Đã tự lưu</span>
      </div>
    );
  }

  return null;
};
