import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEnvelope } from '@nipopeto/contracts';
import { writeNotification } from '../../services/clinic/dist/infrastructure/messaging/notificationOutbox.js';
import { writer } from '../../services/clinic/dist/infrastructure/persistence/shared.js';
import { AppointmentService } from '../../services/clinic/dist/application/services/appointments.js';
import { MedicalRecordsService } from '../../services/clinic/dist/application/services/medicalRecords.js';

// M2.3 on the Clinic side: a notice about an appointment of another branch carries `branchId` so the admin inbox can
// filter by branch. For main (or no branch) the key is absent, so main events stay byte-identical. No Docker; needs
// `npm run phase2:build` (reads services/clinic/dist).

function outbox() {
  const rows = [];
  return { rows, tx: { outboxEvent: { create: async ({ data }) => { rows.push(data); return data; } } } };
}
const parsed = row => parseEnvelope(JSON.stringify(row.envelope)).payload;
const admin = { sub: 'admin-1', role: 'admin' };
const owner = { sub: 'owner-1', role: 'owner' };
const draft = { recipientOwnerId: null, recipientRole: 'admin', type: 'appointment_created', title: 'New appointment', message: 'm', actionUrl: '/admin/appointments', relatedPetId: 'pet-1', relatedAppointmentId: 'appt-1' };
// What Clinic wrote before M2.3, in order: a main notice must keep exactly these keys.
const legacyKeys = [...Object.keys(draft), 'notificationId', 'createdAt', 'sentAt'];

test('the Clinic writer sends branchId for cn2 only, and the event passes the contract', async () => {
  const { rows, tx } = outbox();
  await writeNotification(tx, { ...draft, branchId: 'cn2' });
  assert.equal(parsed(rows[0]).branchId, 'cn2');
  for (const branchId of ['main', undefined]) await writeNotification(tx, { ...draft, branchId });
  for (const row of rows.slice(1)) {
    assert.equal(Object.hasOwn(row.envelope.payload, 'branchId'), false);
    assert.deepEqual(Object.keys(row.envelope.payload), legacyKeys);
  }
  await assert.rejects(writeNotification(tx, { ...draft, branchId: 'CN 2' }));
  assert.equal(rows.length, 3, 'a malformed branch records nothing');
});

// The real appointment service writing through Clinic's real notification writer, as the unit of work does in production.
function clinicAt(branch) {
  const { rows, tx } = outbox();
  const pet = { id: 'pet-1', ownerId: 'owner-1', name: 'Mochi' };
  const policy = { type: 'general_checkup', resourceGroup: 'exam', durationMinutes: 30, capacity: 1, openTime: null, closeTime: null, stepMinutes: null, fixedSlots: ['09:00'] };
  const appointments = {
    findPet: async () => pet,
    slotPolicy: async () => policy,
    branch: () => branch,
    create: async data => ({ id: 'appt-1', ...data }),
    findWithPet: async () => ({ pet, appointment: { id: 'appt-1', petId: pet.id, ownerId: pet.ownerId, type: 'general_checkup', appointmentTime: '09:00', branchId: branch?.id ?? 'main' } }),
  };
  const service = new AppointmentService({
    appointments,
    notifications: writer(tx),
    unitOfWork: { run: work => work({ appointments, notifications: writer(tx) }) },
  }, {});
  return { rows, service };
}
const book = { petId: 'pet-1', type: 'general_checkup', date: '2099-06-01', time: '09:00', serviceName: 'Checkup' };

test('an appointment at cn2 notifies the admin with branchId cn2; at main the event has no branchId', async () => {
  const there = clinicAt({ id: 'cn2', name: 'Chi nhanh 2', isActive: true });
  await there.service.create(owner, { ...book, branchId: 'cn2' });
  assert.deepEqual([parsed(there.rows[0]).recipientRole, parsed(there.rows[0]).type, parsed(there.rows[0]).branchId], ['admin', 'appointment_created', 'cn2']);
  assert.match(parsed(there.rows[0]).message, /Chi nhanh 2/);

  const home = clinicAt(undefined);
  await home.service.create(owner, book);
  assert.equal(parsed(home.rows[0]).recipientRole, 'admin');
  assert.equal(Object.hasOwn(home.rows[0].envelope.payload, 'branchId'), false);
});

test('a reminder for an appointment at cn2 carries its branch to the owner; at main it does not', async () => {
  const there = clinicAt({ id: 'cn2', name: 'Chi nhanh 2', isActive: true });
  await there.service.sendReminder(admin, 'appt-1');
  assert.deepEqual([parsed(there.rows[0]).recipientRole, parsed(there.rows[0]).type, parsed(there.rows[0]).branchId], ['owner', 'appointment_reminder', 'cn2']);
  const home = clinicAt(undefined);
  await home.service.sendReminder(admin, 'appt-1');
  assert.equal(Object.hasOwn(home.rows[0].envelope.payload, 'branchId'), false);
});

test('a medical record linked to a cn2 appointment carries that branch; one without an appointment does not', async () => {
  const { rows, tx } = outbox();
  const pet = { id: 'pet-1', ownerId: 'owner-1', name: 'Mochi' };
  const linked = { id: 'appt-1', petId: pet.id, ownerId: pet.ownerId, branchId: 'cn2' };
  const records = {
    findPet: async () => pet,
    findAppointment: async () => linked,
    ensureAppointmentUnlocked: async () => {},
    appointmentDoctor: async () => 'doctor-1',
    findDoctor: async () => ({ id: 'doctor-1', fullName: 'Doctor' }),
    signer: () => ({ id: 'doctor-1', fullName: 'Doctor' }),
    branchScope: async () => null,
    create: async data => ({ id: 'rec-1', title: data.title, appointmentId: data.appointmentId }),
    completeAppointment: async () => {},
  };
  const service = new MedicalRecordsService({
    records,
    unitOfWork: { run: work => work({ records, notifications: writer(tx) }) },
  });
  const doctor = { sub: 'doctor-1', role: 'doctor' };
  const input = { petId: 'pet-1', title: 'Visit', visitDate: '2099-06-01', diagnosis: 'D', treatment: 'T' };
  await service.create(doctor, { ...input, appointmentId: 'appt-1' });
  await service.create(doctor, input);
  assert.deepEqual([parsed(rows[0]).type, parsed(rows[0]).branchId], ['medical_record_updated', 'cn2']);
  assert.equal(Object.hasOwn(rows[1].envelope.payload, 'branchId'), false);
});
