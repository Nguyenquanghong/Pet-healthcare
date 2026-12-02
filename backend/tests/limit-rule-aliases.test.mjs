import assert from 'node:assert/strict';
import test from 'node:test';
import { coreLimitRules } from '../dist/src/composition/limitRules.js';

// LIMIT-ROUTE-ALIASES and LIMIT-ADMIN-IGNORED-EMAIL (review 02/12): Core's rate-limit rules see a path as the Express
// router does (case-insensitive, a trailing slash allowed), and the sign-in account bucket follows the field the
// route signs in with. The rules are called as the runtime calls them (packages/runtime limitPolicy: first answer wins).
function policy(method, path, body) {
  const context = {
    req: { method, path, body },
    ip: 'ip:203.0.113.9',
    bucket: (identity, limit, windowMs = 900000) => ({ identity, limit, windowMs }),
    limit: (_name, fallback) => fallback,
    actor: () => undefined,
    identity: () => 'actor:owner-1',
    general: options => ({ group: 'general', ...(options ?? {}) }),
  };
  for (const rule of coreLimitRules) {
    const answer = rule(context);
    if (answer) return answer;
  }
  return { group: 'general' };
}
const ids = p => (p.buckets ?? []).map(b => b.identity);

test('every alias of a sign-in route the router accepts spends the same account bucket', () => {
  const owner = { email: 'Owner@Example.test', password: 'x' };
  const canonical = policy('POST', '/auth/owner/login', owner);
  assert.equal(canonical.group, 'auth-login');
  assert.deepEqual(ids(canonical), ['ip:203.0.113.9', 'account:owner-login:owner@example.test']);
  for (const alias of ['/auth/owner/login/', '/auth/OWNER/LOGIN', '/Auth/Owner/Login/'])
    assert.deepEqual(policy('POST', alias, owner), canonical, alias);
  const admin = policy('POST', '/auth/admin/login', { username: 'Admin', password: 'x' });
  assert.deepEqual(ids(admin), ['ip:203.0.113.9', 'account:admin-login:admin']);
  assert.deepEqual(policy('POST', '/AUTH/ADMIN/LOGIN/', { username: 'admin ', password: 'x' }), admin);
});

test('an admin login bucket follows the username; an email the handler ignores never changes it', () => {
  const base = ids(policy('POST', '/auth/admin/login', { username: 'admin', password: 'x' }));
  for (const email of ['ignored-a@example.test', 'ignored-b@example.test', '', { nested: true }])
    assert.deepEqual(ids(policy('POST', '/auth/admin/login', { username: 'admin', email, password: 'x' })), base, JSON.stringify(email));
  assert.notDeepEqual(ids(policy('POST', '/auth/admin/login', { username: 'other', password: 'x' })), base, 'another username, another bucket');
  // The owner login still follows the email, and a username sent with it does not change the bucket either.
  const owner = ids(policy('POST', '/auth/owner/login', { email: 'a@example.test', password: 'x' }));
  assert.deepEqual(ids(policy('POST', '/auth/owner/login', { email: 'a@example.test', username: 'zz', password: 'x' })), owner);
  // Owner and admin buckets never meet, even for the same string.
  assert.notDeepEqual(ids(policy('POST', '/auth/admin/login', { username: 'a@example.test' })), owner);
});

test('the rescue form: aliases of the static parts share the token buckets; the token keeps its case', () => {
  const canonical = policy('POST', '/public/pets/AbC123/rescue-reports', {});
  assert.equal(canonical.group, 'public-rescue');
  assert.deepEqual(ids(canonical).slice(1), ['rescue-token:AbC123', 'rescue-token-day:AbC123']);
  for (const alias of ['/public/pets/AbC123/rescue-reports/', '/PUBLIC/PETS/AbC123/RESCUE-REPORTS'])
    assert.deepEqual(policy('POST', alias, {}), canonical, alias);
  assert.deepEqual(ids(policy('POST', '/public/pets/abc123/rescue-reports', {})).slice(1), ['rescue-token:abc123', 'rescue-token-day:abc123'], 'another token is another pet');
});

test('register, activation and password change keep their own rule under the aliases', () => {
  assert.equal(policy('POST', '/AUTH/OWNER/REGISTER/', {}).group, 'auth-register');
  assert.equal(policy('POST', '/auth/Owner/Activation/inspect', {}).group, 'auth-activation');
  assert.equal(policy('POST', '/auth/ME/password/', {}).group, 'auth-password');
  assert.equal(policy('GET', '/auth/owner/login', {}).shared, true, 'a read under /auth stays on the shared limiter');
  assert.equal(policy('POST', '/pets', {}).group, 'general');
});
