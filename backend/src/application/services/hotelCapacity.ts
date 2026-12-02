import { DEFAULT_BRANCH_ID, isBranchId } from '@nipopeto/contracts';
import type { Actor } from '../../domain/auth.js';
import { BusinessError } from '../../domain/error.js';
import { authorize } from '../../domain/authorization.js';
import { todayInVietnam } from '../../domain/validation.js';
import pricing from '../../domain/pricing.json' with { type: 'json' };
import type { HotelCapacityRepository } from '../ports/hotelCapacity.js';

// AQ-10: rooms per type. The database refuses any booking beyond it (trigger +
// CHECK on hotel_room_nights); an admin changes it for today and later nights.
// M1: per branch; a caller that names no branch reads and changes main, as before.
export class HotelCapacityService {
  constructor(private readonly repository: HotelCapacityRepository) {}

  // 422 for a malformed id, 404 for an unknown one; main is never looked up.
  private async branch(raw: unknown) {
    const branchId = raw === undefined || raw === '' ? DEFAULT_BRANCH_ID : raw;
    if (!isBranchId(branchId)) throw new BusinessError(422, 'Mã chi nhánh không hợp lệ.');
    if (branchId !== DEFAULT_BRANCH_ID && !(await this.repository.branchExists(branchId)))
      throw new BusinessError(404, 'Không tìm thấy chi nhánh.');
    return branchId;
  }

  async list(actor: Actor, branchId?: unknown) {
    authorize(actor, 'booking.manage');
    return this.repository.list(await this.branch(branchId));
  }

  async set(actor: Actor, roomType: string, input: { capacity?: unknown; branchId?: unknown }) {
    authorize(actor, 'hotel.capacity.manage');
    if (!Object.hasOwn(pricing.roomRates, roomType)) throw new BusinessError(404, 'Room type not found.');
    const capacity = input?.capacity;
    if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 0 || capacity > 1000)
      throw new BusinessError(422, 'Sức chứa phải là số nguyên từ 0 đến 1000.');
    const branchId = await this.branch(input?.branchId);
    return this.repository.set(roomType, capacity, new Date(`${todayInVietnam()}T00:00:00.000Z`), branchId);
  }
}
