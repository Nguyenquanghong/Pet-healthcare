import assert from "node:assert/strict";
import test from "node:test";
import { BranchesService, DEFAULT_ROOM_CAPACITIES } from "../dist/src/application/services/branches.js";

// M1 multi-branch: every signed-in role reads active branches; only branch.manage (admin) creates and changes them,
// and it is asked before any query.
function fixture() {
  const calls = [];
  const repository = {
    list: async includeInactive => { calls.push(["list", includeInactive]); return []; },
    create: async (id, data, capacities) => { calls.push(["create", id, data, capacities]); return { id, ...data }; },
    update: async (id, data) => { calls.push(["update", id, data]); return id === "missing" ? null : { id, ...data }; },
  };
  return { calls, service: new BranchesService(repository) };
}
const as = role => ({ sub: role + "-1", role });

test("every role lists active branches; includeInactive needs branch.manage", async () => {
  const { calls, service } = fixture();
  for (const role of ["owner", "doctor", "staff", "admin"]) await service.list(as(role));
  for (const role of ["owner", "doctor", "staff"]) await assert.rejects(service.list(as(role), "true"), { status: 403 });
  await service.list(as("admin"), "true");
  await assert.rejects(service.list(as("admin"), "yes"), { status: 422 });
  assert.deepEqual(calls.map(c => c[1]), [false, false, false, false, true]);
});

test("only an admin creates a branch, with a slug id and the default room capacities, before any query", async () => {
  const { calls, service } = fixture();
  for (const role of ["owner", "doctor", "staff"])
    await assert.rejects(service.create(as(role), { id: "cn2", code: "CN2", name: "Chi nhánh 2" }), { status: 403 });
  assert.equal(calls.length, 0);
  for (const id of ["", "x", "CN2", "cn_2", "a".repeat(41), 7])
    await assert.rejects(service.create(as("admin"), { id, code: "C", name: "N" }), { status: 422 });
  await assert.rejects(service.create(as("admin"), { id: "cn2", code: "CN2", name: "N", extra: 1 }), { status: 422 });
  await assert.rejects(service.create(as("admin"), { id: "cn2", code: "C 2", name: "N" }), { status: 422 });
  await assert.rejects(service.create(as("admin"), { id: "cn2", code: "C2" }), { status: 422 });
  const saved = await service.create(as("admin"), { id: "cn2", code: "cn2", name: " Chi nhánh 2 ", phone: "" });
  assert.deepEqual(saved, { id: "cn2", code: "CN2", name: "Chi nhánh 2", address: null, phone: null, openingHours: null, isActive: true });
  assert.deepEqual(calls[0][3], { standard: 10, deluxe: 5, vip: 2 });
  assert.deepEqual(DEFAULT_ROOM_CAPACITIES, { standard: 10, deluxe: 5, vip: 2 });
});

test("an admin changes fields, never the id; main cannot be deactivated; unknown branch is 404", async () => {
  const { calls, service } = fixture();
  await assert.rejects(service.update(as("staff"), "cn2", { name: "X" }), { status: 403 });
  await assert.rejects(service.update(as("admin"), "cn2", { id: "cn3" }), { status: 422 });
  await assert.rejects(service.update(as("admin"), "cn2", {}), { status: 422 });
  await assert.rejects(service.update(as("admin"), "cn2", { isActive: "no" }), { status: 422 });
  await assert.rejects(service.update(as("admin"), "main", { isActive: false }), { status: 409 });
  await assert.rejects(service.update(as("admin"), "Bad Id", { name: "X" }), { status: 404 });
  await assert.rejects(service.update(as("admin"), "missing", { name: "X" }), { status: 404 });
  assert.deepEqual(await service.update(as("admin"), "cn2", { isActive: false }), { id: "cn2", isActive: false });
  assert.deepEqual(await service.update(as("admin"), "main", { name: "Cơ sở chính" }), { id: "main", name: "Cơ sở chính" });
  assert.deepEqual(calls.map(c => c[1]), ["missing", "cn2", "main"]);
});
