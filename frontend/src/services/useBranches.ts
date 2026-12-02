import { useEffect, useState } from "react";
import { useSession } from "../store/SessionContext";
import { FALLBACK_BRANCHES, MAIN_BRANCH_ID, type Branch, type BranchOption } from "../types/branch";
import { useApiQuery } from "./useApiQuery";

// Active branches, read once when the page mounts. Never polled and never on the
// refresh tick: branches change rarely and the polling allowlist excludes them.
// The list falls back to the main branch, so no form waits on (or fails with) it.
export function useBranches({ enabled = true }: { enabled?: boolean } = {}) {
  const { authRole } = useSession();
  const query = useApiQuery<{ items: Branch[] }>("/branches", { enabled: enabled && Boolean(authRole) });
  const loaded = query.data?.items ?? [];
  const branches: BranchOption[] = loaded.length ? loaded : FALLBACK_BRANCHES;
  // `records` keeps the loaded rows whole (address, phone, hours) for a page that prints them; empty until loaded.
  return { branches, records: loaded, loading: query.loading, error: query.error };
}

// Full branch records (address, phone, opening hours) for pages that show them. Read once, never polled. Every
// signed-in role may read the active ones; `includeInactive` needs branch.manage (the server answers 403 otherwise).
export type BranchListQuery = ReturnType<typeof useApiQuery<{ items: Branch[] }>>;
export function useBranchList({ includeInactive = false }: { includeInactive?: boolean } = {}): BranchListQuery {
  return useApiQuery<{ items: Branch[] }>(includeInactive ? "/branches?includeInactive=true" : "/branches");
}

// M2.2: a staff member or doctor limited to some branches (session `branchIds`) is offered only those that are
// active; the server answers 404 for any other branch and 409 for an inactive one. Until the list loads (or when it
// fails: useBranches then gives FALLBACK_BRANCHES) the scoped ids themselves stand in as options. Once it has loaded,
// only active branches of the scope remain, possibly none.
export function scopedBranches(branches: BranchOption[], branchIds?: string[]): BranchOption[] {
  if (!branchIds?.length) return branches;
  if (branches === FALLBACK_BRANCHES) return branchIds.map(id => ({ id, name: id }));
  return branches.filter(branch => branchIds.includes(branch.id));
}

// The branch a form works at, kept within `offered`: a default (or an earlier choice) that is no longer offered
// (e.g. the scope's first branch was suspended) moves to the first offered one, in the same render, so a request
// never names a branch the select does not show. `usable` is false when nothing can be offered.
export function useBranchChoice(offered: BranchOption[], branchIds?: string[]) {
  const [chosen, setChosen] = useState(() => defaultBranchId(branchIds));
  const first = offered[0]?.id;
  const valid = offered.some(branch => branch.id === chosen);
  useEffect(() => {
    if (!valid && first) setChosen(first);
  }, [valid, first]);
  return { branchId: valid || !first ? chosen : first, setBranchId: setChosen, usable: offered.length > 0 };
}

// The branch a form starts on: the first allowed one for a scoped user, else the main branch.
export function defaultBranchId(branchIds?: string[]): string {
  return branchIds?.[0] ?? MAIN_BRANCH_ID;
}

// The name to show on an item; nothing for the main branch or an item without one.
export function branchName(branches: BranchOption[], branchId: string | undefined): string | null {
  if (!branchId || branchId === MAIN_BRANCH_ID) return null;
  return branches.find(branch => branch.id === branchId)?.name ?? branchId;
}
