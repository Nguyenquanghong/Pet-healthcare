// A capacity change racing a booking that creates a new room-night (20261201000300_hotel_capacity_change_lock).
// The booking's transaction is held open after its insert; the capacity change must wait for it and then cover the
// night it created, instead of leaving that night at the old capacity.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaHotelCapacityRepository } from "../dist/src/infrastructure/persistence/hotelCapacityRepository.js";

const rawUrl = process.env.PG_TEST_DATABASE_URL;
assert.ok(rawUrl, "Use a disposable local PostgreSQL database named *_test.");
const url = new URL(rawUrl);
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname) && decodeURIComponent(url.pathname).endsWith("_test"));
const db = new PrismaClient({ datasources: { db: { url: rawUrl } } });
const repo = new PrismaHotelCapacityRepository(db);
const settled = async (promise, ms) => Promise.race([promise.then(() => true), new Promise(r => setTimeout(() => r(false), ms))]);

let owner;
const original = (await db.hotelRoomCapacity.findUniqueOrThrow({ where: { branchId_roomType: { branchId: "main", roomType: "deluxe" } } })).capacity;
const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
try {
  owner = await db.user.create({ data: { role: "owner", fullName: "Capacity race", email: `${randomUUID()}@example.test`, passwordHash: "unused", passwordSalt: "unused" } });
  const pet = await db.pet.create({ data: { ownerId: owner.id, name: "Race", species: "dog", allergies: [] } });
  // A night no earlier run used, so the booking creates its row.
  const night = new Date(Date.UTC(2096, 0, 1) + Math.floor(Math.random() * 3000) * 86_400_000);
  const nightKey = { branchId_roomType_night: { branchId: "main", roomType: "deluxe", night } };
  assert.equal(await db.hotelRoomNight.findUnique({ where: nightKey }), null);

  let inserted, release;
  const insertedP = new Promise(r => (inserted = r));
  const gate = new Promise(r => (release = r));
  const booking = db.$transaction(async tx => {
    await tx.hotelBooking.create({ data: {
      petId: pet.id, ownerId: owner.id, checkIn: night, checkOut: new Date(night.getTime() + 86_400_000), nights: 1,
      roomType: "deluxe", serviceKeys: [], totalAmount: 1,
    } });
    inserted();
    await gate;
  }, { timeout: 20_000 });
  await insertedP;
  const lowered = repo.set("deluxe", original + 7, today, "main");
  assert.equal(await settled(lowered, 700), false, "the capacity change waits for the booking in flight");
  release();
  await booking;
  await lowered;
  const row = await db.hotelRoomNight.findUniqueOrThrow({ where: nightKey });
  assert.deepEqual([row.booked, row.capacity], [1, original + 7], "the night the booking created follows the new capacity");

  // The other order: a booking that starts while a capacity change is open reads the new capacity.
  const later = new Date(night.getTime() + 2 * 86_400_000);
  let changing, finish;
  const changingP = new Promise(r => (changing = r));
  const hold = new Promise(r => (finish = r));
  const change = db.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(740002, hashtext('main' || '/' || 'deluxe'))::text`;
    await tx.hotelRoomCapacity.update({ where: { branchId_roomType: { branchId: "main", roomType: "deluxe" } }, data: { capacity: original + 9 } });
    changing();
    await hold;
  }, { timeout: 20_000 });
  await changingP;
  const second = db.hotelBooking.create({ data: {
    petId: pet.id, ownerId: owner.id, checkIn: later, checkOut: new Date(later.getTime() + 86_400_000), nights: 1,
    roomType: "deluxe", serviceKeys: [], totalAmount: 1,
  } });
  assert.equal(await settled(second, 700), false, "a booking waits for the capacity change in flight");
  finish();
  await change;
  await second;
  const laterRow = await db.hotelRoomNight.findUniqueOrThrow({ where: { branchId_roomType_night: { branchId: "main", roomType: "deluxe", night: later } } });
  assert.equal(laterRow.capacity, original + 9, "the booking read the committed new capacity");

  // Bookings do not wait for each other on the shared lock.
  const t0 = Date.now();
  await Promise.all([3, 4, 5].map(d => db.hotelBooking.create({ data: {
    petId: pet.id, ownerId: owner.id, checkIn: new Date(night.getTime() + d * 2 * 86_400_000), checkOut: new Date(night.getTime() + (d * 2 + 1) * 86_400_000),
    nights: 1, roomType: "deluxe", serviceKeys: [], totalAmount: 1,
  } })));
  assert.ok(Date.now() - t0 < 5_000);
  console.log("Hotel capacity race integration PASS: a capacity change waits for bookings in flight and covers their nights; bookings after it read the new capacity.");
} finally {
  if (owner) await db.user.delete({ where: { id: owner.id } }); // cascades to the pet and its bookings (the trigger releases the nights)
  await repo.set("deluxe", original, today, "main");
  await db.$disconnect();
}
