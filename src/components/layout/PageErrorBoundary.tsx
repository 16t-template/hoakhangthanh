import { Component, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { isChunkLoadError, reloadForNewVersion } from '@/lib/staleChunkReload';

interface Props {
  children: ReactNode;
  /** Đổi giá trị (vd. đường dẫn) để xoá trạng thái lỗi khi chuyển trang */
  resetKey?: string;
}
interface State {
  error: Error | null;
}

/**
 * Chặn lỗi của trang con: thay vì cả ứng dụng trắng tinh, hiện thông báo + nút Tải lại.
 * Lỗi do phiên bản cũ (vừa deploy bản mới) thì tự tải lại trang.
 */
export class PageErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[PageErrorBoundary]', error);
    if (isChunkLoadError(error)) reloadForNewVersion();
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const stale = isChunkLoadError(error);
    return (
      <div className="flex flex-col items-center justify-center gap-3 p-10 text-center">
        <p className="text-base font-semibold text-foreground">
          {stale ? 'Đã có phiên bản mới của ứng dụng' : 'Trang gặp lỗi khi hiển thị'}
        </p>
        <p className="max-w-md text-sm text-muted-foreground">
          {stale ? 'Bấm Tải lại để dùng phiên bản mới nhất.' : String(error.message || error)}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Tải lại trang
        </button>
      </div>
    );
  }
}

/** Bản dùng trong Router: tự xoá lỗi khi người dùng chuyển sang trang khác */
export function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <PageErrorBoundary resetKey={pathname}>{children}</PageErrorBoundary>;
}
