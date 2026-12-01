import test from 'node:test';
import assert from 'node:assert/strict';
import { MedicalRecordsService } from '../../services/clinic/dist/application/services/medicalRecords.js';
import { medicalDependencies } from '../../services/clinic/dist/infrastructure/persistence/medicalRepository.js';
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

function clinic(scope) {
  const calls = { created: [], completed: [], notified: [] };
  const records = {
    findPet: async () => pet,
    findAppointment: async id => appointments[id] ?? null,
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
