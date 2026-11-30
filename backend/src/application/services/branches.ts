import { DEFAULT_BRANCH_ID, isBranchId, roles } from '@nipopeto/contracts';
import { branchAssignable } from '../../domain/branchScope.js';
import type { Actor } from '../../domain/auth.js';
import { BusinessError } from '../../domain/error.js';
import { authorize } from '../../domain/authorization.js';
import { booleanValue, objectInput, optionalText, requiredText } from '../../domain/validation.js';
import type { BranchRepository, BranchWrite } from '../ports/branches.js';

// The room capacities a new branch starts with (the AQ-10 defaults of main); an admin changes
// them afterwards through PUT /api/hotel-capacity/{roomType} with the branchId.
export const DEFAULT_ROOM_CAPACITIES = { standard: 10, deluxe: 5, vip: 2 } as const;
const FIELDS = ['code', 'name', 'address', 'phone', 'openingHours', 'isActive'];
const CODE = /^[A-Za-z0-9-]+$/;

function fields(input: Record<string, unknown>, partial: boolean): Partial<BranchWrite> {
  const out: Partial<BranchWrite> = {};
  const has = (key: string) => !partial || Object.hasOwn(input, key);
  if (has('code')) {
    const code = requiredText(input.code, 'code', 40);
    if (!CODE.test(code)) throw new BusinessError(422, 'Mã chi nhánh chỉ gồm chữ, số và dấu gạch ngang.');
    out.code = code.toUpperCase();
  }
  if (has('name')) out.name = requiredText(input.name, 'name', 120);
  if (has('address')) out.address = optionalText(input.address, 'address', 300);
  if (has('phone')) out.phone = optionalText(input.phone, 'phone', 30);
  if (has('openingHours')) out.openingHours = optionalText(input.openingHours, 'openingHours', 120);
  if (has('isActive')) out.isActive = input.isActive === undefined ? true : booleanValue(input.isActive, 'isActive');
  return out;
}
const unknownFields = (input: Record<string, unknown>, extra: string[] = []) => {
  const names = Object.keys(input).filter(key => !FIELDS.includes(key) && !extra.includes(key));
  if (names.length) throw new BusinessError(422, 'Unknown branch fields: ' + names.join(', ') + '.');
};

// M2.2: the roles that can be limited to branches (booking.manage without branch.manage), from the matrix.
const assignableRoles = () => roles.filter(branchAssignable);

export class BranchesService {
  constructor(private readonly repository: BranchRepository) {}

  // Every signed-in role reads the active branches (to choose where to book); inactive ones only with branch.manage.
  async list(actor: Actor, includeInactive?: unknown) {
    if (includeInactive !== undefined && includeInactive !== 'true' && includeInactive !== 'false')
      throw new BusinessError(422, 'Invalid includeInactive.');
    if (includeInactive === 'true') authorize(actor, 'branch.manage');
    return this.repository.list(includeInactive === 'true');
  }

  async create(actor: Actor, input: unknown) {
    authorize(actor, 'branch.manage');
    objectInput(input);
    unknownFields(input, ['id']);
    if (!isBranchId(input.id))
      throw new BusinessError(422, 'Mã định danh chi nhánh phải gồm 2–40 ký tự a-z, 0-9 hoặc dấu gạch ngang.');
    return this.repository.create(input.id, fields(input, false) as BranchWrite, { ...DEFAULT_ROOM_CAPACITIES });
  }

  async staff(actor: Actor) {
    authorize(actor, 'branch.manage');
    return this.repository.staff(assignableRoles());
  }

  // Empty branchIds gives the whole chain back.
  async assign(actor: Actor, userId: string, input: unknown) {
    authorize(actor, 'branch.manage');
    objectInput(input);
    const ids = input.branchIds;
    if (
      Object.keys(input).some(key => key !== 'branchIds') ||
      !Array.isArray(ids) ||
      ids.length > 50 ||
      !ids.every(isBranchId) ||
      new Set(ids).size !== ids.length
    )
      throw new BusinessError(422, 'branchIds phải là danh sách mã chi nhánh không trùng (tối đa 50).');
    const saved = await this.repository.assign(userId, assignableRoles(), ids as string[]);
    if (!saved) throw new BusinessError(404, 'Không tìm thấy bác sĩ hoặc nhân viên.');
    return saved;
  }

  async update(actor: Actor, id: string, input: unknown) {
    authorize(actor, 'branch.manage');
    objectInput(input);
    if (Object.hasOwn(input, 'id')) throw new BusinessError(422, 'Mã định danh chi nhánh không thể thay đổi.');
    unknownFields(input);
    const data = fields(input, true);
    if (!Object.keys(data).length) throw new BusinessError(422, 'Nothing to change.');
    if (!isBranchId(id)) throw new BusinessError(404, 'Không tìm thấy chi nhánh.');
    if (id === DEFAULT_BRANCH_ID && data.isActive === false)
      throw new BusinessError(409, 'Không thể tạm ngừng cơ sở chính.');
    const saved = await this.repository.update(id, data);
    if (!saved) throw new BusinessError(404, 'Không tìm thấy chi nhánh.');
    return saved;
  }
}
