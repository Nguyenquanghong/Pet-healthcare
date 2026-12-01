import test from 'node:test';
import assert from 'node:assert/strict';
import {list} from '../../../services/clinic/dist/infrastructure/queries/authoritativeLists.js';

const actor={sub:'owner-a',role:'owner'};
const directory={lookup:async()=>({pets:[{id:'pet-a',ownerId:actor.sub,name:'Fixture',directoryVersion:1}],owners:[{id:actor.sub,fullName:'Fixture',directoryVersion:1}]})};

test('medical list compatibility preserves owner scope and redacts records and linked appointments',async()=>{
  const row={id:'record',ownerId:actor.sub,petId:'pet-a',appointmentId:'appointment',visitDate:new Date('2028-02-01'),followUpDate:null,weightKg:'12.34',temperatureC:'38.5',internalNote:'Private record'};
  const appointment={id:'appointment',ownerId:actor.sub,petId:'pet-a',appointmentDate:new Date('2028-02-01'),appointmentTime:'09:00',internalNote:'Private appointment'};
  const tx={medicalRecord:{count:async({where})=>{assert.deepEqual(where,{ownerId:actor.sub});return 1;},findMany:async()=>[row]},
    appointment:{findMany:async({where})=>{assert.deepEqual(where,{id:{in:['appointment']},ownerId:actor.sub});return[appointment];}}};
  const db={$transaction:async(work,options)=>{assert.deepEqual(options,{isolationLevel:'RepeatableRead'});return work(tx);}};
  const result=await list(db,'medicalRecords',actor,directory,{ownerId:'owner-b'});
  assert.equal(result.items[0].visitDate,'2028-02-01');assert.equal(result.items[0].weightKg,12.34);
  assert.ok(!('internalNote' in result.items[0]));assert.ok(!('internalNote' in result.related.appointments[0]));
  assert.deepEqual(result.related.medicalRecords,[]);assert.equal(result.pagination.total,1);assert.deepEqual(result.counts,{});
});

test('medical image list retains scoped pagination, signs a valet key per stored image and exposes no storage fields',async()=>{
  const image={id:'image',ownerId:actor.sub,petId:'pet-a',title:'Fixture',imageUrl:null,storageKey:'images/image',sizeBytes:8,sha256:'a'.repeat(64),mimeType:'image/png',createdAt:new Date('2028-02-01')};
  const blobs={signedGetUrl:key=>({url:'https://blob.test/'+key,expiresAt:new Date('2028-02-01T00:05:00Z')})};
  const tx={medicalImage:{count:async({where})=>{assert.deepEqual(where,{deletedAt:null,ownerId:actor.sub});return 1;},findMany:async query=>{
    assert.deepEqual(query.orderBy,[{createdAt:'desc'},{id:'desc'}]);assert.equal(query.skip,0);assert.equal(query.take,20);return[image];
  }}};
  const db={$transaction:async(work,options)=>{assert.deepEqual(options,{isolationLevel:'RepeatableRead'});return work(tx);}};
  const result=await list(db,'medicalImages',actor,directory,{},blobs);
  assert.deepEqual(Object.keys(result.items[0]).sort(),['createdAt','id','mimeType','petId','sizeBytes','title','url','urlExpiresAt']);
  assert.equal(result.items[0].url,'https://blob.test/images/image');assert.equal(result.items[0].sizeBytes,8);assert.deepEqual(result.related.medicalImages,[]);
  assert.equal(result.pagination.total,1);assert.deepEqual(result.related.owners,[{id:actor.sub,fullName:'Fixture',directoryVersion:1}]);
});

test('legacy base64 rows list without content or URL; stored rows fail closed when no bucket is configured',async()=>{
  const row=over=>({id:'image',ownerId:actor.sub,petId:'pet-a',title:'Fixture',imageUrl:'data:image/png;base64,AA==',storageKey:null,sizeBytes:null,sha256:null,mimeType:'image/png',createdAt:new Date('2028-02-01'),...over});
  const db=rows=>({$transaction:async work=>work({medicalImage:{count:async()=>rows.length,findMany:async()=>rows}})});
  const legacy=await list(db([row({})]),'medicalImages',actor,directory,{});
  assert.deepEqual(legacy.items[0],{id:'image',petId:'pet-a',title:'Fixture',mimeType:'image/png',createdAt:new Date('2028-02-01'),sizeBytes:null,url:null,urlExpiresAt:null});
  await assert.rejects(list(db([row({imageUrl:null,storageKey:'images/image',sizeBytes:8})]),'medicalImages',actor,directory,{}),error=>error.status===503);
});

// CL-01 (review 02/12): a record is chain-wide, but the appointment linked to it (owner note, internal note, doctor)
// is not shown to a staff member or doctor outside that appointment's branch, as the appointment routes answer 404.
test('linked appointments of a medical record stay within the branches of a scoped doctor or staff member',async()=>{
  const record={id:'rec-main',ownerId:'owner-a',petId:'pet-a',appointmentId:'appt-main',visitDate:new Date('2028-02-01'),followUpDate:null,weightKg:null,temperatureC:null,internalNote:'Record note'};
  const appointments=[{id:'appt-main',ownerId:'owner-a',petId:'pet-a',branchId:'main',appointmentDate:new Date('2028-02-01'),appointmentTime:'09:00',internalNote:'MAIN_INTERNAL'}];
  const matches=(row,where)=>Object.entries(where).every(([k,v])=>v&&typeof v==='object'&&'in' in v?v.in.includes(row[k]):row[k]===v);
  const tx={medicalRecord:{count:async()=>1,findMany:async()=>[record]},appointment:{findMany:async({where})=>appointments.filter(a=>matches(a,where))}};
  const db={$transaction:async work=>work(tx)};
  const asked=[];
  const directory=scope=>({lookup:async()=>({pets:[],owners:[]}),branchScope:async()=>{asked.push(scope);return scope;}});
  const read=(actor,scope)=>list(db,'medicalRecords',actor,directory(scope),{id:'rec-main'});
  const outside=await read({sub:'doctor-cn2',role:'doctor'},['cn2']);
  assert.equal(outside.items.length,1,'the record itself stays visible chain-wide');
  assert.deepEqual(outside.related.appointments,[],'no appointment of main for a doctor of cn2');
  const staff=await read({sub:'staff-cn2',role:'staff'},['cn2']);
  assert.deepEqual(staff.related.appointments,[]);
  const inside=await read({sub:'doctor-main',role:'doctor'},['main']);
  assert.deepEqual(inside.related.appointments.map(a=>[a.id,a.internalNote]),[['appt-main','MAIN_INTERNAL']]);
  const unscoped=await read({sub:'doctor-all',role:'doctor'},null);
  assert.equal(unscoped.related.appointments.length,1,'a doctor of the whole chain keeps the link');
  asked.length=0;
  const admin=await read({sub:'admin-1',role:'admin'},['cn2']);
  assert.equal(admin.related.appointments.length,1,'an admin is never branch-scoped');
  const owner=await read({sub:'owner-a',role:'owner'},['cn2']);
  assert.equal(owner.related.appointments.length,1,'the owner sees their own appointment');
  assert.ok(!('internalNote' in owner.related.appointments[0]));
  assert.deepEqual(asked,[],'admin and owner never ask Core for a branch scope');
});
