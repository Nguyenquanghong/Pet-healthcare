import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readOriginalLocalBaseline } from './original-local-baseline.mjs';
import { baselineRevisions } from './baseline-revisions.mjs';
const snapshot = baselineRevisions(process.cwd(), readOriginalLocalBaseline(process.cwd()));
// baselineRevisions already failed on a changed or missing file; every entry is either compared bytes or a reviewed removal.
const removed = snapshot.filter(file => file.currentSha256 === null);
for (const file of snapshot) assert.equal(file.currentSha256 === null, !existsSync(file.path), `Unreviewed state: ${file.path}`);
const checked = snapshot.length - removed.length;
assert.ok(checked >= 8, 'Must compare actual original files');
console.log(`Original local changes preserved: ${checked} SHA256 checks PASS, ${removed.length} reviewed removals.`);
