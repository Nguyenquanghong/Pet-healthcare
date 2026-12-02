import { branchAssignable } from '@nipopeto/contracts';
import type { Actor } from './auth.js';
import { BusinessError } from './error.js';

// M2.2 multi-branch: a staff member or doctor can be assigned to some branches and then reads and changes only
// their bookings and invoices (who can be assigned: branchAssignable in @nipopeto/contracts).
export { branchAssignable };
export const branchScoped = (account: { role: unknown; branchIds?: string[] }) =>
  (account.branchIds?.length ?? 0) > 0 && branchAssignable(account.role);

// The branches an actor is limited to, or null for the whole chain.
export const branchScope = (actor: Pick<Actor, 'branchIds'>): string[] | null =>
  actor.branchIds?.length ? actor.branchIds : null;

// A row of a branch outside the actor's scope does not exist for them (404, as for another owner's row).
export function assertInBranchScope(actor: Pick<Actor, 'branchIds'>, branchId: string, notFound: string) {
  const scope = branchScope(actor);
  if (scope && !scope.includes(branchId)) throw new BusinessError(404, notFound);
}

// The branch filter of a list: the requested branch (when in scope), else every branch of the scope. 'none' when
// the requested branch is outside the scope, so the list is empty rather than a 403 that would reveal it exists.
export function branchFilter(
  actor: Pick<Actor, 'branchIds'>,
  requested?: string,
): { in: string[] } | string | undefined | 'none' {
  const scope = branchScope(actor);
  if (!scope) return requested;
  if (requested) return scope.includes(requested) ? requested : 'none';
  return { in: scope };
}
