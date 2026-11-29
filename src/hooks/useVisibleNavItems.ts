import { useMemo } from 'react';
import { NAV_ITEMS } from '@/config/navigation';
import { isUserAdmin, useAuthStore } from '@/stores/auth';
import { usePermissionStore } from '@/stores/permissionStore';

/**
 * Các mục menu người dùng hiện tại được xem (theo phân quyền):
 * - "Phân quyền" / mục chỉ dành cho Admin: chỉ Admin thấy
 * - Admin thấy toàn bộ; nhân viên chỉ thấy module có quyền xem (view = true)
 */
export function useVisibleNavItems() {
  const user = useAuthStore((s) => s.user);
  const getRights = usePermissionStore((s) => s.getRights);
  // theo dõi thay đổi phân quyền (tải từ sheet / admin chỉnh)
  const permissions = usePermissionStore((s) => s.permissions);
  const userIsAdmin = isUserAdmin(user);

  return useMemo(() => {
    return NAV_ITEMS.filter((item) => {
      if (item.adminOnly || item.moduleId === 'phanQuyen') return userIsAdmin;
      if (userIsAdmin) return true;
      if (!user) return true;
      return getRights(user.id, item.moduleId).view;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, userIsAdmin, getRights, permissions]);
}

/**
 * "Trang chủ" của người dùng: Dashboard nếu được xem, không thì module đầu tiên được phép.
 * Trả về null nếu không có module nào được xem.
 */
export function useHomePath(): string | null {
  const items = useVisibleNavItems();
  if (items.some((i) => i.path === '/')) return '/';
  return items[0]?.path ?? null;
}

/** Người dùng hiện tại có được xem Dashboard không */
export function useCanViewDashboard(): boolean {
  return useVisibleNavItems().some((i) => i.path === '/');
}
