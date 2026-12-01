import assert from "node:assert/strict";
import test from "node:test";
import { MedicalRecordsService } from "../dist/src/legacy/application/services/medicalRecords.js";
import * as serializers from "../dist/src/routes/dto/serialize.js";
import { appointmentSlotWrite } from "../dist/src/legacy/infrastructure/persistence/appointmentSlotConflict.js";

const staff = { sub: "staff-1", role: "staff" };
const doctor = { sub: "doctor-1", role: "doctor" };
const medicalInput = { petId: "pet-a", appointmentId: "appointment-b", doctorName: "Doctor", visitDate: "2099-01-01", title: "Check", diagnosis: "Healthy", treatment: "Observe" };

function medicalFixture(linkedAppointment) {
  const effects = { record: 0, completion: 0, notification: 0 };
  const records = {
    findPet: async () => ({ id: "pet-a", ownerId: "owner-a", name: "A" }),
    findAppointment: async () => linkedAppointment,
    create: async data => { effects.record++; return { id: "record-a", ...data }; },
    completeAppointment: async () => { effects.completion++; },
  };
  const service = new MedicalRecordsService({
    records,
    unitOfWork: { run: async work => work({ records, notifications: { create: async () => { effects.notification++; } } }) },
  });
  return { service, effects };
}

test("medical link rejects another pet of the same owner before any write", async () => {
  const { service, effects } = medicalFixture({ id: "appointment-b", petId: "pet-b", ownerId: "owner-a" });
  await assert.rejects(service.create(doctor, medicalInput), { status: 422 });
  assert.deepEqual(effects, { record: 0, completion: 0, notification: 0 });
});

test("medical link rejects another owner's appointment before any write", async () => {
  const { service, effects } = medicalFixture({ id: "appointment-b", petId: "pet-b", ownerId: "owner-b" });
  await assert.rejects(service.create(doctor, medicalInput), { status: 422 });
  assert.deepEqual(effects, { record: 0, completion: 0, notification: 0 });
});

test("medical link returns 404 for an absent appointment and permits standalone records", async () => {
  const { service, effects } = medicalFixture(null);
  await assert.rejects(service.create(doctor, medicalInput), { status: 404 });
  assert.deepEqual(effects, { record: 0, completion: 0, notification: 0 });
  await service.create(doctor, { ...medicalInput, appointmentId: undefined });
  assert.deepEqual(effects, { record: 1, completion: 0, notification: 1 });
});

test("M2.2: a doctor scoped to cn2 cannot link or complete an appointment of main; the answer matches an absent one", async () => {
  const scoped = { ...doctor, branchIds: ["cn2"] };
  const main = { id: "appointment-b", petId: "pet-a", ownerId: "owner-a", branchId: "main" };
  const outside = medicalFixture(main);
  await assert.rejects(outside.service.create(scoped, medicalInput), { status: 404, message: "Appointment not found." });
  assert.deepEqual(outside.effects, { record: 0, completion: 0, notification: 0 });
  const absent = medicalFixture(null);
  await assert.rejects(absent.service.create(scoped, medicalInput), { status: 404, message: "Appointment not found." });
  // The scope check comes before the pet/owner 422, so a foreign appointment of another branch stays hidden.
  const foreign = medicalFixture({ ...main, petId: "pet-z", ownerId: "owner-z" });
  await assert.rejects(foreign.service.create(scoped, medicalInput), { status: 404 });
});

test("M2.2: a doctor scoped to cn2 still completes their own branch; an unscoped actor or a row without a branch is unaffected", async () => {
  const scoped = { ...doctor, branchIds: ["cn2"] };
  const own = medicalFixture({ id: "appointment-b", petId: "pet-a", ownerId: "owner-a", branchId: "cn2" });
  await own.service.create(scoped, medicalInput);
  assert.deepEqual(own.effects, { record: 1, completion: 1, notification: 1 });
  const chainWide = medicalFixture({ id: "appointment-b", petId: "pet-a", ownerId: "owner-a", branchId: "main" });
  await chainWide.service.create(doctor, medicalInput);
  assert.deepEqual(chainWide.effects, { record: 1, completion: 1, notification: 1 });
  const unlabelled = medicalFixture({ id: "appointment-b", petId: "pet-a", ownerId: "owner-a" });
  await unlabelled.service.create(doctor, medicalInput);
  assert.equal(unlabelled.effects.completion, 1);
  // A row with no branch counts as main, so a cn2 scope cannot reach it either.
  const legacyRow = medicalFixture({ id: "appointment-b", petId: "pet-a", ownerId: "owner-a" });
  await assert.rejects(legacyRow.service.create(scoped, medicalInput), { status: 404 });
});

test("public pet projection excludes internal notes and respects medical alert flag", () => {
  assert.equal(typeof serializers.publicPetDto, "function", "a dedicated public projection is required");
  const pet = {
    id: "pet-a", ownerId: "owner-a", name: "A", species: "dog", breed: null, gender: "unknown", ageLabel: null,
    weightKg: null, microchipId: null, healthStatus: "critical", allergies: ["PRIVATE_ALLERGY"], notes: "PRIVATE_NOTE",
    avatarUrl: null, identifyingMarks: null, lastSeenLocation: null, qrToken: "qr-a", qrEnabled: true,
    showOwnerPhone: false, showOwnerEmail: false, showOwnerAddress: false, showMedicalAlerts: false, rescueNote: "Public rescue note",
  };
  const hidden = serializers.publicPetDto(pet);
  assert.ok(!JSON.stringify(hidden).includes("PRIVATE_ALLERGY"));
  assert.ok(!JSON.stringify(hidden).includes("PRIVATE_NOTE"));
  assert.ok(!JSON.stringify(hidden).includes("critical"));
  assert.equal(hidden.publicProfile.rescueNote, "Public rescue note");
  const shown = serializers.publicPetDto({ ...pet, showMedicalAlerts: true });
  assert.deepEqual(shown.allergies, ["PRIVATE_ALLERGY"]);
  assert.equal(shown.healthStatus, "critical");
  assert.ok(!JSON.stringify(shown).includes("PRIVATE_NOTE"));
  assert.equal(serializers.petDto(pet).notes, "PRIVATE_NOTE", "owner/staff DTO keeps private data");
});

test("Prisma slot conflict maps only the appointment slot uniqueness error", async () => {
  const slot = { code: "P2002", meta: { modelName: "Appointment", target: ["pet_id", "appointment_date", "appointment_time"] } };
  await assert.rejects(appointmentSlotWrite(Promise.reject(slot)), { status: 409 });
  for (const unrelated of [
    { code: "P2002", meta: { modelName: "Appointment", target: ["id"] } },
    { code: "P2002", meta: { modelName: "Pet", target: ["pet_id", "appointment_date", "appointment_time"] } },
    { code: "P2003", meta: { modelName: "Appointment", target: ["pet_id", "appointment_date", "appointment_time"] } },
  ]) await assert.rejects(appointmentSlotWrite(Promise.reject(unrelated)), error => error === unrelated);
});
