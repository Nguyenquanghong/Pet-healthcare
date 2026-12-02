import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap } from '../../services/clinic/dist/infrastructure/persistence/bootstrap.js';

// M2.2 on GET /api/dashboard/clinic (split mode): a staff member or doctor limited to some branches sees the
// appointments of those branches only, in the rows and in every appointment count, as on the appointment list.
// Medical records follow the pet chain-wide, as there. The fake transaction evaluates each where-clause against
// in-memory rows. No Docker; needs `npm run build -w @nipopeto/clinic` (reads services/clinic/dist).

// Pin the business clock as well as the rows: module-load "today" alone races
// queries at midnight. This instant also checks the UTC/Vietnam year boundary.
test.beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T17:00:00Z') }));
const today = new Date('2027-01-01T00:00:00Z');
const later = new Date(today.getTime() + 3 * 86400_000);
const row = (id, branchId, ownerId, appointmentDate, status) => ({
  id, branchId, ownerId, petId: `pet-${ownerId}`, appointmentDate, appointmentTime: '09:00', status,
  type: 'checkup', serviceName: 'Khám', internalNote: null, createdAt: new Date(0),
});
const appointments = [
  row('a-main-today', 'main', 'o1', today, 'confirmed'),
  row('a-cn2-today', 'cn2', 'o1', today, 'confirmed'),
  row('a-cn2-pending', 'cn2', 'o2', later, 'pending'),
  row('a-cn3-pending', 'cn3', 'o2', later, 'pending'),
];
const records = [{ id: 'r1', petId: 'pet-o1', ownerId: 'o1', visitDate: today, followUpDate: null, weightKg: null, temperatureC: null, internalNote: null }];

const oneOf = (condition, value) =>
  condition === undefined ||
  (typeof condition === 'object' && condition !== null && 'in' in condition ? condition.in.includes(value) : condition === value);
const sameDay = (condition, date) =>
  condition === undefined ||
  (condition instanceof Date ? condition.getTime() === date.getTime() : date.getTime() >= condition.gte.getTime());
const matches = (where, a) =>
  oneOf(where.ownerId, a.ownerId) && oneOf(where.branchId, a.branchId) && oneOf(where.status, a.status) &&
  sameDay(where.appointmentDate, a.appointmentDate);

const wheres = [];
const filter = where => { wheres.push(where); return appointments.filter(a => matches(where, a)); };
const tx = {
  appointment: {
    groupBy: async ({ where }) => {
      const counts = {};
      for (const a of filter(where)) counts[a.status] = (counts[a.status] ?? 0) + 1;
      return Object.entries(counts).map(([status, _count]) => ({ status, _count }));
    },
    findMany: async ({ where }) => filter(where),
    count: async ({ where }) => filter(where).length,
  },
  medicalRecord: { findMany: async () => records, count: async () => records.length },
  medicalImage: { count: async () => 0 },
};
const db = { $transaction: async run => run(tx) };
const directory = scope => ({ branchScope: async () => scope, lookup: async () => ({ pets: [], owners: [] }) });
const load = (actor, scope = null) => bootstrap(db, actor, directory(scope));
const ids = view => view.appointments.map(a => a.id).sort();

test('a staff member scoped to cn2 sees only cn2 appointments, rows and counts', async () => {
  const view = await load({ sub: 's', role: 'staff' }, ['cn2']);
  assert.deepEqual(ids(view), ['a-cn2-pending', 'a-cn2-today']);
  assert.equal(view.summary.totals.appointments, 2);
  assert.deepEqual(view.summary.appointmentStatus, { confirmed: 1, pending: 1 });
  assert.equal(view.summary.todayAppointments, 1);
  for (const where of wheres.splice(0)) assert.deepEqual(where.branchId, { in: ['cn2'] }, 'every appointment query keeps to the scope');
});

test('a doctor scoped to two branches sees both; medical records stay chain-wide', async () => {
  const view = await load({ sub: 'd', role: 'doctor' }, ['cn2', 'cn3']);
  assert.deepEqual(ids(view), ['a-cn2-pending', 'a-cn2-today', 'a-cn3-pending']);
  assert.equal(view.summary.totals.appointments, 3);
  assert.equal(view.summary.totals.medicalRecords, 1);
  assert.equal(view.medicalRecords.length, 1);
});

test('without a scope nothing changes: the chain sees every branch, an owner only their own', async () => {
  wheres.length = 0;
  const chain = await load({ sub: 's', role: 'staff' }, null);
  assert.deepEqual(ids(chain), ['a-cn2-pending', 'a-cn2-today', 'a-cn3-pending', 'a-main-today']);
  assert.equal(chain.summary.totals.appointments, 4);
  assert.equal(chain.summary.todayAppointments, 2);
  for (const where of wheres.splice(0)) assert.equal(where.branchId, undefined, 'no branch condition for a chain-wide actor');
  const owner = await load({ sub: 'o1', role: 'owner' }, ['cn2']);
  assert.equal(owner.summary.totals.appointments, 2, 'an owner is never branch-scoped, even if a scope were offered');
  for (const where of wheres.splice(0)) assert.equal(where.branchId, undefined);
});

test('an admin is chain-wide: the scope is not even asked for', async () => {
  let asked = false;
  const view = await bootstrap(db, { sub: 'a', role: 'admin' }, {
    branchScope: async () => { asked = true; return ['cn2']; },
    lookup: async () => ({ pets: [], owners: [] }),
  });
  assert.equal(asked, false);
  assert.equal(view.summary.totals.appointments, 4);
});
