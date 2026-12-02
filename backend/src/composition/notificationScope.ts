import type { Request } from 'express';
import { BRANCH_SCOPE_HEADER, branchAssignable } from '@nipopeto/contracts';
import { branchScope } from '../domain/branchScope.js';
import { signBranchScope } from '../lib/token.js';

// NOTIF-BRANCH-SCOPE (review 02/12): Notification keeps no accounts, so Core, which already read the account row for this
// request (currentAccount), proves the actor's branch scope to it. Chosen over asking Core on every inbox call (ADR-P15
// would gain one more Core round trip per request) and over a replicated assignment table (a new event, a migration and
// a lag in which a changed assignment still widens the inbox). The proof is signed with Core's key, so Notification needs
// no new credential and a client that reaches it directly cannot forge it; the proxy never copies this header from the
// client. Sent for every staff member and doctor (null branchIds = whole chain): Notification fails closed without it.
export function notificationScopeHeaders(req: Request): Record<string, string> {
  const actor = req.auth;
  if (!actor || !branchAssignable(actor.role)) return {};
  return { [BRANCH_SCOPE_HEADER]: signBranchScope(actor.sub, branchScope(actor)) };
}
