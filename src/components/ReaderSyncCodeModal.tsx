import React, { useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Loader2,
  RefreshCw,
  Smartphone,
  Unlink,
  X,
} from 'lucide-react';
import {
  buildSyncShareUrl,
  generateSyncCode,
  normalizeSyncCode,
} from '../utils/readerIdentity';

interface ReaderSyncCodeModalProps {
  isOpen: boolean;
  activeSyncCode: string | null;
  onClose: () => void;
  onLinkSyncCode: (code: string, isNew: boolean) => Promise<{ mergedCount: number }>;
  onSyncNow: () => Promise<{ mergedCount: number }>;
  onUnlink: () => void;
}

export const ReaderSyncCodeModal: React.FC<ReaderSyncCodeModalProps> = ({
  isOpen,
  activeSyncCode,
  onClose,
  onLinkSyncCode,
  onSyncNow,
  onUnlink,
}) => {
  const [inputCode, setInputCode] = useState('');
  const [busy, setBusy] = useState<'create' | 'link' | 'sync' | null>(null);
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const copyText = async (text: string, type: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      window.setTimeout(() => setCopiedType(null), 1800);
    } catch {
      setErrorMsg('Không thể sao chép tự động, bạn vui lòng chọn và sao chép thủ công.');
    }
  };

  const handleCreate = async () => {
    setBusy('create');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const code = generateSyncCode();
      const res = await onLinkSyncCode(code, true);
      setStatusMsg(
        res.mergedCount > 0
          ? `Đã tạo mã ${code} và sao lưu ${res.mergedCount} truyện lên mã này.`
          : `Đã tạo mã đồng bộ ${code}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tạo mã đồng bộ.');
    } finally {
      setBusy(null);
    }
  };

  const handleLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const normalized = normalizeSyncCode(inputCode);
    if (!normalized) {
      setErrorMsg('Mã chưa đúng định dạng (ví dụ: VMC-8K3P-29QM).');
      return;
    }
    setBusy('link');
    try {
      const res = await onLinkSyncCode(normalized, false);
      setInputCode('');
      setStatusMsg(
        res.mergedCount > 0
          ? `Đã liên kết ${normalized} và đồng bộ ${res.mergedCount} truyện.`
          : `Đã liên kết thành công với mã ${normalized}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể liên kết mã đồng bộ.');
    } finally {
      setBusy(null);
    }
  };

  const handleSync = async () => {
    setBusy('sync');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await onSyncNow();
      setStatusMsg(
        res.mergedCount > 0
          ? `Đã cập nhật tiến độ cho ${res.mergedCount} truyện.`
          : 'Tiến độ trên thiết bị này đã đồng bộ mới nhất.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể đồng bộ lúc này.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Đồng bộ tiến độ đọc không cần đăng nhập"
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[var(--card)] border border-[var(--line)] shadow-xl p-5 sm:p-6 space-y-5 text-[var(--ink)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-[var(--card-3)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold leading-snug">
                Tiến độ đọc riêng & Mã đồng bộ
              </h2>
              <p className="text-xs text-[var(--muted)]">
                Không cần đăng nhập hay tạo tài khoản
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-[var(--muted)]">
          Mặc định tiến độ đọc được lưu hoàn toàn riêng tư ngay trên thiết bị này, không dùng chung
          với người đọc khác. Nếu muốn đọc tiếp từ máy tính sang điện thoại, bạn chỉ cần tạo hoặc
          nhập một mã đồng bộ ngắn.
        </p>

        {activeSyncCode ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--line)] bg-[var(--card-2)] p-4 text-center space-y-2">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]">
                Mã đồng bộ đang liên kết
              </div>
              <div className="font-mono text-2xl font-semibold tracking-[0.14em] text-[var(--accent-text)] select-all">
                {activeSyncCode}
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void copyText(activeSyncCode, 'code')}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-xs font-medium hover:bg-[var(--card-3)] transition-colors cursor-pointer"
                >
                  {copiedType === 'code' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedType === 'code' ? 'Đã chép mã' : 'Chép mã'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void copyText(buildSyncShareUrl(activeSyncCode), 'link')}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-xs font-medium hover:bg-[var(--card-3)] transition-colors cursor-pointer"
                >
                  {copiedType === 'link' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedType === 'link' ? 'Đã chép link' : 'Chép link mở nhanh'}</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleSync()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-xl bg-[#203924] text-[var(--accent-ink)] text-xs font-semibold hover:bg-[#2a4a2f] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {busy === 'sync' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Đồng bộ ngay</span>
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  onUnlink();
                  setStatusMsg('Đã ngắt liên kết mã đồng bộ. Tiến độ trên máy vẫn được giữ nguyên.');
                  setErrorMsg(null);
                }}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl border border-[var(--line-2)] text-xs font-medium text-[var(--muted)] hover:text-rose-600 hover:border-rose-400/50 transition-colors cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>Ngắt</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleCreate()}
              className="w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl bg-[#203924] text-[var(--accent-ink)] text-xs font-semibold hover:bg-[#2a4a2f] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {busy === 'create' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Link2 className="w-4 h-4" />
              )}
              <span>Tạo mã đồng bộ mới</span>
            </button>

            <div className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
              <div className="h-px flex-1 bg-[var(--line)]" />
              <span>hoặc nhập mã từ thiết bị khác</span>
              <div className="h-px flex-1 bg-[var(--line)]" />
            </div>

            <form onSubmit={(e) => void handleLink(e)} className="flex items-center gap-2">
              <input
                type="text"
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value.toUpperCase())}
                placeholder="VMC-XXXX-XXXX"
                aria-label="Nhập mã đồng bộ"
                className="flex-1 h-10 px-3 rounded-xl border border-[var(--line-2)] bg-[var(--card-2)] font-mono text-sm tracking-wider placeholder:tracking-normal placeholder:font-sans focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={busy !== null || !inputCode.trim()}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl border border-[var(--line-2)] bg-[var(--card-3)] text-xs font-semibold text-[var(--accent-text)] hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer shrink-0"
              >
                {busy === 'link' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Liên kết</span>
              </button>
            </form>
          </div>
        )}

        {statusMsg && (
          <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2">
            {statusMsg}
          </p>
        )}
        {errorMsg && (
          <p className="text-xs text-rose-700 dark:text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
            {errorMsg}
          </p>
        )}
      </div>
    </div>
  );
};
