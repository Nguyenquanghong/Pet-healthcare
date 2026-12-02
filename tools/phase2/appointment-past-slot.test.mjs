import test from 'node:test';
import assert from 'node:assert/strict';
import { AppointmentService } from '../../services/clinic/dist/application/services/appointments.js';

// CL-02 (review 02/12): an owner books or moves an appointment only to a slot that has not started yet (the same
// instant the availability marks as past); staff and admins may still record one earlier today (a walk-in, a desk
// booking). No Docker; needs `npm run build -w @nipopeto/clinic` (reads services/clinic/dist).
const owner = { sub: 'owner-1', role: 'owner' };
const staff = { sub: 'staff-1', role: 'staff' };
const admin = { sub: 'admin-1', role: 'admin' };
const pet = { id: 'pet-1', ownerId: 'owner-1', name: 'Mochi' };
// Now: 2099-06-01 10:00 in Vietnam (03:00 UTC). The 30-minute grid of the policy below runs 08:00-17:30.
const NOW = Date.parse('2099-06-01T10:00:00+07:00');

function clinic() {
  const calls = { created: [], rescheduled: [] };
  const appointments = {
    findPet: async () => pet,
    find: async id => ({ id, ownerId: 'owner-1', type: 'general_checkup', ownerNote: null }),
    slotPolicy: async type => ({ type, resourceGroup: 'exam', durationMinutes: 30, capacity: 2, openTime: '08:00', closeTime: '18:00', stepMinutes: 30, fixedSlots: [] }),
    create: async data => { calls.created.push(data); return { id: 'appt-new', ...data }; },
  };
  const notifications = { create: async () => {} };
  const lifecycle = { reschedule: async (actor, id, revision, data) => { calls.rescheduled.push(data); return { id, ...data }; } };
  const service = new AppointmentService({ appointments, unitOfWork: { run: work => work({ appointments, notifications }) } }, lifecycle);
  return { service, calls };
}
const book = (time, date = '2099-06-01') => ({ petId: 'pet-1', type: 'general_checkup', serviceName: 'Khám', date, time });
const passed = { status: 422, message: 'The appointment time has already passed.' };

function at(now, work) {
  const real = Date.now;
  Date.now = () => now;
  return work().finally(() => { Date.now = real; });
}

test('an owner cannot book a slot of today that has started (the slot of now included); a later one is booked', () =>
  at(NOW, async () => {
    const { service, calls } = clinic();
    await assert.rejects(service.create(owner, book('09:00')), passed);
    await assert.rejects(service.create(owner, book('10:00')), passed, 'a slot starting now is past, as availability says');
    assert.equal(calls.created.length, 0, 'nothing is written');
    await service.create(owner, book('10:30'));
    await service.create(owner, book('08:00', '2099-06-02'));
    assert.deepEqual(calls.created.map(c => c.appointmentTime), ['10:30', '08:00']);
  }));

test('an owner cannot move an appointment to a slot of today that has started', () =>
  at(NOW, async () => {
    const { service, calls } = clinic();
    await assert.rejects(service.reschedule(owner, 'appt-1', { date: '2099-06-01', time: '09:30', expectedRevision: 1 }), passed);
    assert.equal(calls.rescheduled.length, 0);
    await service.reschedule(owner, 'appt-1', { date: '2099-06-01', time: '11:00', expectedRevision: 1 });
    assert.deepEqual(calls.rescheduled.map(c => c.appointmentTime), ['11:00']);
  }));

test('staff and admins still record a slot of today that has started (walk-in, desk booking)', () =>
  at(NOW, async () => {
    const { service, calls } = clinic();
    await service.create(staff, book('08:30'));
    await service.create(admin, book('09:00'));
    await service.reschedule(staff, 'appt-1', { date: '2099-06-01', time: '09:30', expectedRevision: 1 });
    assert.deepEqual(calls.created.map(c => [c.appointmentTime, c.createdBy]), [['08:30', 'staff'], ['09:00', 'staff']]);
    assert.deepEqual(calls.rescheduled.map(c => c.appointmentTime), ['09:30']);
  }));

test('the day check stays first: a past day answers the date message for every role', () =>
  at(NOW, async () => {
    const { service } = clinic();
    for (const actor of [owner, staff])
      await assert.rejects(service.create(actor, book('10:30', '2099-05-31')), { status: 422, message: 'The appointment date cannot be in the past.' });
  }));
