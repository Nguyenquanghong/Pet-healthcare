import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataset } from '../../benchmarks/phase2/dataset.mjs';

test('deep fixture respects shared slot and hotel capacity across 40 owners', async () => {
  const visits = [], stays = [];
  const create = async ({data}) => data;
  const noop = async () => {};
  const db = {
    core: {user:{create},pet:{createMany:noop},hotelBooking:{createMany:async ({data})=>stays.push(...data)},invoice:{createMany:noop}},
    clinic: {appointment:{createMany:async ({data})=>visits.push(...data)},medicalRecord:{createMany:noop}},
  };
  await createDataset(db,{run:'fixture',hash:{},count:40,anchor:new Date('2026-11-26T00:00:00Z')});
  assert.equal(visits.length,4800); assert.equal(stays.length,1200);
  const occupied=new Map(), hotelNights=new Map();
  for(const v of visits.filter(v=>v.status!=='cancelled')) {
    const group=v.type==='spa_bath'?'spa':'exam', minutes=Number(v.appointmentTime.slice(0,2))*60+Number(v.appointmentTime.slice(3));
    for(let offset=0;offset<(group==='spa'?90:30);offset+=30) {
      const key=group+':'+v.appointmentDate.toISOString()+':'+(minutes+offset);
      occupied.set(key,(occupied.get(key)??0)+1);
    }
  }
  for(const n of occupied.values()) assert.ok(n<=2,'P10 slot capacity exceeded');
  for(const h of stays){const key=h.checkIn.toISOString();hotelNights.set(key,(hotelNights.get(key)??0)+1);}
  for(const n of hotelNights.values()) assert.ok(n<=10,'AQ10 room capacity exceeded');
});
