import { BookingLifecycleService, type LifecycleInput, type UndoInput } from './bookingLifecycle.js';
import type { Actor } from '../../domain/auth.js';
import { BusinessError } from '../../domain/error.js';
import { authorize } from '../../domain/authorization.js';
import { todayInVietnam as vietnamDate } from '../../domain/validation.js';
import { createHash } from 'node:crypto';
import { DEFAULT_BRANCH_ID, isBranchId } from '@nipopeto/contracts';
import { assertInBranchScope, branchScope } from '../../domain/branchScope.js';
import pricing from '../../domain/pricing.json' with { type: 'json' };
import type { HotelDependencies, HotelBookingValue, CareNoteValue } from '../ports/hotelBookings.js';

export type HotelCreateInput = {
  petId?: string;
  checkIn?: string;
  checkOut?: string;
  roomType?: string;
  serviceKeys?: unknown;
  ownerNote?: unknown;
  requestKey?: string;
  // M1: optional; absent (or empty) books at main, as every client did before.
  branchId?: unknown;
};
export type HotelStatusInput = LifecycleInput;
export type CareNoteInput = { note?: string; eatingStatus?: string; mood?: string; visibleToOwner?: boolean };

const roomRates: Record<string, number> = pricing.roomRates;
const serviceRates: Record<string, number> = pricing.hotelServiceRates;
const requestFingerprint = (fields: Record<string, unknown>) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const statuses = ['pending', 'confirmed', 'in_stay', 'checked_out', 'cancelled', 'rejected'];

export class HotelBookingsService {
  constructor(
    private readonly deps: HotelDependencies,
    private readonly lifecycle: BookingLifecycleService,
  ) {}

  list(actor: Actor, requestedOwnerId?: string) {
    return this.deps.bookings.list(actor.role === 'owner' ? actor.sub : requestedOwnerId);
  }
  async find(actor: Actor, id: string) {
    const booking = await this.deps.bookings.find(id);
    if (!booking || (actor.role === 'owner' && booking.ownerId !== actor.sub))
      throw new BusinessError(404, 'Không tìm thấy đặt phòng.');
    assertInBranchScope(actor, booking.branchId, 'Không tìm thấy đặt phòng.');
    return booking;
  }

  // M1: the branch a stay is booked at: main when the request names none (never looked up: it always exists and is
  // active, so a client without branchId reads nothing new); 422 malformed, 404 unknown, 409 inactive. Only a branch
  // other than main enters the request fingerprint, so a stored main request replays unchanged and the same request
  // key sent for another branch is a different request (409).
  // M2.2: a scoped staff member books only at their branches (another branch does not exist for them).
  private async bookingBranch(raw: unknown, actor: Actor) {
    const branchId = raw === undefined || raw === null || raw === '' ? DEFAULT_BRANCH_ID : raw;
    if (!isBranchId(branchId)) throw new BusinessError(422, 'Mã chi nhánh không hợp lệ.');
    assertInBranchScope(actor, branchId, 'Không tìm thấy chi nhánh.');
    if (branchId === DEFAULT_BRANCH_ID) return { branchId, branch: null };
    const branch = await this.deps.bookings.findBranch(branchId);
    if (!branch) throw new BusinessError(404, 'Không tìm thấy chi nhánh.');
    if (!branch.isActive) throw new BusinessError(409, 'Chi nhánh hiện tạm ngừng nhận đặt phòng.');
    return { branchId, branch };
  }

  async create(actor: Actor, input: HotelCreateInput): Promise<HotelBookingValue> {
    if (typeof input.requestKey !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(input.requestKey))
      throw new BusinessError(422, 'Yêu cầu đặt phòng cần mã gửi duy nhất hợp lệ.');
    if (input.ownerNote !== undefined && (typeof input.ownerNote !== 'string' || input.ownerNote.length > 2000))
      throw new BusinessError(422, 'Dặn dò chăm sóc tối đa 2.000 ký tự.');
    const pet = await this.deps.bookings.findPet(String(input.petId || ''));
    if (!pet) throw new BusinessError(404, 'Pet not found.');
    if (actor.role === 'owner' && pet.ownerId !== actor.sub)
      throw new BusinessError(403, 'You cannot book for this pet.');
    if (typeof input.checkIn !== 'string' || typeof input.checkOut !== 'string')
      throw new BusinessError(422, 'Enter valid check-in and check-out dates.');
    const checkIn = new Date(`${input.checkIn}T00:00:00.000Z`);
    const checkOut = new Date(`${input.checkOut}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(input.checkIn ?? '') ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.checkOut ?? '') ||
      ![checkIn, checkOut].every(value => Number.isFinite(value.getTime())) ||
      checkIn.toISOString().slice(0, 10) !== input.checkIn ||
      checkOut.toISOString().slice(0, 10) !== input.checkOut
    ) {
      throw new BusinessError(422, 'Enter valid check-in and check-out dates.');
    }
    const todayInVietnam = vietnamDate();
    const nights = Math.ceil((checkOut.getTime() - checkIn.getTime()) / 86_400_000);
    if (!Number.isFinite(nights) || nights < 1) throw new BusinessError(422, 'Check-out must be after check-in.');
    const roomType = input.roomType === undefined ? 'standard' : input.roomType;
    if (typeof roomType !== 'string' || !Object.hasOwn(roomRates, roomType))
      throw new BusinessError(422, 'Select a valid room type.');
    if (
      input.serviceKeys !== undefined &&
      (!Array.isArray(input.serviceKeys) || input.serviceKeys.some(key => typeof key !== 'string'))
    )
      throw new BusinessError(422, 'Danh sách dịch vụ không hợp lệ.');
    const serviceKeys = Array.isArray(input.serviceKeys) ? (input.serviceKeys as string[]) : [];
    if (
      serviceKeys.some(key => !Object.hasOwn(serviceRates, key)) ||
      new Set(serviceKeys).size !== serviceKeys.length
    ) {
      throw new BusinessError(422, 'Select valid, non-duplicate hotel services.');
    }
    const totalAmount =
      roomRates[roomType] * nights +
      serviceKeys.reduce((sum: number, key: string) => sum + (serviceRates[key] || 0) * nights, 0);
    if (!Number.isSafeInteger(totalAmount) || totalAmount > 9_999_999_999)
      throw new BusinessError(422, 'Tổng tiền lưu trú vượt giới hạn hóa đơn VND.');
    const ownerNote = (input.ownerNote as string | undefined)?.trim() || null;
    const { branchId, branch } = await this.bookingBranch(input.branchId, actor);
    const fingerprint = requestFingerprint({
      petId: pet.id,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      roomType,
      serviceKeys: [...serviceKeys].sort(),
      ownerNote,
      ...(branchId !== DEFAULT_BRANCH_ID ? { branchId } : {}),
    });
    const booking = await this.deps.unitOfWork.run(async ({ bookings, notifications }) => {
      // Lock order is actor -> pet. Actor lock serializes a reused key across pets;
      // pet lock serializes overlapping requests from different actors.
      await bookings.lockActor(actor.sub);
      await bookings.lockPet(pet.id);
      const prior = await bookings.findRequest(actor.sub, input.requestKey!);
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          throw new BusinessError(409, 'Mã gửi này đã dùng cho một yêu cầu đặt phòng khác.');
        const replay = await bookings.find(prior.bookingId);
        if (!replay) throw new BusinessError(409, 'Yêu cầu cũ không còn tồn tại. Hãy tải lại danh sách đặt phòng.');
        return replay;
      }
      if (input.checkIn! < todayInVietnam)
        throw new BusinessError(422, 'Không thể đặt ngày nhận thú cưng trong quá khứ.');
      if (await bookings.hasOverlappingStay(pet.id, checkIn, checkOut))
        throw new BusinessError(409, 'Thú cưng đã có lịch lưu trú trùng khoảng ngày này.');
      const created = await bookings.create({
        branchId,
        petId: pet.id,
        ownerId: pet.ownerId,
        checkIn,
        checkOut,
        nights,
        roomType,
        serviceKeys,
        totalAmount,
        ownerNote,
      });
      await bookings.saveRequest(actor.sub, input.requestKey!, fingerprint, created.id);
      await notifications.create({
        recipientRole: 'admin',
        type: 'hotel_booking_created',
        title: 'New hotel booking',
        message: `${pet.name} has requested a ${nights}-night stay${branch ? ` at ${branch.name}` : ''}.`,
        actionUrl: '/admin/hotel-bookings',
        relatedPetId: pet.id,
        relatedBookingId: created.id,
        branchId,
      });
      return created;
    });
    return { ...booking, dailyCareNotes: [] };
  }

  async changeStatus(actor: Actor, id: string, input: HotelStatusInput): Promise<HotelBookingValue> {
    authorize(actor, 'booking.manage');
    if (!statuses.includes(String(input.status))) throw new BusinessError(422, 'Select a valid hotel booking status.');
    return (await this.lifecycle.change(actor, 'hotel', id, input)) as HotelBookingValue;
  }
  async undoStatus(actor: Actor, id: string, input: UndoInput): Promise<HotelBookingValue> {
    return (await this.lifecycle.undo(actor, 'hotel', id, input)) as HotelBookingValue;
  }
  async history(actor: Actor, id: string) {
    // M2.2: the history of another branch's stay does not exist for a scoped staff member (branch_id never changes).
    if (branchScope(actor)) await this.find(actor, id);
    return this.lifecycle.history(actor, 'hotel', id);
  }
  async cancel(actor: Actor, id: string, ownerNote?: string, expectedRevision?: unknown): Promise<HotelBookingValue> {
    return (await this.lifecycle.cancel(actor, 'hotel', id, expectedRevision, ownerNote)) as HotelBookingValue;
  }

  async addCareNote(actor: Actor, id: string, input: CareNoteInput): Promise<CareNoteValue> {
    authorize(actor, 'hotel.care-note.write');
    const existing = await this.deps.bookings.findWithPet(id);
    if (!existing) throw new BusinessError(404, 'Hotel booking not found.');
    assertInBranchScope(actor, existing.booking.branchId, 'Hotel booking not found.');
    if (!input.note?.trim()) throw new BusinessError(422, 'Care note is required.');
    return this.deps.unitOfWork.run(async ({ bookings, notifications }) => {
      const created = await bookings.createCareNote({
        bookingId: existing.booking.id,
        noteDate: new Date(),
        eatingStatus: input.eatingStatus || 'normal',
        mood: input.mood || 'calm',
        note: input.note!.trim(),
        visibleToOwner: input.visibleToOwner !== false,
        createdByStaffId: actor.sub,
      });
      if (created.visibleToOwner)
        await notifications.create({
          recipientOwnerId: existing.booking.ownerId,
          recipientRole: 'owner',
          type: 'hotel_daily_update',
          title: `Daily update for ${existing.petName}`,
          message: created.note,
          actionUrl: '/owner/hotel-booking',
          relatedPetId: existing.booking.petId,
          relatedBookingId: existing.booking.id,
          branchId: existing.booking.branchId,
        });
      return created;
    });
  }
}
