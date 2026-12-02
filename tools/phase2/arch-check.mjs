// `npm run arch:check`: every architecture fitness function in one run, with a
// PASS/FAIL table; exit 1 if any check fails. Read-only apart from the contracts build inside `phase2:test:contracts`.
// Run phase2:build first: the permission matrix runs the built services, and the architecture rules (gateway-routes-single-source)
// and the metric S6 read the already built packages/contracts/dist, which that later step does not rebuild in time.
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';

const root=resolve(import.meta.dirname,'../..');
const checks=[
  {name:'inter-service boundaries',protects:'ADR-01, NFR05',command:[process.execPath,'tools/phase2/check-boundaries.mjs']},
  {name:'Core layering',protects:'Phase 1 layering, AQ-13',command:[process.execPath,'backend/scripts/check-architecture.mjs']},
  {name:'architecture rules (layering, events, gateway, grants, permissions, route scope)',protects:'ADR-03, NFR04, NFR12, P7 least privilege, AQ-05, K2',command:[process.execPath,'tools/phase2/check-architecture-rules.mjs']},
  {name:'OpenAPI matches routes',protects:'NFR10, NFR12',command:[process.execPath,'backend/scripts/check-openapi.mjs']},
  // One fixed command string (no user input): npm needs a shell on Windows.
  {name:'wire contracts + OpenAPI inventory',protects:'ADR-03/04, NFR10',command:['npm run phase2:test:contracts'],shell:true},
  {name:'Phase 2 code formatted (Prettier)',protects:'maintainability',command:['npm run format:check:phase2'],shell:true},
  {name:'notification single writer',protects:'ADR-03, P2',command:[process.execPath,'tools/phase2/check-notification-writers.mjs']},
  {name:'document links',protects:'NFR12 (reproducible handoff)',command:[process.execPath,'tools/phase2/check-document-links.mjs']},
  {name:'alert rules reference real metrics',protects:'NFR12, ops',command:[process.execPath,'tools/phase2/check-alert-metrics.mjs']},
  {name:'permission matrix over HTTP (4 roles x every guard)',protects:'AQ-05, NFR04',command:[process.execPath,'--test','tools/phase2/permission-matrix.test.mjs']},
  {name:'permission matrix, Phase 1 routes (appointments, medical records, manual send)',protects:'AQ-05, NFR04',command:[process.execPath,'--test','tools/phase2/permission-matrix-legacy.test.mjs']},
  {name:'Clinic request scope (what the HTTP layer decides before a handler)',protects:'AQ-05, ADR-P12, K2',command:[process.execPath,'--test','tools/phase2/clinic-scope.test.mjs']},
  {name:'Clinic route registry (declared scope, assertRoutes, metric labels)',protects:'AQ-05, K2',command:[process.execPath,'--test','tools/phase2/clinic-routes.test.mjs']},
  {name:'Core HTTP surface (production composition in 3 configurations, saga on a double)',protects:'AQ-05, K3',command:[process.execPath,'--test','tools/phase2/core-surface.test.mjs']},
  {name:'Clinic inbox refuses a billing event without appointmentId (no transaction, permanent failure)',protects:'P03, K4',command:[process.execPath,'--test','tools/phase2/clinic-inbox.test.mjs']},
  {name:'notification branchId only for a branch other than main (Clinic writer and services)',protects:'M2.3, ADR-03',command:[process.execPath,'--test','tools/phase2/notification-branch.test.mjs']},
  {name:'notification inbox keeps a branch-limited staff member to their branches (Core proof, fail closed)',protects:'M2.2, AQ-05, NOTIF-BRANCH-SCOPE',command:[process.execPath,'--test','tools/phase2/notification-inbox-scope.test.mjs']},
  {name:'medical record never completes an appointment outside the actor branches',protects:'M2.2, AQ-05',command:[process.execPath,'--test','tools/phase2/medical-branch-scope.test.mjs']},
  {name:'clinic dashboard keeps to the actor branches (appointment rows and counts)',protects:'M2.2, AQ-05',command:[process.execPath,'--test','tools/phase2/clinic-dashboard-branch.test.mjs']},
  {name:'medical record lists show linked appointments only within the actor branches',protects:'M2.2, AQ-05, CL-01',command:[process.execPath,'--test','tools/phase2/cqrs/medical-lists.test.mjs']},
  {name:'an owner books or moves only to a slot that has not started (staff may record one)',protects:'CL-02, functional correctness',command:[process.execPath,'--test','tools/phase2/appointment-past-slot.test.mjs']},
  {name:'availability counts the branch places per slot for a slot not booked yet',protects:'M2.1',command:[process.execPath,'--test','tools/phase2/availability-branch-capacity.test.mjs']},
  {name:'booking lifecycle matrix (every from x to, guards, roles)',protects:'P01, functional correctness',command:[process.execPath,'--test','tools/phase2/lifecycle-matrix.test.mjs']},
  {name:'frontend API types generated from OpenAPI (fresh, aliased)',protects:'AQ-07, NFR10',command:[process.execPath,'--test','tools/phase2/api-types.test.mjs']},
];
const rows=[];
for(const check of checks){
  const started=Date.now(),[cmd,...args]=check.command;
  const r=spawnSync(cmd,args,{cwd:root,encoding:'utf8',shell:check.shell??false});
  const tail=((r.stdout||'')+(r.stderr||'')).trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]??'';
  rows.push({status:r.status===0?'PASS':'FAIL',check:check.name,protects:check.protects,seconds:((Date.now()-started)/1000).toFixed(1),last:tail.slice(0,140)});
}
for(const r of rows)process.stdout.write(`${r.status}  ${r.check.padEnd(52)} ${r.seconds.padStart(5)}s  [${r.protects}]\n${r.status==='FAIL'?'      '+r.last+'\n':''}`);
const failed=rows.filter(r=>r.status!=='PASS').length;
process.stdout.write(`\n${rows.length-failed}/${rows.length} architecture checks PASS\n`);
process.exitCode=failed?1:0;
