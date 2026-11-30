import { useState } from "react";
import { apiClient } from "../../services/apiClient";
import type { ApiSchemas } from "../../types/generated/api";
import type { Branch } from "../../types/branch";

type StaffBranches = ApiSchemas["StaffBranches"];
const roleLabels: Record<string, string> = { doctor: "Bác sĩ", staff: "Nhân viên" };

// M2.2: an admin limits a staff member or doctor to some branches (none ticked = the whole chain). Loaded only when
// opened; the change takes effect on their next request (Core reads it from the account, the token is unchanged).
export function StaffBranchPanel({ branches }: { branches: Branch[] }) {
  const [staff, setStaff] = useState<StaffBranches[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async () => {
    setError("");
    try {
      const { items } = await apiClient.get<{ items: StaffBranches[] }>("/branches/staff");
      setStaff(items);
      setDrafts(Object.fromEntries(items.map(item => [item.id, item.branchIds])));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Không tải được danh sách nhân viên."); }
  };
  const toggle = (userId: string, branchId: string) =>
    setDrafts(current => {
      const ids = current[userId] ?? [];
      return { ...current, [userId]: ids.includes(branchId) ? ids.filter(id => id !== branchId) : [...ids, branchId] };
    });
  const save = async (person: StaffBranches) => {
    setSaving(person.id); setError(""); setNotice("");
    try {
      const { staff: saved } = await apiClient.put<{ staff: StaffBranches }>(`/branches/staff/${encodeURIComponent(person.id)}`, { branchIds: drafts[person.id] ?? [] });
      setStaff(current => current?.map(item => item.id === saved.id ? saved : item) ?? null);
      setNotice(saved.branchIds.length ? `Đã giới hạn ${saved.fullName} vào ${saved.branchIds.length} chi nhánh.` : `${saved.fullName} làm việc toàn chuỗi.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Không lưu được phân công."); }
    finally { setSaving(null); }
  };
  const same = (a: string[], b: string[]) => a.length === b.length && a.every(id => b.includes(id));

  return (
    <details className="mt-6 rounded-lg border border-slate-200 p-4" onToggle={event => { if (event.currentTarget.open && !staff) void load(); }}>
      <summary className="cursor-pointer text-sm font-bold text-slate-900">Phân công chi nhánh cho bác sĩ và nhân viên</summary>
      <p className="mt-2 text-xs text-slate-500">Không chọn chi nhánh nào = làm việc toàn chuỗi. Người được giới hạn chỉ thấy và thao tác lịch hẹn, lưu trú, hóa đơn của chi nhánh mình; quản trị viên luôn toàn chuỗi.</p>
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
      {notice && <p className="mt-3 text-sm text-emerald-700">{notice}</p>}
      {staff && staff.length === 0 && <p className="mt-3 text-sm text-slate-500">Chưa có bác sĩ hoặc nhân viên.</p>}
      {staff && staff.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100">
          {staff.map(person => {
            const draft = drafts[person.id] ?? [];
            return (
              <li key={person.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-sm">
                  <p className="font-semibold text-slate-900">{person.fullName} <span className="text-xs font-normal text-slate-500">({roleLabels[person.role] ?? person.role})</span></p>
                  <div className="mt-1 flex flex-wrap gap-3">
                    {branches.map(branch => (
                      <label key={branch.id} className="flex items-center gap-1 text-xs text-slate-700">
                        <input type="checkbox" checked={draft.includes(branch.id)} disabled={saving !== null} onChange={() => toggle(person.id, branch.id)}
                          aria-label={`${person.fullName} làm việc tại ${branch.name}`} />
                        {branch.name}
                      </label>
                    ))}
                  </div>
                </div>
                <button type="button" disabled={saving !== null || same(draft, person.branchIds)} onClick={() => void save(person)}
                  className="self-start rounded-lg bg-primary px-3 py-1 text-xs font-bold text-white disabled:opacity-50 sm:self-center">{saving === person.id ? "Đang lưu…" : "Lưu phân công"}</button>
              </li>
            );
          })}
        </ul>
      )}
    </details>
  );
}
