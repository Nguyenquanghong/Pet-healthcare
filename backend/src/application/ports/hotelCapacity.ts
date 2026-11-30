export type RoomCapacityValue = { roomType: string; capacity: number; updatedAt: Date };

export interface HotelCapacityRepository {
  // M1: rooms per type of one branch ('main' when the caller names none).
  list(branchId?: string): Promise<RoomCapacityValue[]>;
  // Sets the type's capacity and that of every night from `from` on, in one
  // transaction; 409 when one of those nights already holds more stays.
  set(roomType: string, capacity: number, from: Date, branchId?: string): Promise<RoomCapacityValue>;
  branchExists(id: string): Promise<boolean>;
}
