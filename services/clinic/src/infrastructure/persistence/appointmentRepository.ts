import type { Prisma, PrismaClient } from '../../generated/client/index.js';
import type {
  AppointmentRepository,
  AppointmentDependencies,
  AppointmentType,
} from '../../application/ports/appointments.js';
import { appointmentSlotWrite } from './appointmentSlotConflict.js';
import { BusinessError } from '../../domain/error.js';
import type { RequestDirectory } from '../core/directory.js';
import { transaction, writer, type Client } from './shared.js';

class Appointments implements AppointmentRepository {
  constructor(
    private readonly db: Client,
    private readonly directory: RequestDirectory,
  ) {}
  list(ownerId?: string) {
    return this.db.appointment.findMany({
      where: { ownerId },
      orderBy: [{ appointmentDate: 'desc' }, { appointmentTime: 'desc' }],
    });
  }
  findPet(id: string) {
    return this.directory.pet(id);
  }
  branch() {
    return this.directory.snapshot.branch;
  }
  find(id: string) {
    return this.db.appointment.findUnique({ where: { id } });
  }
  async findWithPet(id: string) {
    const appointment = await this.find(id);
    return appointment ? { appointment, pet: await this.directory.pet(appointment.petId) } : null;
  }
  async slotPolicy(type: AppointmentType, branchId?: string) {
    const policy = await this.db.appointmentTypePolicy.findUniqueOrThrow({ where: { type } }),
      group = await this.db.appointmentResourceGroup.findUniqueOrThrow({
        where: { resourceGroup: policy.resourceGroup },
      }),
      own = branchId
        ? await this.db.appointmentBranchCapacity.findUnique({
            where: { branchId_resourceGroup: { branchId, resourceGroup: policy.resourceGroup } },
          })
        : null;
    return {
      type,
      resourceGroup: group.resourceGroup,
      durationMinutes: policy.durationMinutes,
      // A slot with no usage row yet holds what the trigger will give it: the branch's own capacity, else the default.
      capacity: own?.capacity ?? group.capacity,
      openTime: group.openTime,
      closeTime: group.closeTime,
      stepMinutes: group.stepMinutes,
      fixedSlots: group.fixedSlots,
    };
  }
  slotUsage(resourceGroup: string, from: Date, to: Date, branchId: string) {
    return this.db.appointmentSlotUsage.findMany({
      where: { branchId, resourceGroup, slotStart: { gte: from, lt: to } },
      select: { slotStart: true, booked: true, capacity: true },
    });
  }
  async doctorSlots(doctorId: string, from: Date, to: Date) {
    return (
      await this.db.appointmentDoctorSlot.findMany({
        where: { doctorId, slotStart: { gte: from, lt: to } },
        select: { slotStart: true },
      })
    ).map(s => s.slotStart);
  }
  async capacities(branchId: string) {
    const [groups, own] = await Promise.all([
      this.db.appointmentResourceGroup.findMany({ orderBy: { resourceGroup: 'asc' } }),
      this.db.appointmentBranchCapacity.findMany({ where: { branchId } }),
    ]);
    const byGroup = new Map(own.map(row => [row.resourceGroup, row.capacity]));
    return groups.map(g => ({
      resourceGroup: g.resourceGroup,
      capacity: byGroup.get(g.resourceGroup) ?? g.capacity,
      defaultCapacity: g.capacity,
      custom: byGroup.has(g.resourceGroup),
    }));
  }
  // appointment_capacity_set is SECURITY DEFINER: the runtime role reads the slot tables and never writes them.
  async setCapacity(branchId: string, resourceGroup: string, capacity: number, from: Date) {
    try {
      await this.db
        .$queryRaw`SELECT appointment_capacity_set(${branchId}, ${resourceGroup}, ${capacity}::int, ${from})::text`;
    } catch (error) {
      if (String((error as { message?: unknown })?.message ?? '').includes('appointment_slot_usage_capacity_check'))
        throw new BusinessError(409, 'Không thể giảm sức chứa xuống dưới số lịch đã đặt của các khung giờ tới.');
      throw error;
    }
  }
  async create(data: Parameters<AppointmentRepository['create']>[0]) {
    const row = await appointmentSlotWrite(this.db.appointment.create({ data }));
    return row;
  }
}
export function appointmentDependencies(
  db: PrismaClient,
  directory: RequestDirectory,
  bound?: Prisma.TransactionClient,
): AppointmentDependencies {
  const c = bound ?? db;
  return {
    appointments: new Appointments(c, directory),
    notifications: writer(c),
    unitOfWork: {
      run: work =>
        transaction(db, bound, tx =>
          work({ appointments: new Appointments(tx, directory), notifications: writer(tx) }),
        ),
    },
  };
}
