import assert from "node:assert/strict";
import test from "node:test";
import { assertInBranchScope, branchAssignable, branchFilter, branchScope, branchScoped } from "../dist/src/domain/branchScope.js";
import { BranchesService } from "../dist/src/application/services/branches.js";

// M2.2 multi-branch: a staff member or doctor assigned to some branches is limited to them; admins and owners never are.
test("M2.2: only staff and doctors are scoped, and only with branches assigned", () => {
  assert.deepEqual(["owner", "doctor", "staff", "admin"].map(branchAssignable), [false, true, true, false]);
  assert.equal(branchScoped({ role: "staff", branchIds: ["cn2"] }), true);
  assert.equal(branchScoped({ role: "staff", branchIds: [] }), false);
  assert.equal(branchScoped({ role: "admin", branchIds: ["cn2"] }), false, "an admin is chain-wide whatever the data says");
  assert.equal(branchScoped({ role: "staff" }), false);
  assert.equal(branchScope({}), null);
  assert.deepEqual(branchScope({ branchIds: ["cn2"] }), ["cn2"]);
});

test("M2.2: outside the scope a row does not exist (404); a list keeps to the scope, an outside branch lists nothing", () => {
  const staff = { branchIds: ["cn2", "cn3"] };
  assert.doesNotThrow(() => assertInBranchScope(staff, "cn2", "x"));
  assert.throws(() => assertInBranchScope(staff, "main", "Không tìm thấy."), { status: 404, message: "Không tìm thấy." });
  assert.doesNotThrow(() => assertInBranchScope({}, "main", "x"));
  assert.equal(branchFilter({}, undefined), undefined);
  assert.equal(branchFilter({}, "main"), "main");
  assert.deepEqual(branchFilter(staff, undefined), { in: ["cn2", "cn3"] });
  assert.equal(branchFilter(staff, "cn3"), "cn3");
  assert.equal(branchFilter(staff, "main"), "none");
});

test("M2.2: only an admin lists and assigns staff branches; only staff and doctors can be assigned; existing branches only", async () => {
  const calls = [];
  const service = new BranchesService({
    staff: async roles => { calls.push(["staff", roles]); return []; },
    assign: async (userId, roles, branchIds) => { calls.push(["assign", userId, roles, branchIds]); return userId === "missing" ? null : { id: userId, fullName: "S", role: "staff", branchIds }; },
  });
  const admin = { sub: "a", role: "admin" };
  for (const role of ["owner", "doctor", "staff"]) {
    await assert.rejects(service.staff({ sub: role, role }), { status: 403 });
    await assert.rejects(service.assign({ sub: role, role }, "u", { branchIds: [] }), { status: 403 });
  }
  assert.equal(calls.length, 0, "authorize before any query");
  await service.staff(admin);
  assert.deepEqual(calls[0], ["staff", ["doctor", "staff"]]);
  for (const body of [{}, { branchIds: "cn2" }, { branchIds: ["CN2"] }, { branchIds: ["cn2", "cn2"] }, { branchIds: [], extra: 1 }, { branchIds: Array.from({ length: 51 }, (_, i) => "b" + i) }])
    await assert.rejects(service.assign(admin, "u", body), { status: 422 }, JSON.stringify(body));
  assert.deepEqual((await service.assign(admin, "u", { branchIds: ["cn2"] })).branchIds, ["cn2"]);
  assert.deepEqual((await service.assign(admin, "u", { branchIds: [] })).branchIds, [], "empty gives the whole chain back");
  await assert.rejects(service.assign(admin, "missing", { branchIds: [] }), { status: 404 });
});
