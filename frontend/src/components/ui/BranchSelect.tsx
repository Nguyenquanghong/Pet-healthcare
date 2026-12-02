import { MapPin } from "lucide-react";
import type { BranchOption } from "../../types/branch";
import { Select } from "./Select";

// Branch choice for a booking form (pre-selected to the main branch by its page).
export function BranchSelect({ id, label = "Chi nhánh", branches, value, onChange, disabled, className }: {
  id?: string; label?: string; branches: BranchOption[]; value: string; onChange: (branchId: string) => void; disabled?: boolean; className?: string;
}) {
  const options = branches.map(branch => ({ value: branch.id, label: branch.name }));
  return <Select id={id} label={label} value={value} disabled={disabled} className={className} options={options} onChange={event => onChange(event.target.value)} />;
}

// Compact admin list filter: "all" (the default) adds no branchId to the list query.
// onActivate (focus or pointer down) lets a page load its branch list only on first use.
export function BranchFilter({ id, branches, value, onChange, onActivate }: { id: string; branches: BranchOption[]; value: string; onChange: (branchId: string) => void; onActivate?: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-xs font-bold text-slate-500 uppercase">Chi nhánh:</label>
      <select id={id} value={value} onChange={event => onChange(event.target.value)} onFocus={onActivate} onPointerDown={onActivate}
        className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold focus:border-primary focus:outline-none">
        <option value="all">Tất cả chi nhánh</option>
        {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
      </select>
    </div>
  );
}

// The branch of an item, shown only when it is not the main branch.
export function BranchBadge({ name }: { name: string | null }) {
  if (!name) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
      <MapPin size={10} /> {name}
    </span>
  );
}
