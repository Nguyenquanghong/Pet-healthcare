import test from 'node:test';
import assert from 'node:assert/strict';
import { BRANCH_ID_PATTERN, DEFAULT_BRANCH_ID, branchAssignable, isBranchId } from '../dist/index.js';

test('M1: a branch id is a 2-40 character lowercase slug; main is the default', () => {
  assert.equal(DEFAULT_BRANCH_ID, 'main');
  for (const id of ['main', 'cn2', 'ha-noi-1', 'a'.repeat(40)]) assert.ok(isBranchId(id), id);
  for (const id of ['', 'm', 'Main', 'cn_2', 'cn 2', 'a'.repeat(41), 'ạ1', 7, null, undefined, ['main']])
    assert.equal(isBranchId(id), false, String(id));
  assert.equal(BRANCH_ID_PATTERN.source, '^[a-z0-9-]{2,40}$');
});

test('M2.2: only staff and doctors (booking.manage without branch.manage) can be limited to branches', () => {
  assert.deepEqual(['owner', 'doctor', 'staff', 'admin', 'nobody'].map(branchAssignable), [false, true, true, false, false]);
});
