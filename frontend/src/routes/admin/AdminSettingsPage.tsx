import { Database, ShieldCheck } from "lucide-react";
import { AdminLayout } from "../../components/layout/admin/AdminLayout";
import { useDashboard } from '../../services/useDashboard';
import { QueryStatus } from '../../components/ui/QueryStatus';
import { useSession } from '../../store/SessionContext';
import { useBranchList } from '../../services/useBranches';
import { BranchInfoPanel } from './BranchInfoPanel';
import { BranchManagementPanel } from './BranchManagementPanel';
import { PasswordChangePanel } from './PasswordChangePanel';

export function AdminSettingsPage() {
  const { core, clinic, summary } = useDashboard();
  const canManageBranches = useSession().can('branch.manage');
  // One branch query for both panels, so an edit in the management panel also updates the read-only view.
  const branches = useBranchList({ includeInactive: canManageBranches });
  const metrics = [
    ["Chủ nuôi", summary.totals.owners ?? '—'],
    ["Thú cưng", summary.totals.pets ?? '—'],
    ["Lịch khám", summary.totals.appointments ?? '—'],
    ["Hồ sơ y tế", summary.totals.medicalRecords ?? '—'],
    ["Hotel booking", summary.totals.hotelBookings ?? '—'],
  ];

  return (
    <AdminLayout title="Cài đặt hệ thống">
      <QueryStatus label="thú cưng và lưu trú" query={core} />
      <QueryStatus label="lịch khám và bệnh án" query={clinic} />
      <div className="grid gap-6 lg:grid-cols-2">
        <BranchInfoPanel query={branches} />
        <PasswordChangePanel />

        <section className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-2">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900"><Database size={20} className="text-primary" /> Dữ liệu hệ thống</h2>
              <p className="mt-1 text-sm text-slate-500">Dữ liệu được lưu tập trung trong PostgreSQL và truy cập qua REST API có xác thực.</p>
            </div>
            <span className="inline-flex w-fit items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700"><ShieldCheck size={14} /> API protected</span>
          </div>
          <div className="mt-5 grid grid-cols-2 border-y border-slate-200 sm:grid-cols-5">
            {metrics.map(([label, value], index) => (
              <div key={label} className={`px-3 py-4 text-center ${index ? "border-l border-slate-200" : ""}`}>
                <p className="text-xs text-slate-500">{label}</p>
                <p className="mt-1 text-xl font-semibold text-slate-900">{value}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs leading-5 text-slate-500">Việc reset hoặc seed dữ liệu chỉ được thực hiện bằng lệnh quản trị ở backend, không thao tác từ trình duyệt.</p>
        </section>
        {canManageBranches && <BranchManagementPanel query={branches} />}
      </div>
    </AdminLayout>
  );
}
