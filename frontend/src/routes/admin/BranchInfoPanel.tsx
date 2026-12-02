import { Building, Clock, MapPin, Phone } from "lucide-react";
import { QueryStatus } from "../../components/ui/QueryStatus";
import type { BranchListQuery } from "../../services/useBranches";

const orDash = (value: string | null) => value?.trim() || "—";

// Read-only view of the branches as the server holds them. A user without branch.manage only gets the active
// ones; the management panel below (admins) shows the same list, inactive branches included.
export function BranchInfoPanel({ query }: { query: BranchListQuery }) {
  const branches = query.data?.items ?? [];
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-6" aria-label="Thông tin cơ sở">
      <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold text-slate-900"><Building size={20} className="text-primary" /> Thông tin cơ sở</h2>
      <p className="mb-5 text-xs text-slate-500">Thông tin chi nhánh lấy từ hệ thống.</p>
      <QueryStatus label="thông tin cơ sở" query={query} />
      {query.data && branches.length === 0 && <p className="text-sm text-slate-500">Chưa có chi nhánh nào.</p>}
      <ul className="divide-y divide-slate-100">
        {branches.map(branch => (
          <li key={branch.id} className="py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">{branch.name}</h3>
              <span className="text-xs text-slate-500">({branch.code})</span>
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${branch.isActive ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-100 text-slate-500"}`}>{branch.isActive ? "Đang hoạt động" : "Ngừng hoạt động"}</span>
            </div>
            <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <div className="sm:col-span-2"><dt className="text-xs font-semibold text-slate-500">Địa chỉ</dt><dd className="mt-1 flex items-start gap-1.5 text-slate-700"><MapPin size={14} className="mt-0.5 shrink-0" /> {orDash(branch.address)}</dd></div>
              <div><dt className="text-xs font-semibold text-slate-500">Điện thoại</dt><dd className="mt-1 flex items-center gap-1.5 text-slate-700"><Phone size={14} className="shrink-0" /> {orDash(branch.phone)}</dd></div>
              <div><dt className="text-xs font-semibold text-slate-500">Giờ làm việc</dt><dd className="mt-1 flex items-center gap-1.5 text-slate-700"><Clock size={14} className="shrink-0" /> {orDash(branch.openingHours)}</dd></div>
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}
