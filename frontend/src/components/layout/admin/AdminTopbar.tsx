import { Bell } from "lucide-react";
import { NavLink } from "react-router-dom";
import { adminNav } from "../../../constants/navigation";
import { useAppStore } from "../../../store/AppStoreProvider";
import { useSession } from "../../../store/SessionContext";
import { MobileBottomNav } from "../MobileBottomNav";
import { NotificationBadge } from '../NotificationBadge';

interface AdminTopbarProps {
  title: string;
}

export function AdminTopbar({ title }: AdminTopbarProps) {
  const { user } = useAppStore();
  // The scope this account works in, from the session (no extra GET /branches: pages read the list once); never a
  // fixed clinic name.
  const branchIds = useSession().user?.branchIds;
  const scope = branchIds?.length ? `Chi nhánh được phân công: ${branchIds.join(", ")}` : "Toàn chuỗi";

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
      <div className="flex min-h-14 items-center justify-between gap-3 px-4 sm:min-h-16 sm:px-6 lg:px-8">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold text-slate-950 sm:text-xl">{title}</h1>
          <p className="hidden truncate text-xs text-slate-500 sm:block">{scope}</p>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden text-right sm:block">
            <p className="text-sm font-medium text-slate-800">{user?.fullName}</p>
            <p className="text-xs text-slate-500">{user?.role === 'doctor' ? 'Bác sĩ' : user?.role === 'staff' ? 'Nhân viên' : 'Quản trị viên'}</p>
          </div>
          <NavLink
            id="admin-topbar-bell"
            to="/admin/notifications"
            aria-label="Thông báo quản trị"
            className="relative flex h-11 w-11 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 sm:h-9 sm:w-9"
          >
            <Bell size={18} />
            <NotificationBadge className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white" />
          </NavLink>
        </div>
      </div>

      <MobileBottomNav items={adminNav} />
    </header>
  );
}
