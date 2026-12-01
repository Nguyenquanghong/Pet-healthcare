import type { PrismaClient } from '../../generated/client/index.js';
import type { Actor } from '../../domain/auth.js';
import { todayInVietnam } from '../../domain/validation.js';
import { appointmentDto, medicalRecordDto } from '../../application/serialize.js';
import type { RequestDirectory } from '../core/directory.js';
import { branchAssignable } from '@nipopeto/contracts';
// The bounded Clinic dashboard view served at GET /api/dashboard/clinic.
// M2.2: a staff member or doctor limited to some branches sees the appointments (rows and counts) of those branches
// only, as on the appointment list; medical records follow the pet chain-wide, as there.
export async function bootstrap(db: PrismaClient, actor: Actor, directory: RequestDirectory) {
  const own = actor.role === 'owner' ? { ownerId: actor.sub } : {},
    today = new Date(todayInVietnam() + 'T00:00:00Z');
  const branches = branchAssignable(actor.role) ? await directory.branchScope() : null;
  const appt = branches ? { ...own, branchId: { in: branches } } : own;
  const result = await db.$transaction(
    async tx => {
      const counts = await tx.appointment.groupBy({ by: ['status'], where: appt, _count: true });
      const appointments =
        actor.role === 'owner'
          ? await tx.appointment.findMany({
              where: { ...own, status: { in: ['pending', 'confirmed'] }, appointmentDate: { gte: today } },
              take: 5,
              orderBy: [{ appointmentDate: 'asc' }, { appointmentTime: 'asc' }, { id: 'asc' }],
            })
          : [
              ...new Map(
                [
                  ...(await tx.appointment.findMany({
                    where: { ...appt, appointmentDate: today },
                    take: 5,
                    orderBy: [{ appointmentTime: 'asc' }, { id: 'asc' }],
                  })),
                  ...(await tx.appointment.findMany({
                    where: { ...appt, status: 'pending' },
                    take: 3,
                    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                  })),
                ].map(r => [r.id, r]),
              ).values(),
            ];
      const medicalRecords = await tx.medicalRecord.findMany({
        where: own,
        take: actor.role === 'owner' ? 1 : 4,
        orderBy: [{ visitDate: 'desc' }, { id: 'desc' }],
      });
      return {
        appointments,
        medicalRecords,
        summary: {
          totals: {
            appointments: counts.reduce((n, g) => n + g._count, 0),
            medicalRecords: await tx.medicalRecord.count({ where: own }),
            medicalImages: await tx.medicalImage.count({ where: { ...own, deletedAt: null } }),
          },
          appointmentStatus: Object.fromEntries(counts.map(g => [g.status, g._count])),
          todayAppointments: await tx.appointment.count({ where: { ...appt, appointmentDate: today } }),
        },
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
  const rows = [...result.appointments, ...result.medicalRecords],
    source = rows.length
      ? await directory.lookup(
          rows.map(r => r.petId),
          rows.map(r => r.ownerId),
        )
      : { pets: [], owners: [] };
  return {
    ...source,
    appointments: result.appointments.map(r => appointmentDto(r, actor)),
    medicalRecords: result.medicalRecords.map(r => medicalRecordDto(r, actor.role === 'owner')),
    medicalImages: [],
    summary: result.summary,
  };
}
