import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {safePath} from './source-provenance.mjs';

// Machine input for source packaging; the original work journal is kept locally.
export function readOriginalLocalBaseline(root){
  const snapshot=JSON.parse(readFileSync(resolve(root,'phase2-plan/evidence/original-local-baseline.json'),'utf8'));
  if(snapshot.version!==1||!Array.isArray(snapshot.files)||snapshot.files.length===0)throw new Error('SOURCE_INVALID_LOCAL_BASELINE');
  const names=new Set();
  for(const file of snapshot.files){
    safePath(file.path);
    const name=file.path.toLowerCase();
    if(names.has(name)||! /^[a-f0-9]{64}$/.test(file.sha256??''))throw new Error('SOURCE_INVALID_LOCAL_BASELINE');
    names.add(name);
  }
  return snapshot.files.map(({path,sha256})=>({path,sha256}));
}
