import { Prisma, type PrismaClient, type Role, type RoomType } from '@prisma/client';
import { BusinessError } from '../../domain/error.js';
import type { BranchRepository, BranchWrite } from '../../application/ports/branches.js';

const staffSelect = { id: true, fullName: true, role: true, branchIds: true } as const;
const taken = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
    ? new BusinessError(409, 'Mã định danh hoặc mã chi nhánh đã tồn tại.')
    : error;

export class PrismaBranchRepository implements BranchRepository {
  constructor(private readonly client: PrismaClient) {}
  list(includeInactive: boolean) {
    return this.client.branch.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }
  async create(id: string, data: BranchWrite, capacities: Record<string, number>) {
    try {
      return await this.client.$transaction(async tx => {
        const branch = await tx.branch.create({ data: { id, ...data } });
        // Same transaction: hotel_room_nights_sync refuses a stay at a branch with no capacity row.
        await tx.hotelRoomCapacity.createMany({
          data: Object.entries(capacities).map(([roomType, capacity]) => ({
            branchId: id,
            roomType: roomType as RoomType,
            capacity,
          })),
        });
        return branch;
      });
    } catch (error) {
      throw taken(error);
    }
  }
  staff(roles: string[]) {
    return this.client.user.findMany({
      where: { role: { in: roles as Role[] } },
      select: staffSelect,
      orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
    });
  }
  assign(userId: string, roles: string[], branchIds: string[]) {
    return this.client.$transaction(async tx => {
      const user = await tx.user.findFirst({
        where: { id: userId, role: { in: roles as Role[] } },
        select: { id: true },
      });
      if (!user) return null;
      if ((await tx.branch.count({ where: { id: { in: branchIds } } })) !== branchIds.length)
        throw new BusinessError(422, 'Có chi nhánh không tồn tại.');
      return tx.user.update({ where: { id: userId }, data: { branchIds }, select: staffSelect });
    });
  }
  async update(id: string, data: Partial<BranchWrite>) {
    try {
      return await this.client.branch.update({
        where: { id },
        data: { ...data, directoryRevision: { increment: 1 } },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') return null;
      throw taken(error);
    }
  }
}
