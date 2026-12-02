import test from 'node:test';
import assert from 'node:assert/strict';
import { MedicalRecordsService } from '../../services/clinic/dist/application/services/medicalRecords.js';
import { medicalDependencies } from '../../services/clinic/dist/infrastructure/persistence/medicalRepository.js';
import { BusinessError } from '../../services/clinic/dist/domain/error.js';
import { RequestDirectory } from '../../services/clinic/dist/infrastructure/core/directory.js';

// M2.2 on a medical record: the record itself is chain-wide (it follows the pet), but linking it to an appointment
// completes that appointment, so an appointment of a branch outside the actor's scope does not exist for them (404,
// as scope.ts answers). No Docker; needs `npm run build -w @nipopeto/clinic` (reads services/clinic/dist).

const pet = { id: 'pet-1', ownerId: 'owner-1', name: 'Mochi' };
const doctor = { sub: 'doctor-1', role: 'doctor' };
const input = { petId: 'pet-1', title: 'Visit', visitDate: '2099-06-01', diagnosis: 'D', treatment: 'T' };
const appointments = {
  'appt-main': { id: 'appt-main', petId: pet.id, ownerId: pet.ownerId, branchId: 'main' },
  'appt-cn2': { id: 'appt-cn2', petId: pet.id, ownerId: pet.ownerId, branchId: 'cn2' },
};

// Ids whose billing reservation is HELD or INVOICED: the real repository refuses them with 409 in
// ensureAppointmentUnlocked, which the service must only reach after the scope and ownership checks.
function clinic(scope, held = []) {
  const calls = { created: [], completed: [], notified: [], unlockChecks: [] };
  const records = {
    findPet: async () => pet,
    findAppointment: async id => appointments[id] ?? null,
    ensureAppointmentUnlocked: async id => {
      calls.unlockChecks.push(id);
      if (held.includes(id)) throw new BusinessError(409, 'Appointment is reserved or already invoiced.');
    },
    appointmentDoctor: async () => 'doctor-1',
    findDoctor: async () => ({ id: 'doctor-1', fullName: 'Doctor' }),
    signer: () => ({ id: 'doctor-1', fullName: 'Doctor' }),
    branchScope: async () => scope,
    create: async data => { calls.created.push(data); return { id: 'rec-1', title: data.title, appointmentId: data.appointmentId }; },
    completeAppointment: async id => { calls.completed.push(id); },
  };
  const notifications = { create: async draft => { calls.notified.push(draft); } };
  const service = new MedicalRecordsService({ records, unitOfWork: { run: work => work({ records, notifications }) } });
  return { service, calls };
}
const refused = { status: 404, message: 'Clinic resource not found.' };

test('a doctor scoped to cn2 cannot link a record to, or complete, an appointment of main', async () => {
  const { service, calls } = clinic(['cn2']);
  await assert.rejects(service.create(doctor, { ...input, appointmentId: 'appt-main' }), refused);
  assert.deepEqual([calls.created.length, calls.completed.length, calls.notified.length], [0, 0, 0], 'nothing is written or completed');
});

test('a scoped doctor gets 404, not the billing 409, for a held appointment of another branch', async () => {
  const { service, calls } = clinic(['cn2'], ['appt-main']);
  await assert.rejects(service.create(doctor, { ...input, appointmentId: 'appt-main' }), refused);
  assert.deepEqual(calls.unlockChecks, [], 'the billing state is not even consulted for an appointment out of scope');
  assert.deepEqual([calls.created.length, calls.completed.length, calls.notified.length], [0, 0, 0], 'nothing is written');
});

test('the billing 409 stays for an actor in scope (admin without a scope, doctor of that branch) and nothing is written', async () => {
  const admin = { sub: 'admin-1', role: 'admin' };
  const unscoped = clinic(null, ['appt-main']);
  await assert.rejects(unscoped.service.create(admin, { ...input, doctorId: 'doctor-1', appointmentId: 'appt-main' }), { status: 409, message: 'Appointment is reserved or already invoiced.' });
  assert.deepEqual(unscoped.calls.unlockChecks, ['appt-main']);
  assert.deepEqual([unscoped.calls.created.length, unscoped.calls.completed.length], [0, 0]);
  const inScope = clinic(['cn2'], ['appt-cn2']);
  await assert.rejects(inScope.service.create(doctor, { ...input, appointmentId: 'appt-cn2' }), { status: 409 });
  assert.equal(inScope.calls.created.length, 0);
});

test('the pet-owner 422 comes before the billing 409', async () => {
  const { service, calls } = clinic(null, ['appt-other']);
  appointments['appt-other'] = { id: 'appt-other', petId: 'pet-9', ownerId: 'owner-9', branchId: 'main' };
  await assert.rejects(service.create(doctor, { ...input, appointmentId: 'appt-other' }), { status: 422 });
  assert.deepEqual(calls.unlockChecks, []);
  delete appointments['appt-other'];
});

test('an appointment that does not exist answers a scoped doctor the same as one of another branch', async () => {
  const { service } = clinic(['cn2']);
  await assert.rejects(service.create(doctor, { ...input, appointmentId: 'appt-ghost' }), refused);
});

test('a scoped doctor still links and completes an appointment of their own branch, and writes a chain-wide record without one', async () => {
  const { service, calls } = clinic(['cn2', 'cn3']);
  await service.create(doctor, { ...input, appointmentId: 'appt-cn2' });
  assert.deepEqual(calls.completed, ['appt-cn2']);
  assert.equal(calls.notified[0].branchId, 'cn2');
  await service.create(doctor, input);
  assert.equal(calls.created.length, 2, 'a record without an appointment is not tied to a branch');
  assert.equal(calls.completed.length, 1);
});

test('without a scope (admin, unscoped doctor) any appointment links as before, and a missing one keeps its own 404', async () => {
  const { service, calls } = clinic(null);
  await service.create(doctor, { ...input, appointmentId: 'appt-main' });
  await service.create(doctor, { ...input, appointmentId: 'appt-cn2' });
  assert.deepEqual(calls.completed, ['appt-main', 'appt-cn2']);
  await assert.rejects(service.create(doctor, { ...input, appointmentId: 'appt-ghost' }), { status: 404, message: 'Appointment not found.' });
});

test('Clinic reads the scope from the Core snapshot of the request: branchIds limit, absent or empty means the chain', async () => {
  const records = branchIds => {
    const snapshot = { actor: { sub: 'doctor-1', role: 'doctor', fullName: 'Doctor', ...(branchIds ? { branchIds } : {}) }, pets: [], owners: [] };
    return medicalDependencies({}, new RequestDirectory({}, doctor, 'token', snapshot), {}).records;
  };
  assert.deepEqual(await records(['cn2']).branchScope(), ['cn2']);
  assert.equal(await records([]).branchScope(), null);
  assert.equal(await records(undefined).branchScope(), null);
});

test('the repository locks and reads the appointment without judging billing; ensureAppointmentUnlocked then refuses a held or invoiced one', async () => {
  const seen = [];
  const db = {
    $queryRaw: async () => { seen.push('lock'); return []; },
    appointment: { findUnique: async () => { seen.push('read'); return appointments['appt-main']; } },
    appointmentReservation: { count: async () => { seen.push('count'); return 1; } },
  };
  const records = medicalDependencies(db, new RequestDirectory({}, doctor, 'token', { actor: { sub: 'doctor-1', role: 'doctor', fullName: 'Doctor' }, pets: [], owners: [] }), {}).records;
  assert.equal((await records.findAppointment('appt-main')).branchId, 'main');
  assert.deepEqual(seen, ['lock', 'read'], 'findAppointment does not consult the billing reservation');
  await assert.rejects(records.ensureAppointmentUnlocked('appt-main'), { status: 409, message: 'Appointment is reserved or already invoiced.' });
  assert.deepEqual(seen, ['lock', 'read', 'count']);
});
