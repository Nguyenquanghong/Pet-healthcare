import { useState } from "react";
import { MapPin, Plus } from "lucide-react";
import { apiClient } from "../../services/apiClient";
import { useApiQuery } from "../../services/useApiQuery";
import { QueryStatus } from "../../components/ui/QueryStatus";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { MAIN_BRANCH_ID, type Branch, type BranchInput, type BranchPatch } from "../../types/branch";
import { StaffBranchPanel } from "./StaffBranchPanel";

type Draft = { id: string; code: string; name: string; address: string; phone: string; openingHours: string };
const emptyDraft: Draft = { id: "", code: "", name: "", address: "", phone: "", openingHours: "" };
const SLUG = /^[a-z0-9-]{2,40}$/;
const optional = (value: string) => value.trim() || null;
const toDraft = (branch: Branch): Draft => ({ id: branch.id, code: branch.code, name: branch.name, address: branch.address ?? "", phone: branch.phone ?? "", openingHours: branch.openingHours ?? "" });

function DraftFields({ draft, onChange, creating }: { draft: Draft; onChange: (draft: Draft) => void; creating: boolean }) {
  const field = (key: keyof Draft, label: string, placeholder = "") => (
    <Input id={`branch-${creating ? "new" : "edit"}-${key}`} label={label} placeholder={placeholder} value={draft[key]} onChange={event => onChange({ ...draft, [key]: event.target.value })} />
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {creating && field("id", "Mã định danh (slug)", "vd: cn2")}
      {field("code", "Mã chi nhánh", "vd: CN2")}
      {field("name", "Tên chi nhánh")}
      {field("address", "Địa chỉ")}
      {field("phone", "Điện thoại")}
      {field("openingHours", "Giờ làm việc", "vd: 08:00 - 20:00")}
    </div>
  );
}

// Multi-branch: admins (branch.manage) list every branch, inactive ones included,
// create one, edit its details and open or close it. The main branch stays open.
export function BranchManagementPanel() {
  const query = useApiQuery<{ items: Branch[] }>("/branches?includeInactive=true");
  const branches = query.data?.items ?? [];
  const [creating, setCreating] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const run = async (operation: () => Promise<unknown>, done: string, after: () => void) => {
    setBusy(true); setError(""); setNotice("");
    try { await operation(); after(); setNotice(done); await query.reload().catch(() => undefined); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Không lưu được chi nhánh."); }
    finally { setBusy(false); }
  };
  const create = (draft: Draft) => {
    if (!SLUG.test(draft.id)) return setError("Mã định danh chỉ gồm chữ thường, số và dấu gạch ngang (2–40 ký tự).");
    if (!draft.code.trim() || !draft.name.trim()) return setError("Cần nhập mã và tên chi nhánh.");
    const body: BranchInput = { id: draft.id, code: draft.code.trim(), name: draft.name.trim(), address: optional(draft.address), phone: optional(draft.phone), openingHours: optional(draft.openingHours) };
    void run(() => apiClient.post("/branches", body), `Đã tạo chi nhánh ${body.name}.`, () => setCreating(null));
  };
  const update = (draft: Draft) => {
    if (!draft.code.trim() || !draft.name.trim()) return setError("Cần nhập mã và tên chi nhánh.");
    const patch: BranchPatch = { code: draft.code.trim(), name: draft.name.trim(), address: optional(draft.address), phone: optional(draft.phone), openingHours: optional(draft.openingHours) };
    void run(() => apiClient.patch(`/branches/${encodeURIComponent(draft.id)}`, patch),
      `Đã lưu chi nhánh ${draft.name.trim()}.`, () => setEditing(null));
  };
  const toggle = (branch: Branch) => void run(() => apiClient.patch(`/branches/${encodeURIComponent(branch.id)}`, { isActive: !branch.isActive }),
    branch.isActive ? `Đã ngừng hoạt động ${branch.name}.` : `Đã mở lại ${branch.name}.`, () => undefined);

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-2" aria-label="Quản lý chi nhánh">
      <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900"><MapPin size={20} className="text-primary" /> Chi nhánh</h2>
          <p className="mt-1 text-sm text-slate-500">Chi nhánh ngừng hoạt động không nhận lịch hẹn hay đặt phòng mới. Cơ sở chính luôn hoạt động.</p>
        </div>
        {!creating && <Button icon={<Plus size={16} />} disabled={busy} onClick={() => { setCreating(emptyDraft); setEditing(null); setError(""); }}>Thêm chi nhánh</Button>}
      </div>
      <QueryStatus label="danh sách chi nhánh" query={query} />
      {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
      {notice && <p className="mb-3 text-sm text-emerald-700">{notice}</p>}
      {creating && (
        <div className="mb-4 space-y-3 rounded-lg border border-slate-200 p-4">
          <DraftFields draft={creating} onChange={setCreating} creating />
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => create(creating)}>{busy ? "Đang lưu…" : "Tạo chi nhánh"}</Button>
            <Button variant="outline" disabled={busy} onClick={() => setCreating(null)}>Hủy</Button>
          </div>
        </div>
      )}
      <ul className="divide-y divide-slate-100">
        {branches.map(branch => (
          <li key={branch.id} className="py-3">
            {editing?.id === branch.id ? (
              <div className="space-y-3">
                <DraftFields draft={editing} onChange={setEditing} creating={false} />
                <div className="flex gap-2">
                  <Button disabled={busy} onClick={() => update(editing)}>{busy ? "Đang lưu…" : "Lưu thay đổi"}</Button>
                  <Button variant="outline" disabled={busy} onClick={() => setEditing(null)}>Hủy</Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                <div className="text-sm">
                  <p className="font-semibold text-slate-900">{branch.name} <span className="text-xs font-normal text-slate-500">({branch.code} · {branch.id})</span></p>
                  <p className="text-xs text-slate-500">{[branch.address, branch.phone, branch.openingHours].filter(Boolean).join(" · ") || "Chưa có địa chỉ và liên hệ"}</p>
                  <span className={`mt-1 inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${branch.isActive ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-100 text-slate-500"}`}>{branch.isActive ? "Đang hoạt động" : "Ngừng hoạt động"}</span>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => { setEditing(toDraft(branch)); setCreating(null); setError(""); }}>Sửa</Button>
                  {branch.id !== MAIN_BRANCH_ID && (
                    <Button size="sm" variant={branch.isActive ? "danger" : "outline"} disabled={busy} onClick={() => toggle(branch)}>{branch.isActive ? "Ngừng hoạt động" : "Mở lại"}</Button>
                  )}
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      <StaffBranchPanel branches={branches} />
    </section>
  );
}
