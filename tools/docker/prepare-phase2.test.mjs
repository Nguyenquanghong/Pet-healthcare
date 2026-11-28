import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { prepareNotifications } from './prepare-notifications.mjs';
import { preparePhase2, phase2Keys, coreRuntimeKey } from './prepare-phase2.mjs';
const file = text => { const p=join(mkdtempSync(join(tmpdir(),'pet-p2-env-')),'.env');writeFileSync(p,text);return p; };
test('fresh and Notification-only upgrades preserve credentials; repeated preparation never rotates',()=>{
  for(const upgrade of [false,true]){
    const p=file('DATABASE_URL=untouched\nPOSTGRES_PASSWORD=untouched\n');
    if(upgrade)prepareNotifications(p);
    const before=readFileSync(p,'utf8');
    assert.equal(preparePhase2(p),true);
    const after=readFileSync(p,'utf8'),env=parseEnv(after);
    assert.ok(after.startsWith(before));
    assert.equal(new Set(phase2Keys.map(k=>env[k])).size,phase2Keys.length);
    assert.equal(preparePhase2(p),false);assert.equal(readFileSync(p,'utf8'),after);
  }
});
test('partial/blank/duplicate configuration is rejected before any append',()=>{
  for(const text of ['CLINIC_BILLING_TOKEN=\n','CLINIC_BILLING_TOKEN=existing\n',phase2Keys.map(k=>`${k}=${'a'.repeat(64)}`).join('\n')]){
    const p=file(text);assert.throws(()=>preparePhase2(p));assert.equal(readFileSync(p,'utf8'),text);
  }
});
test('an existing configuration gains only the Core runtime password; nothing else moves and it never rotates',()=>{
  // A pre-G4 env file: every other group present, no CORE_RUNTIME_DB_PASSWORD.
  const p=file('DATABASE_URL=untouched\nPOSTGRES_PASSWORD=untouched\n');
  assert.equal(preparePhase2(p),true);
  const legacy=readFileSync(p,'utf8').replace(/\n# Least-privilege Core runtime[^\n]*\n[^\n]*\n/,'');
  assert.ok(!legacy.includes(coreRuntimeKey));
  writeFileSync(p,legacy);
  assert.equal(preparePhase2(p),true);
  const after=readFileSync(p,'utf8'),env=parseEnv(after);
  assert.ok(after.startsWith(legacy),'existing prefix is byte-identical');
  assert.equal(after.slice(legacy.length).match(/^[A-Z_]+=/gm).length,1);
  assert.match(env[coreRuntimeKey],/^[a-f0-9]{64}$/);
  assert.equal(phase2Keys.includes(coreRuntimeKey),false);
  assert.equal(preparePhase2(p),false);assert.equal(readFileSync(p,'utf8'),after);
});
test('Core runtime password: blank or non-URL-safe values are rejected before anything is appended',()=>{
  for(const value of ['','short',"abc'def"+'x'.repeat(40),'p@ss:word/'+'x'.repeat(40)]){
    const p=file(`DATABASE_URL=untouched\n${coreRuntimeKey}='${value}'\n`),before=readFileSync(p,'utf8');
    assert.throws(()=>preparePhase2(p),/CORE_RUNTIME/);assert.equal(readFileSync(p,'utf8'),before);
  }
  const mine='Ab_-'.repeat(10),own=file(`${coreRuntimeKey}=${mine}\n`);
  assert.equal(preparePhase2(own),true);
  assert.ok(readFileSync(own,'utf8').startsWith(`${coreRuntimeKey}=${mine}\n`));
  assert.equal(parseEnv(readFileSync(own,'utf8'))[coreRuntimeKey],mine);
});
