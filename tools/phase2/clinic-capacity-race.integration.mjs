// A Clinic capacity change racing a booking that creates a new slot row (20261201000200_slot_usage_index_and_capacity_lock).
// Run against a disposable, migrated Clinic database: CLINIC_TEST_DATABASE_URL=postgresql://.../<name>_test node tools/phase2/clinic-capacity-race.integration.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '../../services/clinic/src/generated/client/index.js';

const rawUrl = process.env.CLINIC_TEST_DATABASE_URL;
assert.ok(rawUrl, 'Use a disposable, migrated Clinic database named *_test.');
const url = new URL(rawUrl);
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && decodeURIComponent(url.pathname).endsWith('_test'));
const db = new PrismaClient({ datasourceUrl: rawUrl });
const settled = (promise, ms) => Promise.race([promise.then(() => true), new Promise(r => setTimeout(() => r(false), ms))]);
const branch = 'race-' + randomUUID().slice(0, 8);
const { type, resource_group: group } = (await db.$queryRaw`SELECT type::text, resource_group FROM appointment_type_policies ORDER BY type LIMIT 1`)[0];
const day = new Date(Date.UTC(2096, 0, 1) + Math.floor(Math.random() * 3000) * 86_400_000);
const appointment = (time, petId = randomUUID()) => ({
  id: randomUUID(), branchId: branch, petId, ownerId: randomUUID(), type, serviceName: 'Race', clinicName: 'Race',
  appointmentDate: day, appointmentTime: time,
});
const capacityOf = async time => (await db.$queryRaw`SELECT capacity, booked FROM appointment_slot_usage WHERE branch_id = ${branch}
  AND resource_group = ${group} AND (slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh') = ${day.toISOString().slice(0, 10) + ' ' + time}::timestamp`)[0];
const setCapacity = capacity => db.$queryRaw`SELECT appointment_capacity_set(${branch}, ${group}, ${capacity}::int, ${new Date(0)})::text`;

try {
  await setCapacity(5);
  // 1. A booking in flight: the capacity change waits for it, then covers the slot row it created.
  let inserted, release;
  const insertedP = new Promise(r => (inserted = r)), gate = new Promise(r => (release = r));
  const booking = db.$transaction(async tx => { await tx.appointment.create({ data: appointment('09:00') }); inserted(); await gate; }, { timeout: 20_000 });
  await insertedP;
  const change = setCapacity(2);
  assert.equal(await settled(change, 700), false, 'the capacity change waits for the booking in flight');
  release();
  await booking;
  await change;
  assert.deepEqual(await capacityOf('09:00'), { capacity: 2, booked: 1 }, 'the slot the booking created follows the new capacity');

  // 2. A capacity change in flight: a booking waits for it and reads the new capacity.
  let changing, finish;
  const changingP = new Promise(r => (changing = r)), hold = new Promise(r => (finish = r));
  const held = db.$transaction(async tx => { await tx.$queryRaw`SELECT appointment_capacity_set(${branch}, ${group}, 3, ${new Date(0)})::text`; changing(); await hold; }, { timeout: 20_000 });
  await changingP;
  const second = db.appointment.create({ data: appointment('10:00') });
  assert.equal(await settled(second, 700), false, 'a booking waits for the capacity change in flight');
  finish();
  await held;
  await second;
  assert.equal((await capacityOf('10:00')).capacity, 3, 'the booking read the committed new capacity');

  // 3. Bookings do not wait for each other.
  const t0 = Date.now();
  await Promise.all(['11:00', '13:00', '14:00'].map(t => db.appointment.create({ data: appointment(t) })));
  assert.ok(Date.now() - t0 < 5_000);
  console.log('Clinic capacity race integration PASS: a capacity change waits for bookings in flight and covers their slots; bookings after it read the new capacity.');
} finally {
  await db.appointment.deleteMany({ where: { branchId: branch } });
  await db.$executeRaw`DELETE FROM appointment_branch_capacity WHERE branch_id = ${branch}`;
  await db.$disconnect();
}
