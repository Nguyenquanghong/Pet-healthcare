import type { Actor } from '../../domain/auth.js';
import { BusinessError } from '../../domain/error.js';
import { authorize } from '../../domain/authorization.js';
import { calendarDate } from '../../domain/validation.js';
import { isBranchId, notificationCategoryNames } from '@nipopeto/contracts';
import { branchFilter, branchScope } from '../../domain/branchScope.js';
import type { ListsRepository, ListQuery, ListResource } from '../ports/lists.js';

const statuses: Partial<Record<ListResource, readonly string[]>> = {
  appointments: ['pending', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'],
  hotelBookings: ['pending', 'confirmed', 'in_stay', 'checked_out', 'cancelled', 'rejected'],
  invoices: ['paid', 'unpaid', 'refunded'],
  notifications: ['sent', 'read'],
};
const choices: Record<string, readonly string[]> = {
  species: ['dog', 'cat', 'rabbit', 'other'],
  healthStatus: ['healthy', 'stable', 'vaccination_due', 'under_treatment', 'critical'],
  roomType: ['standard', 'deluxe', 'vip'],
  mode: ['unbilled'],
  statusGroup: ['pending', 'completed', 'cancelled'],
};
const allowed: Record<ListResource, string[]> = {
  owners: ['ownerId'],
  pets: ['ownerId', 'species', 'healthStatus'],
  appointments: ['ownerId', 'petId', 'status', 'statusGroup', 'category', 'date', 'mode', 'branchId'],
  hotelBookings: ['ownerId', 'petId', 'status', 'roomType', 'mode', 'branchId'],
  medicalRecords: ['ownerId', 'petId'],
  medicalImages: ['petId'],
  dailyCareNotes: ['bookingId', 'branchId'],
  notifications: ['status', 'category'],
  invoices: ['ownerId', 'petId', 'status', 'bookingId', 'branchId', 'appointmentId'],
};
export function parseListQuery(resource: ListResource, raw: Record<string, unknown>): ListQuery {
  const integer = (key: string, fallback: number, max: number) => {
    if (raw[key] === undefined) return fallback;
    if (typeof raw[key] !== 'string' || !/^[1-9]\d*$/.test(raw[key] as string))
      throw new BusinessError(422, `Invalid ${key}.`);
    const value = Number(raw[key]);
    if (!Number.isSafeInteger(value) || value > max) throw new BusinessError(422, `${key} exceeds ${max}.`);
    return value;
  };
  const result: ListQuery = { page: integer('page', 1, 1_000_000), pageSize: integer('pageSize', 20, 100) };
  for (const key of ['q', 'id', ...allowed[resource]]) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== 'string' || (raw[key] as string).length > (key === 'q' ? 100 : 128))
      throw new BusinessError(422, `Invalid ${key}.`);
    const value = (raw[key] as string).trim();
    if (!value || (value === 'all' && key !== 'q' && key !== 'id')) continue;
    const options =
      key === 'status'
        ? statuses[resource]
        : key === 'category'
          ? resource === 'appointments'
            ? ['medical', 'spa']
            : (notificationCategoryNames as readonly string[])
          : choices[key];
    if (options && !options.includes(value)) throw new BusinessError(422, `Invalid ${key}.`);
    if (key === 'date') calendarDate(value, 'date');
    if (key === 'branchId' && !isBranchId(value)) throw new BusinessError(422, 'Invalid branchId.');
    Object.assign(result, { [key]: value });
  }
  return result;
}

export class ListsService {
  constructor(private readonly repository: ListsRepository) {}
  async load(resource: ListResource, actor: Actor, raw: Record<string, unknown>) {
    if (resource === 'owners') authorize(actor, 'directory.read');
    const query = parseListQuery(resource, raw);
    const scope = {
      ...(actor.role === 'owner'
        ? { ownerId: actor.sub }
        : resource === 'notifications'
          ? { recipientRole: 'admin' }
          : {}),
      ...(branchScope(actor) ? { branchIds: branchScope(actor)! } : {}),
    };
    const result = await this.repository.page(resource, scope, query);
    return {
      ...result,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total: result.total,
        totalPages: Math.ceil(result.total / query.pageSize),
      },
    };
  }
  // Admins choose the responsible doctor of a medical record from this list.
  doctors(actor: Actor) {
    authorize(actor, 'directory.read');
    return this.repository.doctors();
  }
  // M1: `branchId` narrows the figures to one branch's invoices; absent sums every branch.
  async billingFigures(actor: Actor, rawMonth: unknown, branchId?: unknown) {
    authorize(actor, 'billing.audit');
    if (branchId !== undefined && !isBranchId(branchId)) throw new BusinessError(422, 'Invalid branchId.');
    if (rawMonth !== undefined && (typeof rawMonth !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(rawMonth)))
      throw new BusinessError(422, 'Invalid month.');
    const branch = branchFilter(actor, branchId as string | undefined);
    return this.repository.billingFigures(rawMonth as string | undefined, branch === 'none' ? { in: [] } : branch);
  }
  async calendar(actor: Actor, month: unknown, category: unknown) {
    if (typeof month !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month))
      throw new BusinessError(422, 'Invalid month.');
    if (category !== undefined && category !== 'medical' && category !== 'spa')
      throw new BusinessError(422, 'Invalid category.');
    return this.repository.calendar(
      actor.role === 'owner' ? { ownerId: actor.sub } : {},
      month,
      category as string | undefined,
    );
  }
}
