import { useEffect, useRef, useState } from "react";
import { apiClient } from "../../services/apiClient";
import { useSession } from "../../store/SessionContext";
import type { ApiSchemas } from "../../types/generated/api";
import { MAIN_BRANCH_ID, type BranchOption } from "../../types/branch";
import { BranchSelect } from "../../components/ui/BranchSelect";
import { scopedBranches, useBranchChoice } from "../../services/useBranches";

type RoomCapacity = ApiSchemas["RoomCapacity"];
const roomLabels: Record<RoomCapacity["roomType"], string> = { standard: "Standard", deluxe: "Deluxe", vip: "VIP" };

// AQ-10: rooms per type; the database refuses any booking beyond them. Loaded only
// when opened, so the bookings page makes no extra request. Admins change it;
// other staff see it read-only (the server enforces the same rule). Rooms are per
// branch; the main branch keeps the original requests (no branchId) and the branch
// list comes from the page, which loads it only when the panel opens (onOpen). Staff limited to some
// branches (session branchIds) start on, and choose among, only those; any other branch answers 404.
export function HotelCapacityPanel({ branches, onOpen }: { branches: BranchOption[]; onOpen?: () => void }) {
  const session = useSession();
  const canEdit = session.can("hotel.capacity.manage");
  const scope = session.user?.branchIds;
  const offered = scopedBranches(branches, scope);
  const [items, setItems] = useState<RoomCapacity[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const { branchId, setBranchId } = useBranchChoice(offered, scope);
  const isMain = branchId === MAIN_BRANCH_ID;
  const [opened, setOpened] = useState(false);
  const latest = useRef(branchId);

  const load = async (branch = branchId) => {
    setError(""); latest.current = branch;
    try {
      const query = branch === MAIN_BRANCH_ID ? "" : `?${new URLSearchParams({ branchId: branch })}`;
      const { items } = await apiClient.get<{ items: RoomCapacity[] }>(`/hotel-capacity${query}`);
      if (latest.current !== branch) return;
      setItems(items);
      setDrafts(Object.fromEntries(items.map(item => [item.roomType, String(item.capacity)])));
    } catch (reason) { if (latest.current === branch) setError(reason instanceof Error ? reason.message : "Không tải được sức chứa phòng."); }
  };

  // The choice moved to another offered branch after the panel opened (its default is not active): show that one.
  useEffect(() => {
    if (opened && latest.current !== branchId) { setItems(null); void load(branchId); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load reads the branch it is given
  }, [opened, branchId]);

  const save = async (roomType: RoomCapacity["roomType"]) => {
    const capacity = Number(drafts[roomType]);
    if (!Number.isInteger(capacity) || capacity < 0 || capacity > 1000) { setError("Sức chứa phải là số nguyên từ 0 đến 1000."); return; }
    setSaving(roomType); setError(""); setNotice("");
    try {
      const { capacity: saved } = await apiClient.put<{ capacity: RoomCapacity }>(`/hotel-capacity/${roomType}`, isMain ? { capacity } : { capacity, branchId });
      setItems(current => current?.map(item => item.roomType === roomType ? saved : item) ?? null);
      setNotice(`Đã lưu: ${roomLabels[roomType]} còn ${saved.capacity} phòng mỗi đêm, áp dụng từ hôm nay.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Không lưu được sức chứa."); }
    finally { setSaving(null); }
  };

  return (
    <details className="mb-6 rounded-xl border border-slate-200 bg-white p-4" onToggle={event => { if (event.currentTarget.open) { setOpened(true); onOpen?.(); if (!items) void load(); } }}>
      <summary className="cursor-pointer text-sm font-bold text-slate-900">Sức chứa phòng theo loại (mỗi đêm)</summary>
      <p className="mt-2 text-xs text-slate-500">Booking chờ xác nhận, đã xác nhận và đang lưu trú đều giữ chỗ. Hệ thống từ chối booking vượt sức chứa; không giảm được xuống dưới số đã đặt của các đêm tới.</p>
      {opened && offered.length > 1 && (
        <BranchSelect id="capacity-branch" label="Chi nhánh áp dụng" className="mt-3 max-w-sm" branches={offered} value={branchId} disabled={saving !== null}
          onChange={next => { setBranchId(next); setItems(null); setNotice(""); void load(next); }} />
      )}
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
      {notice && <p className="mt-3 text-sm text-emerald-700">{notice}</p>}
      {items && (
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {items.map(item => (
            <label key={item.roomType} className="rounded-lg border border-slate-200 p-3 text-sm">
              <span className="block font-semibold text-slate-800">{roomLabels[item.roomType]}</span>
              <div className="mt-2 flex items-center gap-2">
                <input type="number" min={0} max={1000} step={1} disabled={!canEdit || saving !== null} value={drafts[item.roomType] ?? ""}
                  onChange={event => setDrafts(current => ({ ...current, [item.roomType]: event.target.value }))}
                  aria-label={`Sức chứa ${roomLabels[item.roomType]}`} className="w-24 rounded-lg border border-slate-300 px-2 py-1" />
                {canEdit && <button type="button" disabled={saving !== null || drafts[item.roomType] === String(item.capacity)} onClick={() => void save(item.roomType)}
                  className="rounded-lg bg-primary px-3 py-1 text-xs font-bold text-white disabled:opacity-50">{saving === item.roomType ? "Đang lưu…" : "Lưu"}</button>}
              </div>
            </label>
          ))}
        </div>
      )}
    </details>
  );
}
