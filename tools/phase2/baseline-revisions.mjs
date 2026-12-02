import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {manifestFile,sha256,verifyBundle} from './source-provenance.mjs';

// A historical baseline must not be rewritten when a later authorized fix changes
// one of its files. Pin BOTH byte hashes and keep the reviewed reason in manifest.
export function baselineRevisions(root,baseline){
  const path=resolve(root,'phase2-plan/evidence/baseline-revisions.json');
  const revisions=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):[];
  if(!Array.isArray(revisions)||new Set(revisions.map(r=>r.path)).size!==revisions.length)throw new Error('SOURCE_INVALID_BASELINE_REVISIONS');
  // A reviewed removal is pinned as {removed:true, currentSha256:null}; any other revision pins the reviewed new bytes.
  for(const r of revisions){
    const pinned=r.removed===true?r.currentSha256===null:r.removed===undefined&&/^[a-f0-9]{64}$/.test(r.currentSha256??'');
    if(!baseline.some(b=>b.path===r.path&&b.sha256===r.originalSha256)||!pinned||typeof r.reason!=='string'||r.reason.length<20)throw new Error('SOURCE_INVALID_BASELINE_REVISION');
  }
  const omitted=packagedOmissions(root);
  return baseline.map(b=>{
    const r=revisions.find(r=>r.path===b.path);
    // Review 02/12: a missing original file is a failure unless its removal was reviewed; it was skipped before, so a
    // check could pass with files gone.
    if(!existsSync(resolve(root,b.path))){
      if(r?.removed)return {...b,currentSha256:null,authorizedRevision:r};
      // Review 02/12 (round 2): in an extracted handoff, a file the packager left out on purpose is absent by design.
      if(omitted.has(b.path))return {...b,included:false};
      throw new Error('SOURCE_ORIGINAL_LOCAL_MISSING');
    }
    if(r?.removed)throw new Error('SOURCE_ORIGINAL_LOCAL_CHANGED');
    const actual=eolHashes(readFileSync(resolve(root,b.path)));
    if(actual.has(b.sha256)){if(r)throw new Error('SOURCE_STALE_BASELINE_REVISION');return b;}
    if(!r||!actual.has(r.currentSha256))throw new Error('SOURCE_ORIGINAL_LOCAL_CHANGED');
    return {...b,currentSha256:r.currentSha256,authorizedRevision:r};
  });
}

// The original files a verified handoff manifest records as left out of the package (included:false). Empty outside
// an extracted handoff: in a checkout, every original file must be present or have a reviewed removal.
export function packagedOmissions(root){
  if(!existsSync(resolve(root,manifestFile)))return new Set();
  return new Set((verifyBundle(root).originalLocalBaseline??[]).filter(b=>b.included===false&&b.currentSha256!==null).map(b=>b.path));
}

// Review 02/12 (CI): pins were taken from a Windows checkout (core.autocrlf: CRLF) and are read on Linux (LF), so the
// same content must match whichever line endings git wrote. Only line endings are ignored: any other byte still counts.
export function eolHashes(bytes){
  const lf=Buffer.from(bytes.toString('latin1').replace(/\r\n/g,'\n'),'latin1');
  const crlf=Buffer.from(lf.toString('latin1').replace(/\n/g,'\r\n'),'latin1');
  return new Set([sha256(bytes),sha256(lf),sha256(crlf)]);
}
