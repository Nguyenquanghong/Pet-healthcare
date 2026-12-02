import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import test from 'node:test';
import { bundleFiles } from './source-provenance.mjs';

// Review 02/12 (package links): every relative link in a packaged Markdown document must reach a file or folder that is
// itself in the handoff package, so a receiver never opens a dead link.
test('every relative link of a packaged document stays inside the package', () => {
  // bundleFiles: the verified manifest in an extracted handoff (no .git there), else the selection from the checkout.
  const files = bundleFiles(process.cwd());
  const inPackage = new Set(files);
  for (const file of files) {
    const parts = file.split('/');
    for (let i = 1; i < parts.length; i++) inPackage.add(parts.slice(0, i).join('/'));
  }
  const broken = [];
  for (const file of files.filter(path => path.endsWith('.md'))) {
    for (const match of readFileSync(file, 'utf8').matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
      const link = decodeURIComponent(match[1]);
      if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue;
      const target = posix.normalize(posix.join(posix.dirname(file), link)).replace(/\/$/, '');
      if (!inPackage.has(target)) broken.push(`${file} -> ${link}`);
    }
  }
  assert.deepEqual(broken, [], 'links to files outside the handoff package');
});
