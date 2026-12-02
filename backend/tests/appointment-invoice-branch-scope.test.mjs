// M2.2: a staff member limited to some branches bills only appointments of those branches, on the first attempt
// and on every retry (the scope is read from the current account, never from the operation row or the token).
import test from 'node:test';
import assert from 'node:assert/strict';
import { AppointmentInvoices } from '../dist/src/application/services/appointmentInvoices.js';
import { fees } from '../dist/src/domain/billing/charges.js';

function harness({ branchIds, sourceBranch, expectedRevision = null }) {
  const account = { role: 'staff', branchIds };
  const op = {
    id: 'op-1', actorId: 'staff-1', actorRole: 'staff', operationType: 'invoice.create', appointmentId: 'appt-1',
    state: 'PREPARING', expectedRevision, invoiceId: null,
    payload: fees({ type: 'appointment', relatedId: 'appt-1', subtotal: 200000, taxAmount: 0, discountAmount: 0 }, false),
  };
  const snapshot = {
    appointmentId: 'appt-1', ownerId: 'owner-1', petId: 'pet-1', revision: 3, type: 'checkup',
    serviceName: 'Khám', clinicName: 'CN', date: '2099-01-01', time: '09:00',
    ...(sourceBranch === 'main' ? {} : { branchId: sourceBranch }),
  };
  const calls = { source: 0, prepare: 0, updates: [], events: [], invoices: 0 };
  const tx = {
    invoiceForAppointment: async () => null,
    createInvoice: async () => (calls.invoices++, { id: 'inv-1', invoiceCode: 'INV-1' }),
    notify: async () => {},
    update: async (_id, data) => (calls.updates.push(data), Object.assign(op, { state: data.state })),
    publish: async event => calls.events.push(event.eventType),
  };
  const store = {
    currentActor: async () => account,
    find: async () => ({ ...op }),
    invoiceForAppointment: async () => null,
    setExpectedRevision: async (_id, revision) => { op.expectedRevision = revision; },
    ownerFacts: async () => ({ pet: { ownerId: 'owner-1' }, owner: { role: 'owner' } }),
    terminal: async (_id, work) => work(tx, { ...op }),
    isUniqueViolation: () => false,
    invoiceWithItems: async id => ({ id, branchId: sourceBranch, items: [] }),
  };
  const remote = {
    source: async () => (calls.source++, snapshot),
    prepare: async () => (calls.prepare++, snapshot),
  };
  return { service: new AppointmentInvoices(store, remote), store, account, calls, op };
}

test('a staff member scoped to cn2 cannot bill an appointment of main (aborted before any reservation)', async () => {
  const { service, calls } = harness({ branchIds: ['cn2'], sourceBranch: 'main' });
  await service.resume('op-1');
  assert.equal(calls.prepare, 0, 'no reservation is taken at Clinic');
  assert.equal(calls.invoices, 0);
  assert.deepEqual(calls.updates.map(u => [u.state, u.errorStatus, u.errorCode]), [['ABORTED', 404, 'Billing source not found.']]);
  assert.deepEqual(calls.events, ['billing.operation-aborted.v1']);
});

test('a known revision (named by the request, or kept from an attempt before the scope changed) is no way around it', async () => {
  const { service, calls } = harness({ branchIds: ['cn2'], sourceBranch: 'main', expectedRevision: 3 });
  await service.resume('op-1');
  assert.equal(calls.source, 1, 'a scoped actor reads the source even with a revision');
  assert.equal(calls.prepare, 0, 'no reservation is taken at Clinic for another branch');
  assert.equal(calls.invoices, 0);
  assert.deepEqual(calls.updates.map(u => [u.state, u.errorStatus]), [['ABORTED', 404]]);
  assert.deepEqual(calls.events, ['billing.operation-aborted.v1']);
});

test('the reserved snapshot is checked too (a source that answers in scope, a reservation that does not)', async () => {
  const h = harness({ branchIds: ['cn2'], sourceBranch: 'main', expectedRevision: 3 });
  const inScope = { appointmentId: 'appt-1', ownerId: 'owner-1', petId: 'pet-1', revision: 3, type: 'checkup', serviceName: 'Khám', clinicName: 'CN', date: '2099-01-01', time: '09:00', branchId: 'cn2' };
  const prepared = { ...inScope }; delete prepared.branchId;
  const service = new AppointmentInvoices(h.store, { source: async () => inScope, prepare: async () => prepared });
  await service.resume('op-1');
  assert.equal(h.calls.invoices, 0);
  assert.deepEqual(h.calls.updates.map(u => u.state), ['ABORTED']);
});

test('polling or replaying a committed operation after the scope changed does not show the invoice', async () => {
  const { service } = harness({ branchIds: ['cn2'], sourceBranch: 'main' });
  const op = { id: 'op-1', state: 'COMMITTED', invoiceId: 'inv-1' };
  await assert.rejects(service.result(op, { sub: 'staff-1', role: 'staff', branchIds: ['cn2'] }), { status: 404 });
  assert.equal((await service.result(op, { sub: 'staff-1', role: 'staff' })).invoiceId, 'inv-1');
  assert.equal((await service.result(op)).invoiceId, 'inv-1', 'the worker reads without an actor');
});

test('in scope (and unscoped staff) bill as before', async () => {
  for (const [branchIds, sourceBranch] of [[['cn2'], 'cn2'], [[], 'main'], [['main', 'cn2'], 'main']]) {
    const { service, calls } = harness({ branchIds, sourceBranch });
    await service.resume('op-1');
    assert.equal(calls.invoices, 1, `${branchIds} -> ${sourceBranch}`);
    assert.deepEqual(calls.events, ['billing.invoice-issued.v1']);
  }
});
