import { BookingLifecycleService, type LifecycleInput, type UndoInput } from './bookingLifecycle.js';
import { BusinessError } from '../../domain/error.js';
import { DEFAULT_BRANCH_ID } from '@nipopeto/contracts';
import { authorize } from '../../domain/authorization.js';
import { todayInVietnam } from '../../domain/validation.js';
import { checkSlot, slotRange, slotTimes, vietnamInstant } from '../../domain/scheduling.js';
import type { Actor } from '../../domain/auth.js';
import {
  appointmentStatuses,
  appointmentTypes,
  type AppointmentDependencies,
  type AppointmentRecord,
  type AppointmentStatus,
  type AppointmentType,
} from '../ports/appointments.js';

export type CreateAppointmentInput = {
  petId?: string;
  type?: string;
  date?: string;
  time?: string;
  serviceName?: string;
  doctorId?: string;
  clinicName?: string;
  ownerNote?: string;
  // M1: optional; absent books at main, as every client did before.
  branchId?: unknown;
};
export type RescheduleInput = { date?: string; time?: string; ownerNote?: string | null; expectedRevision?: unknown };
export type StatusInput = LifecycleInput;
export type CancelInput = { ownerNote?: string; expectedRevision?: unknown };
export type AvailabilityQuery = { type?: unknown; date?: unknown; doctorId?: unknown; branchId?: unknown };

const spaTypes = new Set<string>(['spa_bath', 'spa_grooming', 'spa_combo']);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

function validDate(value: string) {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return datePattern.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function appointmentDate(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

// CL-02 (review 02/12): an owner books or moves only to a slot that has not started yet, the same instant the
// availability marks as past. Staff and admins may still record one earlier today (a walk-in, a booking taken at the
// desk). Here, inside the use case and so inside createOnce: a committed request replays its stored answer later.
function ownerSlotNotStarted(actor: Actor, date: string, time: string, now = Date.now()) {
  if (actor.role === 'owner' && vietnamInstant(date, time).getTime() <= now)
    throw new BusinessError(422, 'The appointment time has already passed.');
}

export class AppointmentService {
  constructor(
    private readonly deps: AppointmentDependencies,
    private readonly lifecycle: BookingLifecycleService,
  ) {}

  list(actor: Actor, requestedOwnerId?: string) {
    const ownerId = actor.role === 'owner' ? actor.sub : requestedOwnerId;
    return this.deps.appointments.list(ownerId);
  }

  // M1: the branch the request named, as Core answered for it in the same authorize call (scope.ts): Clinic decides
  // here, so Core never answers 409 to the breaker. Main when the request names none.
  // M2.1: an inactive branch is still configured (capacity), so only booking refuses it.
  private branchOf(named: unknown, bookable = true): { branchId: string; name?: string } {
    if (named === undefined || named === null || named === '') return { branchId: DEFAULT_BRANCH_ID };
    const branch = this.deps.appointments.branch();
    if (branch === undefined) throw new BusinessError(503, 'Core directory unavailable. Retry the same request key.');
    if (branch === null) throw new BusinessError(404, 'Không tìm thấy chi nhánh.');
    if (bookable && !branch.isActive) throw new BusinessError(409, 'Chi nhánh hiện tạm ngừng tiếp nhận lịch hẹn.');
    return { branchId: branch.id, name: branch.name };
  }

  // M2.1: places per slot of each resource group at a branch (main when none is named).
  async capacities(actor: Actor, query: { branchId?: unknown }) {
    authorize(actor, 'booking.manage');
    const { branchId } = this.branchOf(query.branchId, false);
    return { branchId, items: await this.deps.appointments.capacities(branchId) };
  }

  // M2.1: an admin sets a branch's places per slot; today's and later slots follow, never below what they hold.
  async setCapacity(actor: Actor, resourceGroup: string, input: { capacity?: unknown; branchId?: unknown }) {
    authorize(actor, 'appointment.capacity.manage');
    const capacity = input?.capacity;
    if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 0 || capacity > 1000)
      throw new BusinessError(422, 'Sức chứa phải là số nguyên từ 0 đến 1000.');
    const { branchId } = this.branchOf(input?.branchId, false);
    const known = await this.deps.appointments.capacities(branchId);
    if (!known.some(item => item.resourceGroup === resourceGroup))
      throw new BusinessError(404, 'Không tìm thấy nhóm dịch vụ.');
    await this.deps.appointments.setCapacity(
      branchId,
      resourceGroup,
      capacity,
      vietnamInstant(todayInVietnam(), '00:00'),
    );
    const saved = (await this.deps.appointments.capacities(branchId)).find(
      item => item.resourceGroup === resourceGroup,
    )!;
    return { branchId, capacity: saved };
  }

  async create(actor: Actor, input: CreateAppointmentInput): Promise<AppointmentRecord> {
    const pet = await this.deps.appointments.findPet(String(input.petId || ''));
    if (!pet) throw new BusinessError(404, 'Pet not found.');
    if (actor.role === 'owner' && pet.ownerId !== actor.sub)
      throw new BusinessError(403, 'You cannot book for this pet.');
    const branch = this.branchOf(input.branchId);
    const type = String(input.type || 'other');
    const date = String(input.date || '');
    const time = String(input.time || '');
    const serviceName = String(input.serviceName || '').trim();
    if (!date || !time || !serviceName) throw new BusinessError(422, 'Pet, service, date, and time are required.');
    if (!appointmentTypes.includes(type as AppointmentType))
      throw new BusinessError(422, 'Select a valid appointment service.');
    if (!validDate(date)) throw new BusinessError(422, 'Enter a valid appointment date.');
    if (!timePattern.test(time)) throw new BusinessError(422, 'Enter a valid appointment time.');
    if (date < todayInVietnam()) throw new BusinessError(422, 'The appointment date cannot be in the past.');
    ownerSlotNotStarted(actor, date, time);
    // P10: opening hours and slot grid here; overlap and capacity in the database.
    checkSlot(await this.deps.appointments.slotPolicy(type as AppointmentType), time);

    return this.deps.unitOfWork.run(async ({ appointments, notifications }) => {
      const created = await appointments.create({
        petId: pet.id,
        ownerId: pet.ownerId,
        doctorId: input.doctorId || null,
        type: type as AppointmentType,
        serviceName,
        // M1: a named branch names the clinic (never the 'Nippon Pet Care' default over the branch's own name).
        clinicName: branch.name ?? String(input.clinicName || 'Nippon Pet Care'),
        appointmentDate: appointmentDate(date),
        appointmentTime: time,
        ownerNote: input.ownerNote?.trim() || null,
        createdBy: actor.role === 'owner' ? 'owner' : 'staff',
        branchId: branch.branchId,
      });
      const serviceKind = spaTypes.has(type) ? 'spa booking' : 'appointment';
      await notifications.create({
        recipientRole: 'admin',
        type: 'appointment_created',
        title: spaTypes.has(type) ? 'New spa booking' : 'New appointment',
        message: `${pet.name} has a new ${serviceKind} on ${date} at ${time}${branch.branchId !== DEFAULT_BRANCH_ID ? ` (${branch.name})` : ''}.`,
        actionUrl: '/admin/appointments',
        relatedPetId: pet.id,
        relatedAppointmentId: created.id,
        branchId: branch.branchId,
      });
      return created;
    });
  }

  async changeStatus(actor: Actor, id: string, input: StatusInput): Promise<AppointmentRecord> {
    authorize(actor, 'booking.manage');
    if (!appointmentStatuses.includes(String(input.status) as AppointmentStatus))
      throw new BusinessError(422, 'Select a valid appointment status.');
    return (await this.lifecycle.change(actor, 'appointment', id, input)) as AppointmentRecord;
  }
  async undoStatus(actor: Actor, id: string, input: UndoInput): Promise<AppointmentRecord> {
    return (await this.lifecycle.undo(actor, 'appointment', id, input)) as AppointmentRecord;
  }
  history(actor: Actor, id: string) {
    return this.lifecycle.history(actor, 'appointment', id);
  }

  async reschedule(actor: Actor, id: string, input: RescheduleInput): Promise<AppointmentRecord> {
    const existing = await this.deps.appointments.find(id);
    if (!existing) throw new BusinessError(404, 'Appointment not found.');
    if (actor.role === 'owner' && existing.ownerId !== actor.sub)
      throw new BusinessError(403, 'You cannot reschedule this appointment.');
    const date = String(input.date || '');
    const time = String(input.time || '');
    if (!validDate(date)) throw new BusinessError(422, 'Enter a valid appointment date.');
    if (!timePattern.test(time)) throw new BusinessError(422, 'Enter a valid appointment time.');
    if (date < todayInVietnam()) throw new BusinessError(422, 'The appointment date cannot be in the past.');
    ownerSlotNotStarted(actor, date, time);
    checkSlot(await this.deps.appointments.slotPolicy(existing.type), time);
    return (await this.lifecycle.reschedule(actor, id, input.expectedRevision, {
      appointmentDate: appointmentDate(date),
      appointmentTime: time,
      ownerNote: input.ownerNote ?? existing.ownerNote,
    })) as AppointmentRecord;
  }

  // P10 Query Object: the slots of a day with the places left, as the database
  // counts them. Advisory only: the booking itself is checked again on create.
  async availability(actor: Actor, query: AvailabilityQuery) {
    const type = String(query.type ?? ''),
      date = String(query.date ?? '');
    if (!appointmentTypes.includes(type as AppointmentType))
      throw new BusinessError(422, 'Select a valid appointment service.');
    if (!validDate(date)) throw new BusinessError(422, 'Enter a valid appointment date.');
    // A doctor's busy times are staff information.
    const doctorId = query.doctorId === undefined || query.doctorId === '' ? null : String(query.doctorId);
    if (doctorId) authorize(actor, 'booking.manage');
    const { branchId } = this.branchOf(query.branchId);
    const policy = await this.deps.appointments.slotPolicy(type as AppointmentType, branchId);
    const from = vietnamInstant(date, '00:00'),
      to = new Date(from.getTime() + 86_400_000);
    const usage = new Map(
      (await this.deps.appointments.slotUsage(policy.resourceGroup, from, to, branchId)).map(u => [
        u.slotStart.getTime(),
        u,
      ]),
    );
    const busy = new Set(
      doctorId ? (await this.deps.appointments.doctorSlots(doctorId, from, to)).map(s => s.getTime()) : [],
    );
    const now = Date.now();
    return {
      type,
      date,
      resourceGroup: policy.resourceGroup,
      durationMinutes: policy.durationMinutes,
      slots: slotTimes(policy).map(time => {
        const range = slotRange(policy, date, time),
          slots = range.slots();
        const remaining = Math.max(
          0,
          Math.min(
            ...slots.map(s => {
              const u = usage.get(s.getTime());
              return (u?.capacity ?? policy.capacity) - (u?.booked ?? 0);
            }),
          ),
        );
        const doctorBusy = slots.some(s => busy.has(s.getTime())),
          past = range.start.getTime() <= now;
        return {
          time,
          remaining,
          past,
          available: remaining > 0 && !past && !doctorBusy,
          ...(doctorId ? { doctorBusy } : {}),
        };
      }),
    };
  }

  async cancel(actor: Actor, id: string, input: CancelInput): Promise<AppointmentRecord> {
    return (await this.lifecycle.cancel(
      actor,
      'appointment',
      id,
      input.expectedRevision,
      input.ownerNote,
    )) as AppointmentRecord;
  }

  async sendReminder(actor: Actor, id: string): Promise<void> {
    authorize(actor, 'booking.manage');
    const item = await this.deps.appointments.findWithPet(id);
    if (!item) throw new BusinessError(404, 'Appointment not found.');
    const isSpa = spaTypes.has(item.appointment.type);
    await this.deps.notifications.create({
      recipientOwnerId: item.appointment.ownerId,
      recipientRole: 'owner',
      type: 'appointment_reminder',
      title: isSpa ? 'Spa booking reminder' : 'Appointment reminder',
      message: `${item.pet.name} has a ${isSpa ? 'spa booking' : 'appointment'} at ${item.appointment.appointmentTime}.`,
      actionUrl: isSpa ? '/owner/spa-booking' : '/owner/appointments',
      relatedPetId: item.appointment.petId,
      relatedAppointmentId: item.appointment.id,
      branchId: item.appointment.branchId,
    });
  }
}
