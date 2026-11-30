// M1 multi-branch: one rule for a branch id, shared by Core and Clinic. A branch id is a stable,
// chain-wide slug (never an auto-increment integer), the same rule as the branches_id_slug_check
// constraint, so a later split into regional deployment stamps keeps every reference valid.
// A request that names no branch belongs to DEFAULT_BRANCH_ID.
export const DEFAULT_BRANCH_ID = 'main';
export const BRANCH_ID_PATTERN = /^[a-z0-9-]{2,40}$/;
export function isBranchId(value: unknown): value is string {
  return typeof value === 'string' && BRANCH_ID_PATTERN.test(value);
}
