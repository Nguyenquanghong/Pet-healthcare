import type { Actor } from '../../domain/auth.js';
import type { BootstrapRepository } from '../ports/bootstrap.js';
import { BusinessError } from '../../domain/error.js';
import { isBranchId } from '@nipopeto/contracts';
import { branchFilter } from '../../domain/branchScope.js';

export class BootstrapService {
  constructor(private readonly repository: BootstrapRepository) {}

  // M1: `branchId` (dashboard only) narrows the hotel figures to one branch; absent keeps every branch.
  async load(actor: Actor, view: unknown = 'session', branchId?: unknown) {
    if (view !== 'session' && view !== 'dashboard') throw new BusinessError(422, 'Invalid bootstrap view.');
    if (branchId !== undefined && !isBranchId(branchId)) throw new BusinessError(422, 'Invalid branchId.');
    const isAdmin = actor.role !== 'owner';
    const ownerId = isAdmin ? undefined : actor.sub;
    const branch = branchFilter(actor, branchId as string | undefined);
    const data = await this.repository.load(isAdmin, ownerId, view, branch === 'none' ? { in: [] } : branch);
    return { currentOwnerId: ownerId ?? data.owners[0]?.id ?? '', ...data };
  }
}
