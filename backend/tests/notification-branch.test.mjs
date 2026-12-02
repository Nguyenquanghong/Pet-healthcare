import assert from "node:assert/strict";
import test from "node:test";
import { parseEnvelope } from "@nipopeto/contracts";
import { writeNotification } from "../dist/src/infrastructure/persistence/notificationOutbox.js";
import { HotelBookingsService } from "../dist/src/application/services/hotelBookings.js";
import { InvoicesService } from "../dist/src/application/services/invoices.js";

// Hotel notifications exercise a real date guard; the fixed 2099 stays must not
// become past bookings when the machine's calendar advances.
test.beforeEach(t => t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-02T03:00:00Z") }));

// M2.3: the notice carries the branch it is about so the admin inbox can filter by branch. The key is sent ONLY for a
// branch other than main (consumer first, zero breaking change): main traffic keeps byte-identical events.

// An outbox that records what the transaction would have committed.
function outbox() {
  const rows = [];
  return { rows, tx: { outboxEvent: { create: async ({ data }) => { rows.push(data); return data; } } } };
}
const payloadOf = row => parseEnvelope(JSON.stringify(row.envelope)).payload;
const adminDraft = { recipientRole: "admin", type: "hotel_booking_created", title: "New hotel booking", message: "m", actionUrl: "/admin/hotel-bookings" };

// The payload keys Core wrote before M2.3, in order. A main notice must still have exactly these.
const legacyKeys = ["notificationId", "recipientOwnerId", "recipientRole", "type", "title", "message", "status", "actionUrl",
  "relatedPetId", "relatedAppointmentId", "relatedBookingId", "sentByStaffId", "createdAt", "sentAt"];

test("M2.3: a notice about cn2 carries branchId and still passes the event contract", async () => {
  const { rows, tx } = outbox();
  await writeNotification(tx, { ...adminDraft, branchId: "cn2" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].envelope.payload.branchId, "cn2");
  assert.equal(payloadOf(rows[0]).branchId, "cn2");
});

test("M2.3: main, absent, null or empty branch sends no branchId key at all (byte-identical to before)", async () => {
  const { rows, tx } = outbox();
  for (const branchId of ["main", undefined, null, ""]) await writeNotification(tx, { ...adminDraft, branchId });
  await writeNotification(tx, adminDraft);
  assert.equal(rows.length, 5);
  for (const row of rows) {
    assert.equal(Object.hasOwn(row.envelope.payload, "branchId"), false);
    assert.deepEqual(Object.keys(row.envelope.payload), legacyKeys);
    parseEnvelope(JSON.stringify(row.envelope));
  }
});

test("M2.3: a branch that is not a slug is refused by the contract before anything is recorded", async () => {
  const { rows, tx } = outbox();
  await assert.rejects(writeNotification(tx, { ...adminDraft, branchId: "CN 2" }), { status: 422 });
  assert.equal(rows.length, 0);
});

// The real hotel service writing through the real outbox writer, as the unit of work does in production.
function hotelAt(branches) {
  const { rows, tx } = outbox();
  const pet = { id: "pet-1", ownerId: "owner-1", name: "Mochi" };
  const base = { id: "booking-1", petId: pet.id, ownerId: pet.ownerId, nights: 1, roomType: "standard", serviceKeys: [], totalAmount: 350000,
    status: "pending", ownerNote: null, internalNote: null, statusRevision: 0, createdAt: new Date(), updatedAt: new Date() };
  const bookings = {
    findPet: async () => pet,
    findBranch: async id => branches[id] ?? null,
    lockActor: async () => {}, lockPet: async () => {},
    findRequest: async () => null, saveRequest: async () => {},
    hasOverlappingStay: async () => false,
    create: async data => ({ ...base, ...data }),
  };
  const service = new HotelBookingsService({
    bookings,
    unitOfWork: { run: work => work({ bookings, notifications: { create: draft => writeNotification(tx, draft) } }) },
  });
  return { rows, service };
}

test("M2.3: a hotel request at cn2 reaches the admin with branchId cn2; at main it has no branchId", async () => {
  const { rows, service } = hotelAt({ cn2: { id: "cn2", name: "Chi nhanh 2", isActive: true } });
  const owner = { sub: "owner-1", role: "owner" };
  const input = { petId: "pet-1", checkIn: "2099-05-01", checkOut: "2099-05-02", roomType: "standard" };
  await service.create(owner, { ...input, branchId: "cn2", requestKey: "m23-hotel-cn2-key-0001" });
  await service.create(owner, { ...input, requestKey: "m23-hotel-main-key-0001" });
  const [there, home] = rows.map(payloadOf);
  assert.deepEqual([there.recipientRole, there.type, there.branchId], ["admin", "hotel_booking_created", "cn2"]);
  assert.match(there.message, /Chi nhanh 2/);
  assert.deepEqual([home.recipientRole, home.type], ["admin", "hotel_booking_created"]);
  assert.equal(Object.hasOwn(rows[1].envelope.payload, "branchId"), false);
});

// An invoice issued from a booking of a branch tells the owner about it, tagged with that branch.
test("M2.3: the payment request of an invoice follows the branch of the invoice; main sends none", async () => {
  const { rows, tx } = outbox();
  const service = new InvoicesService({
    issue: work => work({
      source: async (_type, id) => ({ status: "in_stay", ownerId: "owner-1", petId: "pet-1", description: "Stay", amount: 300000, branchId: id === "b-cn2" ? "cn2" : undefined }),
      create: async data => ({ ...data, invoiceCode: "INV-1" }),
      notify: draft => writeNotification(tx, draft),
    }),
  });
  const staff = { sub: "staff-1", role: "staff" };
  await service.create(staff, { type: "hotel_booking", relatedId: "b-cn2" });
  await service.create(staff, { type: "hotel_booking", relatedId: "b-main" });
  assert.deepEqual(rows.map(row => [payloadOf(row).type, payloadOf(row).recipientRole, payloadOf(row).branchId]),
    [["invoice_requested", "owner", "cn2"], ["invoice_requested", "owner", undefined]]);
  assert.equal(Object.hasOwn(rows[1].envelope.payload, "branchId"), false);
});
