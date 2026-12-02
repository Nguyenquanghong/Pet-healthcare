import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readOriginalLocalBaseline } from './original-local-baseline.mjs';
import { baselineRevisions } from './baseline-revisions.mjs';
const snapshot = baselineRevisions(process.cwd(), readOriginalLocalBaseline(process.cwd()));
// baselineRevisions already failed on a changed or missing file; every entry is either compared bytes or a reviewed removal.
// In an extracted handoff, files the packager left out on purpose (included:false in its verified manifest) are absent.
const removed = snapshot.filter(file => file.currentSha256 === null);
const omitted = snapshot.filter(file => file.included === false && file.currentSha256 !== null && !existsSync(file.path));
for (const file of snapshot)
  assert.equal(file.currentSha256 === null || omitted.includes(file), !existsSync(file.path), `Unreviewed state: ${file.path}`);
const checked = snapshot.length - removed.length - omitted.length;
// Every entry is accounted for above (compared, reviewed removal or left out of the package); none may be vacuous.
assert.ok(checked > 0, 'Must compare actual original files');
console.log(
  `Original local changes preserved: ${checked} SHA256 checks PASS, ${removed.length} reviewed removals, ${omitted.length} left out of this package.`,
);
