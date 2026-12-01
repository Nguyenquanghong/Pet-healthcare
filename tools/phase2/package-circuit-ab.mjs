// Package two dirty snapshots without committing or exporting private runtime files.
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { selectedSourceFiles, readProvenance, describeFiles, hashValue, manifestFile, verifyBundle, sha256 } from './source-provenance.mjs';

const baseline = process.argv[2];
if (!baseline) throw new Error('Usage: node tools/phase2/package-circuit-ab.mjs <captured-before-fix-circuitBreaker.ts>');
const root = resolve('.'), id = randomUUID(), output = resolve('test-results/circuit-ab-' + id);
mkdirSync(output);
const changedPath = 'packages/runtime/src/circuitBreaker.ts';
const old = readFileSync(resolve(baseline));
if (old.equals(readFileSync(changedPath))) throw new Error('A and B are identical');
const manifests = {};
// This is a new benchmark snapshot, not an update of the historical handoff H
// baseline. Record today's dirty provenance without rewriting old receipts.
const files = selectedSourceFiles(root).filter(p => !p.endsWith('.ipynb') && !/\/Results\//i.test(p) && !p.startsWith('phase2-plan/'));
const provenance = readProvenance(root);
for (const variant of ['A', 'B']) {
  const destination = join(output, variant);
  mkdirSync(destination);
  for (const path of files) {
    const target = join(destination, path); mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(root, path), target);
  }
  if (variant === 'A') writeFileSync(join(destination, changedPath), old);
  const body = { version: 1, kind: 'phase2-source-handoff', id, createdAt: new Date().toISOString(),
    files: describeFiles(destination, files), provenance, originalLocalBaseline: [],
    scope: 'New A/B benchmark snapshot of current authorized dirty source, not a revision of the historical H handoff; no runtime env, keys, DB or build artifacts' };
  body.sourceHash = hashValue(body.files);
  body.abVariant = variant;
  body.abNote = variant === 'A' ? 'Current dirty source with the captured pre-fix breaker restored' : 'Current dirty source with generation guard';
  const manifest = { ...body, manifestHash: hashValue(body) };
  writeFileSync(join(destination, manifestFile), JSON.stringify(manifest, null, 2) + '\n');
  verifyBundle(destination, manifest.sourceHash);
  manifests[variant] = manifest;
}
const a = new Map(manifests.A.files.map(f => [f.path, f.sha256]));
const changed = manifests.B.files.filter(f => a.get(f.path) !== f.sha256).map(f => f.path);
if (JSON.stringify(changed) !== JSON.stringify([changedPath])) throw new Error('Unexpected A/B source differences');
const study = { version: 1, study: 'circuit-breaker-generation-ab-v1', id, createdAt: new Date().toISOString(),
  changed, sourceHashes: Object.fromEntries(Object.entries(manifests).map(([v, m]) => [v, m.sourceHash])),
  manifestHashes: Object.fromEntries(Object.entries(manifests).map(([v, m]) => [v, m.manifestHash])),
  order: ['A', 'B', 'B', 'A', 'A', 'B'], rates: [20, 40], warmup: 120, seconds: 450,
  noRegressionRatio: 1.10, minimumSamplesPerOperation: 1000,
  provenance: manifests.B.provenance, scope: 'Full stack healthy load through Core ingress, controlled component fault probes, no real payments' };
writeFileSync(join(output, 'study.json'), JSON.stringify(study, null, 2));
const zip = join(output, 'circuit-breaker-ab-input.zip');
execFileSync('python', ['-m', 'zipfile', '-c', zip, 'study.json', 'A', 'B'], { cwd: output, stdio: 'pipe' });
writeFileSync(zip + '.sha256', sha256(readFileSync(zip)) + '  circuit-breaker-ab-input.zip\n');
console.log(JSON.stringify({ output, zip, bytes: readFileSync(zip).length, sourceHashes: study.sourceHashes, changed }));
