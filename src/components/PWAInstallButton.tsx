import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center justify-center gap-1.5 font-semibold transition-colors cursor-pointer whitespace-nowrap ${
          compact
            ? 'h-9 w-9 rounded-full border border-[var(--line-2)] bg-[var(--card-2)] text-[var(--accent-text)] hover:bg-[var(--card)]'
            : 'w-full h-9 px-3 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent)]/10 text-[var(--accent-text)] hover:bg-[var(--accent)]/15 text-xs'
        }`}
        title="Cài đặt Vân Mặc Các như ứng dụng đọc offline"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        {!compact && <span>Cài ứng dụng</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center justify-center gap-1.5 font-semibold transition-colors cursor-pointer whitespace-nowrap ${
            compact
              ? 'h-9 w-9 rounded-full border border-[var(--line-2)] bg-[var(--card-2)] text-[var(--accent-text)] hover:bg-[var(--card)]'
              : 'w-full h-9 px-3 rounded-lg border border-[var(--line-2)] bg-[var(--card-2)] text-[var(--ink)] hover:bg-[var(--card)] text-xs'
          }`}
          title="Hướng dẫn cài lên màn hình chính iPhone/iPad"
        >
          <Share className="w-3.5 h-3.5 shrink-0" />
          {!compact && <span>Cài lên iOS</span>}
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-[var(--ink)]">
                    Cài Vân Mặc Các lên iPhone / iPad
                  </h3>
                  <p className="text-xs text-[var(--muted)] mt-0.5">
                    Mở toàn màn hình như ứng dụng đọc sách &amp; lưu chương offline.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1.5 rounded-lg text-[var(--muted)] hover:bg-[var(--card-2)] cursor-pointer"
                  aria-label="Đóng hướng dẫn"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-xs text-[var(--ink-2)] space-y-2 leading-relaxed list-decimal pl-4">
                <li>
                  Nhấn biểu tượng <strong>Chia sẻ (Share)</strong> ở thanh công cụ Safari.
                </li>
                <li>
                  Cuộn xuống và chọn <strong>Thêm vào Màn hình chính (Add to Home Screen)</strong>.
                </li>
                <li>
                  Nhấn <strong>Thêm</strong> ở góc phải trên để hoàn tất.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full h-9 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold cursor-pointer hover:opacity-90"
              >
                Đã hiểu
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
