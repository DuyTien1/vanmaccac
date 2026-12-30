import React from 'react';
import { AlertTriangle, RotateCcw, Home } from 'lucide-react';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  scopeLabel?: string;
  onGoHome?: () => void;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Đã xảy ra lỗi hiển thị không mong muốn.',
    };
  }

  componentDidCatch(error: Error): void {
    // Keep console diagnostic minimal for debugging without crashing the app shell
    console.error('[AppErrorBoundary]', this.props.scopeLabel || 'root', error);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="mx-auto max-w-lg my-16 px-6 py-8 rounded-2xl border border-[var(--line-2)] bg-[var(--card)] text-center space-y-4">
        <div className="mx-auto w-11 h-11 rounded-full bg-[#f3e1dc] dark:bg-[#32211e] text-[#b3342a] dark:text-[#f09a8a] flex items-center justify-center">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <div className="space-y-1.5">
          <h2 className="font-display text-2xl font-semibold text-[var(--ink)]">
            {this.props.scopeLabel
              ? `Không thể hiển thị ${this.props.scopeLabel}`
              : 'Đã xảy ra sự cố tạm thời'}
          </h2>
          <p className="text-xs leading-relaxed text-[var(--muted)]">
            Dữ liệu truyện và tiến độ đọc của bạn vẫn an toàn. Hãy thử tải lại khu vực này hoặc quay về trang chủ.
          </p>
          {this.state.errorMessage && (
            <p className="text-[11px] font-mono-code text-[var(--muted)]/80 pt-1 break-words">
              {this.state.errorMessage}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={this.handleReset}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:bg-[var(--accent-hi)] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Thử lại</span>
          </button>
          {this.props.onGoHome && (
            <button
              type="button"
              onClick={() => {
                this.handleReset();
                this.props.onGoHome?.();
              }}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full border border-[var(--line-2)] text-[var(--ink)] text-xs font-semibold hover:bg-[var(--card-2)] cursor-pointer"
            >
              <Home className="w-3.5 h-3.5" />
              <span>Về thư viện</span>
            </button>
          )}
        </div>
      </div>
    );
  }
}
