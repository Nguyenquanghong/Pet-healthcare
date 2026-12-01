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
  return { branches, loading: query.loading, error: query.error };
}

// M2.2: a staff member or doctor limited to some branches (session `branchIds`) is offered only those; the server
// answers 404 for any other. Until the list loads (or when it fails) the scoped ids themselves stand in as options.
export function scopedBranches(branches: BranchOption[], branchIds?: string[]): BranchOption[] {
  if (!branchIds?.length) return branches;
  const allowed = branches.filter(branch => branchIds.includes(branch.id));
  return allowed.length ? allowed : branchIds.map(id => ({ id, name: id }));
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
