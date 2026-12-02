import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from '@/components/layout/AppLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Spinner } from '@/components/ui/Feedback';
import { useAuthStore } from '@/stores/auth';
import LoginPage from '@/modules/auth/LoginPage';
import { pageLoaders, preloadRoute } from '@/modules/routeLoaders';
import { withStaleReload } from '@/lib/staleChunkReload';
import { RoutedErrorBoundary } from '@/components/layout/PageErrorBoundary';
import { useCanViewDashboard, useHomePath } from '@/hooks/useVisibleNavItems';

const DashboardPage = lazy(withStaleReload(pageLoaders.dashboard));
const DonHangPage = lazy(withStaleReload(pageLoaders.donHang));
const DonHangNCCPage = lazy(withStaleReload(pageLoaders.donHangNcc));
const HoaPage = lazy(withStaleReload(pageLoaders.hoa));
const TonKhoPage = lazy(withStaleReload(pageLoaders.tonKho));
const TonNgayPage = lazy(withStaleReload(pageLoaders.tonNgay));
const NCCPage = lazy(withStaleReload(pageLoaders.ncc));
const NPPPage = lazy(withStaleReload(pageLoaders.npp));
const CongNoPage = lazy(withStaleReload(pageLoaders.congNo));
const CongNoNCCPage = lazy(withStaleReload(pageLoaders.congNoNcc));
const ThuChiPage = lazy(withStaleReload(pageLoaders.thuChi));
const NhanVienPage = lazy(withStaleReload(pageLoaders.nhanVien));
const PhanQuyenPage = lazy(withStaleReload(pageLoaders.phanQuyen));
const CaiDatPage = lazy(withStaleReload(pageLoaders.caiDat));

const PAGE_FALLBACK = (
  <div className="flex-1 flex items-center justify-center py-20">
    <Spinner text="Đang tải dữ liệu..." />
  </div>
);

export default function App() {
  const { user } = useAuthStore();

  useEffect(() => {
    if (!user) return;
    const paths = ['/don-hang', '/don-hang-ncc', '/cong-no', '/cong-no-ncc', '/hoa', '/nha-phan-phoi', '/nha-cung-cap', '/ton-kho', '/ton-ngay', '/thu-chi', '/nhan-vien', '/phan-quyen'];
    let cancelled = false;
    let timer = 0;
    let index = 0;
    const loadNext = () => {
      if (cancelled || index >= paths.length) return;
      const target = paths[index++];
      const pending = preloadRoute(target);
      void pending?.finally(() => {
        timer = window.setTimeout(loadNext, 180);
      });
    };
    const idleId = window.requestIdleCallback
      ? window.requestIdleCallback(loadNext, { timeout: 2500 })
      : window.setTimeout(loadNext, 800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (window.cancelIdleCallback) window.cancelIdleCallback(idleId);
      else window.clearTimeout(idleId);
    };
  }, [user]);

  if (!user) {
    return (
      <>
        <LoginPage />
        <ConfirmDialog />
      </>
    );
  }

  return (
    <BrowserRouter
      basename={import.meta.env.BASE_URL.replace(/\/$/, '') || '/'}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AppLayout>
        <RoutedErrorBoundary>
        <Suspense fallback={PAGE_FALLBACK}>
          <Routes>
            <Route path="/" element={<HomeRoute />} />
            <Route path="/dashboard" element={<HomeRoute />} />
            <Route path="/don-hang" element={<DonHangPage />} />
            <Route path="/don-hang-ncc" element={<DonHangNCCPage />} />
            <Route path="/don-hang-nha-cung-cap" element={<DonHangNCCPage />} />
            <Route path="/hoa" element={<HoaPage />} />
            <Route path="/danh-sach-hoa" element={<HoaPage />} />
            <Route path="/ton-kho" element={<TonKhoPage />} />
            <Route path="/ton-ngay" element={<TonNgayPage />} />
            <Route path="/kiem-ton-ngay" element={<TonNgayPage />} />
            <Route path="/nha-cung-cap" element={<NCCPage />} />
            <Route path="/ncc" element={<NCCPage />} />
            <Route path="/nha-phan-phoi" element={<NPPPage />} />
            <Route path="/npp" element={<NPPPage />} />
            <Route path="/cong-no" element={<CongNoPage />} />
            <Route path="/quan-ly-cong-no" element={<CongNoPage />} />
            <Route path="/cong-no-ncc" element={<CongNoNCCPage />} />
            <Route path="/quan-ly-cong-no-ncc" element={<CongNoNCCPage />} />
            <Route path="/thu-chi" element={<ThuChiPage />} />
            <Route path="/nhan-vien" element={<NhanVienPage />} />
            <Route path="/phan-quyen" element={<PhanQuyenPage />} />
            <Route path="/cai-dat" element={<CaiDatPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
        </RoutedErrorBoundary>
      </AppLayout>
      <ConfirmDialog />
    </BrowserRouter>
  );
}

/**
 * Trang chủ theo quyền: có quyền xem Dashboard → Dashboard;
 * không có → chuyển sang module đầu tiên được phép (không cho mở Dashboard bằng nút "Trang chủ" / gõ link).
 */
function HomeRoute() {
  const canView = useCanViewDashboard();
  const home = useHomePath();
  if (canView) return <DashboardPage />;
  if (home && home !== '/') return <Navigate to={home} replace />;
  return (
    <div className="p-8 text-center text-sm text-muted-foreground">
      Tài khoản chưa được cấp quyền xem module nào. Vui lòng liên hệ Quản trị viên.
    </div>
  );
}
