import { Clock, MapPin } from "lucide-react";
import { QueryStatus } from "../../ui/QueryStatus";
import { useBranchList } from "../../../services/useBranches";
import { openingStatus } from "../../../utils/openingHours";

// Longest list shown on the dashboard; the rest is summarised.
const MAX_BRANCHES = 3;

// Real branch data (name, address, opening hours) from GET /branches. There is no device location, so no distance
// is claimed; "open now" is shown only when the branch's hours are in the daily "HH:MM - HH:MM" form.
export function ClinicMapCard() {
  const query = useBranchList();
  const branches = query.data?.items ?? [];
  const shown = branches.slice(0, MAX_BRANCHES);
  const hidden = branches.length - shown.length;
  const now = Date.now();

  return (
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white" aria-label="Thông tin cơ sở">
      <div className="border-b border-slate-100 px-5 py-4">
        <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900"><MapPin size={18} className="text-primary" /> Địa điểm và giờ làm việc</h3>
      </div>
      <div className="p-5">
        <QueryStatus label="thông tin cơ sở" query={query} />
        {query.data && branches.length === 0 && <p className="text-sm text-slate-500">Chưa có thông tin cơ sở.</p>}
        <ul className="divide-y divide-slate-100">
          {shown.map(branch => {
            const status = openingStatus(branch.openingHours, now);
            return (
              <li key={branch.id} className="space-y-1.5 py-3 text-sm first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="font-semibold text-slate-900">{branch.name}</h4>
                  {status && (
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${status === "open" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-100 text-slate-500"}`}>
                      {status === "open" ? "Đang mở cửa" : "Ngoài giờ làm việc"}
                    </span>
                  )}
                </div>
                {branch.address && <p className="flex items-start gap-1.5 text-slate-600"><MapPin size={14} className="mt-0.5 shrink-0" /> {branch.address}</p>}
                {branch.openingHours && <p className="flex items-start gap-1.5 text-slate-600"><Clock size={14} className="mt-0.5 shrink-0" /> {branch.openingHours}</p>}
              </li>
            );
          })}
        </ul>
        {hidden > 0 && <p className="mt-3 text-xs text-slate-500">và {hidden} chi nhánh khác</p>}
      </div>
    </section>
  );
}
