// frontend/src/services/requestKey.ts: Idempotency keys must be produced over plain HTTP too, where browsers leave
// crypto.randomUUID undefined (not a secure context). Run with: node --import tsx --test tools/phase2/request-key.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { webcrypto } from 'node:crypto';

const { newRequestKey } = await import('../../frontend/src/services/requestKey.ts');
const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('without randomUUID (plain HTTP page) a version 4 UUID still comes from getRandomValues', () => {
  const insecure = { getRandomValues: a => webcrypto.getRandomValues(a) };
  const keys = new Set(Array.from({ length: 2000 }, () => newRequestKey(insecure)));
  assert.equal(keys.size, 2000, 'no repeats');
  for (const key of keys) assert.match(key, V4);
});

test('version and variant bits are forced whatever the random bytes are', () => {
  for (const fill of [0x00, 0xff]) assert.match(newRequestKey({ getRandomValues: a => a.fill(fill) }), V4);
  assert.equal(newRequestKey({ getRandomValues: a => a.fill(0) }), '00000000-0000-4000-8000-000000000000');
});

test('randomUUID is used when the context provides it', () => {
  assert.equal(newRequestKey({ getRandomValues: () => { throw new Error('not used'); }, randomUUID: () => 'from-randomUUID' }), 'from-randomUUID');
  assert.match(newRequestKey(), V4, 'default source is globalThis.crypto');
});

test('frontend code takes request keys from requestKey.ts, never crypto.randomUUID directly', () => {
  const root = resolve(import.meta.dirname, '../../frontend/src'), offenders = [];
  const walk = dir => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) walk(path); else if (/\.(ts|tsx)$/.test(name) && !path.endsWith(join('services', 'requestKey.ts')) && /\brandomUUID\b/.test(readFileSync(path, 'utf8'))) offenders.push(path.slice(root.length + 1)); } };
  walk(root);
  assert.deepEqual(offenders, [], 'use newRequestKey() from services/requestKey.ts: randomUUID is undefined on plain-HTTP pages');
});
