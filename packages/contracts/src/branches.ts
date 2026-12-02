// M1 multi-branch: one rule for a branch id, shared by Core and Clinic. A branch id is a stable,
// chain-wide slug (never an auto-increment integer), the same rule as the branches_id_slug_check
// constraint, so a later split into regional deployment stamps keeps every reference valid.
// A request that names no branch belongs to DEFAULT_BRANCH_ID.
export const DEFAULT_BRANCH_ID = 'main';
export const BRANCH_ID_PATTERN = /^[a-z0-9-]{2,40}$/;
import { allows } from './permissions.js';

// M2.2: who can be limited to some branches: those who manage bookings (booking.manage) but not the chain
// (branch.manage, the admin). Owners are scoped by ownership, never by branch.
export const branchAssignable = (role: unknown) => allows(role, 'booking.manage') && !allows(role, 'branch.manage');

// NOTIF-BRANCH-SCOPE (review 02/12): how Core proves a staff member's branch scope to Notification. The header holds a
// short-lived RS256 token (claims: use, sub, branchIds: string[] | null) signed with the key that signs the sign-in tokens.
export const BRANCH_SCOPE_HEADER = 'x-branch-scope';
export const BRANCH_SCOPE_USE = 'notification-branch-scope';

export function isBranchId(value: unknown): value is string {
  return typeof value === 'string' && BRANCH_ID_PATTERN.test(value);
}
