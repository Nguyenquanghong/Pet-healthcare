import assert from "node:assert/strict";
import test from "node:test";
import { ListsService } from "../dist/src/application/services/lists.js";
import { PrismaListsRepository } from "../dist/src/infrastructure/persistence/listsRepository.js";
import { BootstrapService } from "../dist/src/application/services/bootstrap.js";
import { PrismaBootstrapRepository } from "../dist/src/infrastructure/persistence/bootstrapRepository.js";

// M2.2: a care note has the branch of its booking, so the /api/hotel-care-notes list keeps to the actor's branches.
// The fake client evaluates the where-clause of the notes query against in-memory rows (no database needed).
const bookings = {
  "b-main": { id: "b-main", branchId: "main", ownerId: "o1" },
  "b-cn2": { id: "b-cn2", branchId: "cn2", ownerId: "o1" },
  "b-cn3": { id: "b-cn3", branchId: "cn3", ownerId: "o2" },
};
const notes = [
  { id: "n-main", bookingId: "b-main", visibleToOwner: true },
  { id: "n-cn2", bookingId: "b-cn2", visibleToOwner: true },
  { id: "n-cn2-private", bookingId: "b-cn2", visibleToOwner: false },
  { id: "n-cn3", bookingId: "b-cn3", visibleToOwner: true },
];
const inBranch = (condition, branchId) =>
  condition === undefined || (typeof condition === "string" ? condition === branchId : condition.in.includes(branchId));
const matches = (where, note) => {
  const booking = bookings[note.bookingId];
  return (
    (where.id === undefined || where.id === note.id) &&
    (where.bookingId === undefined || where.bookingId === note.bookingId) &&
    (where.visibleToOwner === undefined || where.visibleToOwner === note.visibleToOwner) &&
    (where.booking === undefined ||
      ((where.booking.ownerId === undefined || where.booking.ownerId === booking.ownerId) && inBranch(where.booking.branchId, booking.branchId)))
  );
};
const wheres = [];
const tx = {
  dailyCareNote: {
    count: async ({ where }) => { wheres.push(where); return notes.filter(note => matches(where, note)).length; },
    findMany: async ({ where }) => notes.filter(note => matches(where, note)),
  },
};
const service = new ListsService(new PrismaListsRepository({ $transaction: async run => run(tx) }));
const ids = async (actor, query = {}) => (await service.load("dailyCareNotes", actor, query)).data.dailyCareNotes.map(note => note.id);

test("M2.2: a scoped staff member or doctor reads only the care notes of their branches", async () => {
  assert.deepEqual(await ids({ sub: "s", role: "staff", branchIds: ["cn2"] }), ["n-cn2", "n-cn2-private"]);
  assert.deepEqual(await ids({ sub: "d", role: "doctor", branchIds: ["cn2", "cn3"] }), ["n-cn2", "n-cn2-private", "n-cn3"]);
  assert.deepEqual(wheres.at(-1).booking, { branchId: { in: ["cn2", "cn3"] } });
});

test("M2.2: the bookingId of another branch lists nothing for a scoped actor, and the same bookingId still lists for the chain", async () => {
  const scoped = { sub: "s", role: "staff", branchIds: ["cn2"] };
  const other = await service.load("dailyCareNotes", scoped, { bookingId: "b-main" });
  assert.deepEqual(other.data.dailyCareNotes, [], "another branch's booking: an empty list, not its notes");
  assert.equal(other.pagination.total, 0);
  assert.deepEqual(await ids(scoped, { bookingId: "b-cn2" }), ["n-cn2", "n-cn2-private"]);
  assert.deepEqual(await ids(scoped, { id: "n-main" }), [], "a note id of another branch is not found either");
  assert.deepEqual(await ids({ sub: "a", role: "admin" }, { bookingId: "b-main" }), ["n-main"]);
});

test("M2.2: without a scope nothing changes: the chain sees every note, an owner only their visible ones", async () => {
  assert.deepEqual(await ids({ sub: "a", role: "admin" }), ["n-main", "n-cn2", "n-cn2-private", "n-cn3"]);
  assert.equal(wheres.at(-1).booking, undefined, "no branch condition is added for a chain-wide actor");
  assert.deepEqual(await ids({ sub: "s", role: "staff", branchIds: [] }), ["n-main", "n-cn2", "n-cn2-private", "n-cn3"]);
  assert.deepEqual(await ids({ sub: "o1", role: "owner" }), ["n-main", "n-cn2"]);
  assert.deepEqual(wheres.at(-1).booking, { ownerId: "o1" });
  assert.equal(wheres.at(-1).visibleToOwner, true);
});

test("M2.2: ?branchId= on the care-note list filters by the booking's branch within the actor's scope", async () => {
  const chain = { sub: "a", role: "admin" };
  assert.deepEqual(await ids(chain, { branchId: "cn2" }), ["n-cn2", "n-cn2-private"], "a chain-wide actor can narrow to one branch");
  assert.deepEqual(wheres.at(-1).booking, { branchId: "cn2" });
  assert.deepEqual(await ids(chain, { branchId: "all" }), ["n-main", "n-cn2", "n-cn2-private", "n-cn3"], "'all' is no filter, as for the other lists");
  const scoped = { sub: "s", role: "staff", branchIds: ["cn2", "cn3"] };
  assert.deepEqual(await ids(scoped, { branchId: "cn3" }), ["n-cn3"]);
  assert.deepEqual(await ids(scoped, { branchId: "main" }), [], "a branch outside the scope lists nothing, not a 403");
  assert.deepEqual(await ids({ sub: "o1", role: "owner" }, { branchId: "cn2" }), ["n-cn2"], "an owner keeps only their visible notes of that branch");
  await assert.rejects(service.load("dailyCareNotes", chain, { branchId: "not a branch!" }), { status: 422, message: "Invalid branchId." });
});

// The dashboard's dailyCareNotes total follows the same booking filter as its hotel counts.
const dashboard = async (actor, branchId) => {
  const dash = {
    user: { count: async () => 0, findMany: async () => [] },
    pet: { count: async () => 0, groupBy: async () => [], findMany: async () => [] },
    hotelBooking: { count: async () => 0, groupBy: async () => [], findMany: async () => [] },
    dailyCareNote: tx.dailyCareNote,
  };
  const repository = new PrismaBootstrapRepository({ $transaction: async run => run(dash) });
  return (await new BootstrapService(repository).load(actor, "dashboard", branchId)).summary.totals.dailyCareNotes;
};

test("M2.2: the dashboard care-note total keeps to the actor's branches and the requested branch", async () => {
  assert.equal(await dashboard({ sub: "a", role: "admin" }), 4, "chain-wide: every note, as before");
  assert.equal(wheres.at(-1).booking, undefined);
  assert.equal(await dashboard({ sub: "s", role: "staff", branchIds: ["cn2"] }), 2);
  assert.deepEqual(wheres.at(-1).booking, { branchId: { in: ["cn2"] } });
  assert.equal(await dashboard({ sub: "d", role: "doctor", branchIds: ["cn2", "cn3"] }), 3);
  assert.equal(await dashboard({ sub: "a", role: "admin" }, "cn3"), 1, "an explicit dashboard branch narrows the notes too");
  assert.equal(await dashboard({ sub: "s", role: "staff", branchIds: ["cn2"] }, "cn3"), 0, "a branch outside the scope counts nothing");
});

test("M2.2: an owner's dashboard total still counts only their visible notes, narrowed by an explicit branch", async () => {
  assert.equal(await dashboard({ sub: "o1", role: "owner" }), 2);
  assert.deepEqual(wheres.at(-1), { visibleToOwner: true, booking: { ownerId: "o1" } });
  assert.equal(await dashboard({ sub: "o1", role: "owner" }, "cn2"), 1);
  assert.deepEqual(wheres.at(-1), { visibleToOwner: true, booking: { ownerId: "o1", branchId: "cn2" } });
  assert.equal(await dashboard({ sub: "o2", role: "owner" }, "cn2"), 0, "another owner's booking is not counted");
});
