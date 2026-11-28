// Local Compose supports new Notification storage only. Never silently hide
// historical inbox rows by switching an existing database to an empty service.
import { PrismaClient } from '@prisma/client';
const db = new PrismaClient();
// The strict split connects as the least-privilege role core_app, which cannot read the legacy clinical tables. The
// owner-run core-db-roles job (deploy/phase2/db-roles/core.sql) refuses legacy data before it grants anything, so
// here only tables this role may read are counted. The owner and the monolith read all of them: behaviour unchanged.
const readable = async table => (await db.$queryRaw`SELECT has_table_privilege(current_user, format('%I.%I', current_schema(), ${table}::text), 'SELECT') AS ok`)[0].ok;
const count = async (table, query) => (await readable(table) ? query() : 0);
try {
  if (await count('notifications', () => db.notification.count())) throw new Error('LOCAL_NOTIFICATION_MIGRATION_REQUIRED');
  if (process.env.PHASE2_RUNTIME_REQUIRED === '1') {
    const counts = await Promise.all([count('appointments', () => db.appointment.count()),
      count('medical_records', () => db.medicalRecord.count()), count('medical_images', () => db.medicalImage.count()),
      count('booking_status_events', () => db.bookingStatusEvent.count({ where: { kind: 'appointment' } }))]);
    if (counts.some(Boolean)) throw new Error('LOCAL_CLINIC_MIGRATION_REQUIRED');
  }
} catch (error) {
  console.error(['LOCAL_NOTIFICATION_MIGRATION_REQUIRED','LOCAL_CLINIC_MIGRATION_REQUIRED'].includes(error?.message)
    ? error.message + ': reconcile legacy data with the P7 cutover runbook; this local empty-storage mode cannot open it. No data was changed by this preflight.'
    : 'LOCAL_NOTIFICATION_PREFLIGHT_FAILED: verify Core database and migrations.');
  process.exitCode = 1;
} finally { await db.$disconnect(); }
if (!process.exitCode) await import('../../backend/dist/src/index.js');
