import test from 'node:test';
import assert from 'node:assert/strict';
import { AppointmentService } from '../../services/clinic/dist/application/services/appointments.js';

// M2.1: a slot with no usage row yet shows the branch's own places per slot, not the chain default (availability
// asks slotPolicy for the branch). No Docker; needs `npm run phase2:build` (reads services/clinic/dist).
const owner = { sub: 'owner-1', role: 'owner' };
function clinic(branch) {
  const asked = [];
  const appointments = {
    branch: () => branch,
    slotPolicy: async (type, branchId) => {
      asked.push(branchId);
      const capacity = branchId === 'cn2' ? 4 : 1;
      return { type, resourceGroup: 'exam', durationMinutes: 30, capacity, openTime: null, closeTime: null, stepMinutes: null, fixedSlots: ['09:00'] };
    },
    slotUsage: async () => [],
    doctorSlots: async () => [],
  };
  return { asked, service: new AppointmentService({ appointments, unitOfWork: { run: work => work({ appointments }) } }, {}) };
}

test('availability at cn2 counts cn2 places for a slot nobody booked yet; main keeps the default', async () => {
  const cn2 = clinic({ id: 'cn2', name: 'CN2', isActive: true });
  const there = await cn2.service.availability(owner, { type: 'general_checkup', date: '2099-06-01', branchId: 'cn2' });
  assert.deepEqual(cn2.asked, ['cn2']);
  assert.equal(there.slots[0].remaining, 4);

  const main = clinic(undefined);
  const home = await main.service.availability(owner, { type: 'general_checkup', date: '2099-06-01' });
  assert.deepEqual(main.asked, ['main']);
  assert.equal(home.slots[0].remaining, 1);
});
