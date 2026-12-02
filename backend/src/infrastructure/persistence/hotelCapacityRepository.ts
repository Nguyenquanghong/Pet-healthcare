import type { PrismaClient } from '@prisma/client';
import { BusinessError } from '../../domain/error.js';
import type { HotelCapacityRepository } from '../../application/ports/hotelCapacity.js';

type RoomType = 'standard' | 'deluxe' | 'vip';

export class PrismaHotelCapacityRepository implements HotelCapacityRepository {
  constructor(private readonly client: PrismaClient) {}
  list(branchId = 'main') {
    return this.client.hotelRoomCapacity.findMany({ where: { branchId }, orderBy: { roomType: 'asc' } });
  }
  async branchExists(id: string) {
    return (await this.client.branch.count({ where: { id } })) > 0;
  }
  async set(roomType: string, capacity: number, from: Date, branchId = 'main') {
    try {
      return await this.client.$transaction(async tx => {
        // Waits for bookings that are creating nights of this branch and room type, and holds later ones until the
        // new capacity is committed (hotel_room_nights_sync takes the same key shared; 20261201000300).
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(740002, hashtext(${branchId}::text || '/' || ${roomType}::text))::text`;
        const saved = await tx.hotelRoomCapacity.update({
          where: { branchId_roomType: { branchId, roomType: roomType as RoomType } },
          data: { capacity },
        });
        // The nights in the order hotel_room_nights_sync locks them (a cancel or checkout takes no advisory lock), so
        // the two never lock the same nights in opposite orders. The UPDATE alone follows the physical order.
        await tx.$queryRaw`SELECT 1 FROM "hotel_room_nights" WHERE "branch_id" = ${branchId} AND "room_type" = ${roomType}::"RoomType" AND "night" >= ${from}::date ORDER BY "branch_id", "room_type", "night" FOR UPDATE`;
        await tx.hotelRoomNight.updateMany({
          where: { branchId, roomType: roomType as RoomType, night: { gte: from } },
          data: { capacity },
        });
        return saved;
      });
    } catch (error) {
      if (String((error as { message?: unknown })?.message ?? '').includes('hotel_room_nights_capacity_check'))
        throw new BusinessError(409, 'Không thể giảm sức chứa xuống dưới số phòng đã đặt của các đêm tới.');
      throw error;
    }
  }
}
