import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';
import { actorVerifier } from '@nipopeto/runtime';
import { createApp } from '../../services/notification/dist/app.js';
import { branchScopeVerifier } from '../../services/notification/dist/branchScope.js';
import { signBranchScope, signToken } from '../../backend/dist/src/lib/token.js';

// NOTIF-BRANCH-SCOPE (review 02/12): a staff member or doctor limited to some branches reads and changes only the inbox rows
// of those branches; the client's branchId filter only narrows that; a request with no usable proof from Core fails closed.
// The real Notification app and the real Core signers run over an in-memory table that evaluates the Prisma filters the
// service builds (the Postgres run of the same filters is tools/phase2/notification.test.mjs, which needs Docker).

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const foreign = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const config = { publicKey, issuer: 'scope-fixture', audience: 'scope-fixture' };
const saved = { ...process.env };
delete process.env.JWT_KEY_ID; delete process.env.JWT_SECRET;
Object.assign(process.env, {
  JWT_PRIVATE_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  JWT_PUBLIC_KEY: publicKey, JWT_ISSUER: config.issuer, JWT_AUDIENCE: config.audience,
});
test.after(() => { for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]; Object.assign(process.env, saved); });

// The part of Prisma the inbox uses: where clauses with AND/OR, equality, null, in, not null, contains.
function inbox(rows) {
  const stats = { reads: 0, writes: 0 };
  const matches = (row, where = {}) => Object.entries(where).every(([key, cond]) => {
    if (key === 'AND') return cond.every(part => matches(row, part));
    if (key === 'OR') return cond.some(part => matches(row, part));
    const value = row[key] ?? null;
    if (cond === null) return value === null;
    if (typeof cond !== 'object') return value === cond;
    if ('in' in cond) return cond.in.includes(value);
    if ('not' in cond) return value !== cond.not;
    if ('contains' in cond) return String(value).toLowerCase().includes(cond.contains.toLowerCase());
    throw new Error('unsupported filter ' + JSON.stringify(cond));
  });
  const select = where => { stats.reads++; return rows.filter(row => matches(row, where)); };
  const notification = {
    groupBy: async ({ by: [column], where }) => {
      const counts = new Map();
      for (const row of select(where)) counts.set(row[column], (counts.get(row[column]) ?? 0) + 1);
      return [...counts].map(([value, n]) => ({ [column]: value, _count: n }));
    },
    count: async ({ where }) => select(where).length,
    findMany: async ({ where, skip, take }) => select(where).sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1)).slice(skip, skip + take),
    updateMany: async ({ where, data }) => { const hit = select(where); stats.writes += hit.length; hit.forEach(row => Object.assign(row, data)); return { count: hit.length }; },
    deleteMany: async ({ where }) => { const hit = select(where); stats.writes += hit.length; hit.forEach(row => rows.splice(rows.indexOf(row), 1)); return { count: hit.length }; },
    findUniqueOrThrow: async ({ where }) => ({ ...rows.find(row => row.id === where.id) }),
  };
  const db = {
    notification, sessionRevocation: { findUnique: async () => null },
    $transaction: async work => work(db), $queryRaw: async () => [{ asOf: new Date('2026-12-02T00:00:00Z') }],
  };
  return { db, stats };
}

// Admin inbox: main (NULL and 'main'), cn2 (one sent, one read) and cn3. Owner inbox: one row of cn2, one of main.
let tick = 0;
const row = (id, branchId, extra = {}) => ({ id, recipientRole: 'admin', recipientOwnerId: null, type: 'general', title: id, message: 'm', status: 'sent', branchId, relatedBookingId: null, createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, tick++)), ...extra });
const fixture = () => [
  row('main-null', null), row('main-slug', 'main', { type: 'appointment_created' }),
  row('cn2-sent', 'cn2', { type: 'appointment_created' }), row('cn2-read', 'cn2', { status: 'read' }), row('cn3-sent', 'cn3'),
  row('own-cn2', 'cn2', { recipientRole: 'owner', recipientOwnerId: 'owner-1' }), row('own-main', null, { recipientRole: 'owner', recipientOwnerId: 'owner-1' }),
];
const ADMIN_ROWS = ['main-null', 'main-slug', 'cn2-sent', 'cn2-read', 'cn3-sent'];

async function serve(run, { verifier = branchScopeVerifier(config), rows = fixture() } = {}) {
  const { db, stats } = inbox(rows);
  const server = createApp(db, actorVerifier(config), undefined, undefined, verifier ?? undefined).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/notifications`;
  const call = async (path = '', { method = 'GET', token, proof, headers = {} } = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(proof ? { 'X-Branch-Scope': proof } : {}), ...headers } });
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  try { await run({ call, rows, stats }); } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
const who = (role, branchIds) => ({ token: signToken(`${role}-1`, role), proof: ['staff', 'doctor'].includes(role) ? signBranchScope(`${role}-1`, branchIds ?? null) : undefined });
const ids = page => page.body.items.map(item => item.id).sort();
const statusOf = (rows, id) => rows.find(item => item.id === id)?.status;

test('a staff member limited to cn2 lists, counts and reads unread of cn2 only', async () => {
  await serve(async ({ call }) => {
    const staff = who('staff', ['cn2']);
    const page = await call('', staff);
    assert.equal(page.status, 200); assert.deepEqual(ids(page), ['cn2-read', 'cn2-sent']);
    assert.equal(page.body.pagination.total, 2);
    assert.deepEqual(page.body.counts, { sent: 1, read: 1, 'category:appointments': 1, 'category:promo': 1, 'category:all': 2 });
    assert.equal((await call('/unread-count', staff)).body.unread, 1);
    assert.deepEqual(ids(await call('?q=cn2-sent', staff)), ['cn2-sent'], 'the search runs inside the limit');
    assert.deepEqual(ids(await call('?status=sent&category=appointments', staff)), ['cn2-sent']);
    // The doctor is limited the same way.
    assert.deepEqual(ids(await call('', who('doctor', ['cn3']))), ['cn3-sent']);
  });
});

test('the client branchId filter only narrows: another branch, main, or all never widen a limited actor', async () => {
  await serve(async ({ call }) => {
    const staff = who('staff', ['cn2']);
    for (const query of ['?branchId=main', '?branchId=cn3', '?branchId=cn9']) {
      const page = await call(query, staff);
      assert.equal(page.status, 200, query); assert.deepEqual(page.body.items, [], query);
      assert.equal(page.body.pagination.total, 0, query); assert.equal(page.body.counts['category:all'], 0, query);
    }
    assert.deepEqual(ids(await call('?branchId=cn2', staff)), ['cn2-read', 'cn2-sent']);
    assert.deepEqual(ids(await call('?branchId=all', staff)), ['cn2-read', 'cn2-sent'], 'all is the limit, not the chain');
    assert.deepEqual(ids(await call('?branchId=', staff)), ['cn2-read', 'cn2-sent']);
    assert.deepEqual((await call('?id=main-null', staff)).body.items, [], 'a row of main by its id is not there either');
    assert.equal((await call('?branchId=BAD!', staff)).status, 422);
    // The main branch is NULL and 'main', and a limit that includes it sees both.
    const both = who('staff', ['main', 'cn2']);
    assert.deepEqual(ids(await call('', both)), ['cn2-read', 'cn2-sent', 'main-null', 'main-slug']);
    assert.deepEqual(ids(await call('?branchId=main', both)), ['main-null', 'main-slug']);
    assert.deepEqual((await call('?branchId=cn3', both)).body.items, []);
  });
});

test('reading or deleting a row of another branch is a 404 and changes nothing', async () => {
  await serve(async ({ call, rows, stats }) => {
    const staff = who('staff', ['cn2']), before = JSON.stringify(rows);
    for (const id of ['main-null', 'main-slug', 'cn3-sent', 'own-cn2', 'no-such-row']) {
      const read = await call(`/${id}/read`, { ...staff, method: 'PATCH' });
      assert.equal(read.status, 404, 'read ' + id); assert.equal(read.body.error, 'Notification not found.');
      assert.equal((await call(`/${id}`, { ...staff, method: 'DELETE' })).status, 404, 'delete ' + id);
    }
    assert.equal(JSON.stringify(rows), before); assert.equal(stats.writes, 0);
    // A row of their own branch still works.
    assert.equal((await call('/cn2-sent/read', { ...staff, method: 'PATCH' })).body.notification.status, 'read');
    assert.equal((await call('/cn2-read', { ...staff, method: 'DELETE' })).status, 204);
    assert.deepEqual(rows.map(item => item.id).sort(), ['cn2-sent', 'cn3-sent', 'main-null', 'main-slug', 'own-cn2', 'own-main']);
  });
});

test('read-all marks only the rows of the limited actor\'s branches', async () => {
  await serve(async ({ call, rows }) => {
    assert.equal((await call('/read-all', { ...who('staff', ['cn2']), method: 'PATCH' })).status, 200);
    assert.deepEqual(Object.fromEntries(rows.map(item => [item.id, item.status])),
      { 'main-null': 'sent', 'main-slug': 'sent', 'cn2-sent': 'read', 'cn2-read': 'read', 'cn3-sent': 'sent', 'own-cn2': 'sent', 'own-main': 'sent' });
    assert.equal((await call('/unread-count', who('admin'))).body.unread, 3, 'the rest of the admin inbox is still unread');
  });
});

test('unlimited staff, admins and owners are unchanged', async () => {
  await serve(async ({ call, rows }) => {
    const chain = who('staff'), admin = who('admin'), owner = who('owner');
    assert.deepEqual(ids(await call('', chain)), [...ADMIN_ROWS].sort());
    assert.deepEqual(ids(await call('', admin)), [...ADMIN_ROWS].sort());
    assert.deepEqual(ids(await call('', who('doctor'))), [...ADMIN_ROWS].sort());
    assert.equal((await call('/unread-count', chain)).body.unread, 4);
    assert.deepEqual(ids(await call('?branchId=cn3', chain)), ['cn3-sent']);
    assert.deepEqual(ids(await call('?branchId=main', admin)), ['main-null', 'main-slug']);
    assert.deepEqual(ids(await call('', owner)), ['own-cn2', 'own-main']);
    assert.deepEqual(ids(await call('?branchId=cn2', owner)), ['own-cn2']);
    // Nothing a client sends in the header changes an admin or an owner: they are not limited, and the header is not read.
    assert.deepEqual(ids(await call('', { ...admin, proof: signBranchScope('admin-1', ['cn2']) })), [...ADMIN_ROWS].sort());
    assert.deepEqual(ids(await call('', { ...owner, proof: 'forged' })), ['own-cn2', 'own-main']);
    assert.equal((await call('/read-all', { ...chain, method: 'PATCH' })).status, 200);
    assert.deepEqual(rows.filter(item => item.status === 'sent').map(item => item.id).sort(), ['own-cn2', 'own-main']);
    assert.equal((await call('/main-null', { ...admin, method: 'DELETE' })).status, 204);
    assert.equal((await call('/own-cn2/read', { ...owner, method: 'PATCH' })).status, 200);
  });
});

test('a limited actor without a proof Core signed for them fails closed: 403, no row read or written, never the whole chain', async () => {
  const own = (extra, key = keys.privateKey) => jwt.sign({ use: 'notification-branch-scope', branchIds: null, ...extra }, key, { algorithm: 'RS256', issuer: config.issuer, audience: config.audience, subject: 'staff-1', expiresIn: 30 });
  const proofs = {
    'no header': undefined,
    'not a token': 'forged-by-the-client',
    'whole chain, signed by another key': own({}, foreign.privateKey),
    'a sign-in token': signToken('staff-1', 'staff'),
    'proof of another user': signBranchScope('staff-2', null),
    expired: jwt.sign({ use: 'notification-branch-scope', branchIds: null }, keys.privateKey, { algorithm: 'RS256', issuer: config.issuer, audience: config.audience, subject: 'staff-1', expiresIn: -60 }),
    'wrong use': own({ use: 'something-else' }),
    'carries a role': own({ role: 'staff' }),
    'wrong audience': jwt.sign({ use: 'notification-branch-scope', branchIds: null }, keys.privateKey, { algorithm: 'RS256', issuer: config.issuer, audience: 'someone-else', subject: 'staff-1', expiresIn: 30 }),
    'empty list (would read as no limit)': own({ branchIds: [] }),
    'a branch that is not a slug': own({ branchIds: ['cn2', 'CN 2'] }),
    'a string instead of a list': own({ branchIds: 'cn2' }),
    'two headers': undefined,
  };
  await serve(async ({ call, rows, stats }) => {
    const before = JSON.stringify(rows), token = signToken('staff-1', 'staff');
    for (const [label, proof] of Object.entries(proofs)) {
      const extra = label === 'two headers' ? { headers: { 'X-Branch-Scope': `${signBranchScope('staff-1', null)}, ${signBranchScope('staff-1', null)}` } } : {};
      for (const [method, path] of [['GET', ''], ['GET', '/unread-count'], ['PATCH', '/read-all'], ['PATCH', '/main-null/read'], ['DELETE', '/main-null']]) {
        const res = await call(path, { token, proof, method, ...extra });
        assert.equal(res.status, 403, `${label}: ${method} ${path}`); assert.equal(res.body.code, 'BRANCH_SCOPE_REQUIRED');
        assert.equal(JSON.stringify(res.body).includes('main-null'), false);
      }
    }
    assert.equal(stats.reads + stats.writes, 0, 'the database was never asked'); assert.equal(JSON.stringify(rows), before);
    // The same doctor with a good proof is served: it is the proof, not the role, that decides.
    assert.equal((await call('', who('doctor', ['cn3']))).status, 200);
  });
});

test('a Notification without the verifier (not configured, or a request that did not come through Core) refuses staff and doctors, not admins or owners', async () => {
  await serve(async ({ call, stats }) => {
    for (const role of ['staff', 'doctor']) assert.equal((await call('', who(role, ['cn2']))).status, 403, role);
    assert.equal(stats.reads, 0);
    assert.equal((await call('', who('admin'))).status, 200); assert.equal((await call('', who('owner'))).status, 200);
  }, { verifier: null });
});

test('manual send reads no inbox row, so it needs no proof; the inbox routes around it do', async () => {
  await serve(async ({ call }) => {
    const token = signToken('staff-1', 'staff');
    // Reaches the send handler (body validation answers 422); a missing proof would have answered 403.
    const sent = await call('/send', { token, method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'scope-key-0001' } });
    assert.equal(sent.status, 422);
    assert.equal((await call('/unread-count', { token })).status, 403);
    // Only POST /send is exempt: another method on the same path is an inbox route like any other.
    assert.equal((await call('/send', { token, method: 'DELETE' })).status, 403);
  });
});

test('the verifier returns the branches of a good proof and null for the whole chain, and trusts nothing else', () => {
  const verify = branchScopeVerifier(config);
  assert.deepEqual(verify(signBranchScope('u1', ['cn2', 'main']), 'u1'), ['cn2', 'main']);
  assert.equal(verify(signBranchScope('u1', null), 'u1'), null);
  assert.throws(() => verify(signBranchScope('u1', ['cn2']), 'u2'));
  assert.throws(() => verify(signBranchScope('u1', []), 'u1'));
  assert.throws(() => verify(signToken('u1', 'staff'), 'u1'));
  assert.throws(() => verify('x'.repeat(5000), 'u1'));
  assert.throws(() => branchScopeVerifier({ ...config, issuer: '' }));
});
