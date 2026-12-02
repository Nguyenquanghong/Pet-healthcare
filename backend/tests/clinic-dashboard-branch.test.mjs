import assert from "node:assert/strict";
import test from "node:test";
import { BootstrapService } from "../dist/src/application/services/bootstrap.js";
import { PrismaBootstrapRepository } from "../dist/src/infrastructure/persistence/bootstrapRepository.js";
import { clinicalBootstrap } from "../dist/src/legacy/infrastructure/persistence/clinicalSources.js";

// M2.2 on the legacy GET /api/dashboard/clinic (Core without a Clinic service): the appointment rows and counts keep
// to a scoped staff member's or doctor's branches, as the hotel figures already did; medical records stay chain-wide
// (they follow the pet). The fake transaction evaluates each where-clause against in-memory rows (no database).

// Keep fixture and production queries on the same business day even if the
// machine crosses midnight after this module loads. UTC is still in last year.
test.beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T17:00:00Z') }));
const today = new Date('2027-01-01T00:00:00Z');
const later = new Date(today.getTime() + 3 * 86400_000);
const row = (id, branchId, ownerId, appointmentDate, status) => ({ id, branchId, ownerId, petId: `pet-${ownerId}`, appointmentDate, status });
const appointments = [
  row("a-main-today", "main", "o1", today, "confirmed"),
  row("a-cn2-today", "cn2", "o1", today, "confirmed"),
  row("a-cn2-pending", "cn2", "o2", later, "pending"),
  row("a-cn3-pending", "cn3", "o2", later, "pending"),
];
const oneOf = (condition, value) =>
  condition === undefined ||
  (typeof condition === "object" && condition !== null && "in" in condition ? condition.in.includes(value) : condition === value);
const sameDay = (condition, date) =>
  condition === undefined || (condition instanceof Date ? condition.getTime() === date.getTime() : date.getTime() >= condition.gte.getTime());
const matches = (where, a) =>
  oneOf(where.ownerId, a.ownerId) && oneOf(where.branchId, a.branchId) && oneOf(where.status, a.status) && sameDay(where.appointmentDate, a.appointmentDate);

const wheres = [];
const filter = where => { wheres.push(where); return appointments.filter(a => matches(where, a)); };
const tx = {
  user: { count: async () => 0, findMany: async () => [] },
  pet: { count: async () => 0, groupBy: async () => [], findMany: async () => [] },
  hotelBooking: { count: async () => 0, groupBy: async () => [], findMany: async () => [] },
  dailyCareNote: { count: async () => 0 },
  appointment: {
    count: async ({ where }) => filter(where).length,
    findMany: async ({ where }) => filter(where),
    groupBy: async ({ where }) => {
      const counts = {};
      for (const a of filter(where)) counts[a.status] = (counts[a.status] ?? 0) + 1;
      return Object.entries(counts).map(([status, _count]) => ({ status, _count }));
    },
  },
  medicalRecord: { count: async () => 1, findMany: async () => [{ id: "r1", petId: "pet-o1" }] },
  medicalImage: { count: async () => 0 },
};
const service = new BootstrapService(new PrismaBootstrapRepository({ $transaction: async run => run(tx) }, clinicalBootstrap));
const load = (actor, branchId) => service.load(actor, "dashboard", branchId);
const ids = view => view.appointments.map(a => a.id).sort();

test("M2.2 legacy: a staff member scoped to cn2 sees only cn2 appointments on the clinic dashboard, rows and counts", async () => {
  wheres.length = 0;
  const view = await load({ sub: "s", role: "staff", branchIds: ["cn2"] });
  assert.deepEqual(ids(view), ["a-cn2-pending", "a-cn2-today"]);
  assert.equal(view.summary.totals.appointments, 2);
  assert.deepEqual(view.summary.appointmentStatus, { confirmed: 1, pending: 1 });
  assert.equal(view.summary.todayAppointments, 1);
  assert.equal(view.summary.totals.medicalRecords, 1, "medical records stay chain-wide");
  assert.ok(wheres.length >= 5);
  for (const where of wheres) assert.deepEqual(where.branchId, { in: ["cn2"] }, "every appointment query keeps to the scope");
});

test("M2.2 legacy: a doctor of two branches sees both; a requested branch narrows within the scope", async () => {
  const doctor = { sub: "d", role: "doctor", branchIds: ["cn2", "cn3"] };
  assert.deepEqual(ids(await load(doctor)), ["a-cn2-pending", "a-cn2-today", "a-cn3-pending"]);
  assert.deepEqual(ids(await load(doctor, "cn3")), ["a-cn3-pending"]);
  const outside = await load(doctor, "main");
  assert.deepEqual(ids(outside), [], "a branch outside the scope shows nothing, not a 403");
  assert.equal(outside.summary.totals.appointments, 0);
});

test("M2.2 legacy: without a scope nothing changes; an owner sees only their own appointments", async () => {
  wheres.length = 0;
  const chain = await load({ sub: "a", role: "admin" });
  assert.deepEqual(ids(chain), ["a-cn2-pending", "a-cn2-today", "a-cn3-pending", "a-main-today"]);
  assert.equal(chain.summary.totals.appointments, 4);
  assert.equal(chain.summary.todayAppointments, 2);
  for (const where of wheres) assert.equal(where.branchId, undefined, "no branch condition for a chain-wide actor");
  const owner = await load({ sub: "o1", role: "owner" });
  assert.deepEqual(ids(owner), ["a-cn2-today", "a-main-today"]);
  assert.equal(owner.summary.totals.appointments, 2);
});
