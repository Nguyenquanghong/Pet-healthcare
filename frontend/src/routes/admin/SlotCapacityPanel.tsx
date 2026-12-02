import { useEffect, useRef, useState } from "react";
import { apiClient } from "../../services/apiClient";
import { useSession } from "../../store/SessionContext";
import type { ApiSchemas } from "../../types/generated/api";
import { MAIN_BRANCH_ID, type BranchOption } from "../../types/branch";
import { scopedBranches, useBranchChoice } from "../../services/useBranches";
import { BranchSelect } from "../../components/ui/BranchSelect";

type SlotCapacity = ApiSchemas["SlotCapacity"];
const groupLabels: Record<string, string> = { exam: "Khám bệnh", spa: "Spa" };
const CAPACITY_PATH = "/appointments/capacity";

// M2.1: places per 30-minute slot of each resource group at a branch (its own, else the chain
// default). Loaded only when opened, never on the refresh tick. Admins change it; other staff see
// it read-only (the server enforces the same rule). Staff limited to some branches (session branchIds)
// start on, and choose among, only those; any other branch answers 404.
export function SlotCapacityPanel({ branches }: { branches: BranchOption[] }) {
  const session = useSession();
  const canEdit = session.can("appointment.capacity.manage");
  const scope = session.user?.branchIds;
  const offered = scopedBranches(branches, scope);
  const [items, setItems] = useState<SlotCapacity[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const { branchId, setBranchId } = useBranchChoice(offered, scope);
  const [opened, setOpened] = useState(false);
  const latest = useRef(branchId);

  const load = async (branch = branchId) => {
    setError(""); latest.current = branch;
    try {
      const query = branch === MAIN_BRANCH_ID ? "" : `?${new URLSearchParams({ branchId: branch })}`;
      const { items } = await apiClient.get<{ branchId: string; items: SlotCapacity[] }>(`${CAPACITY_PATH}${query}`);
      if (latest.current !== branch) return;
      setItems(items);
      setDrafts(Object.fromEntries(items.map(item => [item.resourceGroup, String(item.capacity)])));
    } catch (reason) { if (latest.current === branch) setError(reason instanceof Error ? reason.message : "Không tải được sức chứa khung giờ."); }
  };

  // The choice moved to another offered branch after the panel opened (its default is not active): show that one.
  useEffect(() => {
    if (opened && latest.current !== branchId) { setItems(null); void load(branchId); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load reads the branch it is given
  }, [opened, branchId]);

  const save = async (resourceGroup: string) => {
    const capacity = Number(drafts[resourceGroup]);
    if (!Number.isInteger(capacity) || capacity < 0 || capacity > 1000) { setError("Sức chứa phải là số nguyên từ 0 đến 1000."); return; }
    setSaving(resourceGroup); setError(""); setNotice("");
    try {
      const body = branchId === MAIN_BRANCH_ID ? { capacity } : { capacity, branchId };
      const { capacity: saved } = await apiClient.patch<{ branchId: string; capacity: SlotCapacity }>(`${CAPACITY_PATH}/${encodeURIComponent(resourceGroup)}`, body);
      setItems(current => current?.map(item => item.resourceGroup === resourceGroup ? saved : item) ?? null);
      setNotice(`Đã lưu: ${groupLabels[resourceGroup] ?? resourceGroup} nhận ${saved.capacity} lịch mỗi khung giờ, áp dụng từ hôm nay.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Không lưu được sức chứa."); }
    finally { setSaving(null); }
  };

  return (
    <details className="mb-6 rounded-xl border border-slate-200 bg-white p-4" onToggle={event => { if (event.currentTarget.open) { setOpened(true); if (!items) void load(); } }}>
      <summary className="cursor-pointer text-sm font-bold text-slate-900">Sức chứa khung giờ khám / Spa theo chi nhánh</summary>
      <p className="mt-2 text-xs text-slate-500">Số lịch tối đa mỗi khung 30 phút. Chi nhánh chưa đặt riêng dùng mức mặc định toàn chuỗi; không giảm được xuống dưới số lịch đã đặt của các khung giờ tới.</p>
      {opened && offered.length > 1 && (
        <BranchSelect id="slot-capacity-branch" label="Chi nhánh áp dụng" className="mt-3 max-w-sm" branches={offered} value={branchId} disabled={saving !== null}
          onChange={next => { setBranchId(next); setItems(null); setNotice(""); void load(next); }} />
      )}
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
      {notice && <p className="mt-3 text-sm text-emerald-700">{notice}</p>}
      {items && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {items.map(item => (
            <label key={item.resourceGroup} className="rounded-lg border border-slate-200 p-3 text-sm">
              <span className="block font-semibold text-slate-800">{groupLabels[item.resourceGroup] ?? item.resourceGroup}</span>
              <span className="block text-xs text-slate-500">{item.custom ? `Riêng chi nhánh (mặc định ${item.defaultCapacity})` : "Mặc định toàn chuỗi"}</span>
              <div className="mt-2 flex items-center gap-2">
                <input type="number" min={0} max={1000} step={1} disabled={!canEdit || saving !== null} value={drafts[item.resourceGroup] ?? ""}
                  onChange={event => setDrafts(current => ({ ...current, [item.resourceGroup]: event.target.value }))}
                  aria-label={`Sức chứa ${groupLabels[item.resourceGroup] ?? item.resourceGroup}`} className="w-24 rounded-lg border border-slate-300 px-2 py-1" />
                {canEdit && <button type="button" disabled={saving !== null || drafts[item.resourceGroup] === String(item.capacity)} onClick={() => void save(item.resourceGroup)}
                  className="rounded-lg bg-primary px-3 py-1 text-xs font-bold text-white disabled:opacity-50">{saving === item.resourceGroup ? "Đang lưu…" : "Lưu"}</button>}
              </div>
            </label>
          ))}
        </div>
      )}
    </details>
  );
}
