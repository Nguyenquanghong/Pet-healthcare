import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';
import amqp from 'amqplib';
import { PrismaClient } from '../../services/notification/src/generated/client/index.js';
import { createApp } from '../../services/notification/src/app.ts';
import { branchScopeVerifier } from '../../services/notification/src/branchScope.ts';
import { NotificationInbox } from '../../services/notification/src/inbox.ts';
import { declareTopology, topology, publishConfirmed, consumeEvents } from '@nipopeto/messaging';
import { actorVerifier } from '@nipopeto/runtime';
import { topologyQueues } from './test-project.mjs';

assert.equal(process.env.PHASE2_TEST_CONFIRM, 'pet-phase2-p1-test', 'Use guarded phase2:test:notification');
const url = 'postgresql://p2_notification:p2_notification_fixture_only@127.0.0.1:55432/p2_notification_test?schema=p1_proof';
const db = new PrismaClient({ datasourceUrl: url });
const run = randomUUID(), a = randomUUID(), b = randomUUID(), doctorId = randomUUID();
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const config = { publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(), issuer: 'p2-fixture-core', audience: 'pet-healthcare' };
const verify = actorVerifier(config), inbox = new NotificationInbox(db);
const sign = (sub, role, options = {}) => jwt.sign({ role }, keys.privateKey, { algorithm: 'RS256', subject: sub, issuer: config.issuer, audience: config.audience, expiresIn: '5m', ...options });
const tokens = { a: sign(a, 'owner'), b: sign(b, 'owner'), admin: sign(randomUUID(), 'admin'), doctor: sign(doctorId, 'doctor') };
// What Core's proxy adds for a staff member or doctor (backend signBranchScope); null branchIds is the whole chain.
const proof = (sub, branchIds, { key = keys.privateKey, ...options } = {}) => jwt.sign({ use: 'notification-branch-scope', branchIds }, key, { algorithm: 'RS256', subject: sub, issuer: config.issuer, audience: config.audience, expiresIn: 30, ...options });
const wholeChain = proof(doctorId, null);
let server, base, connection, channel, consumer, upgradedFixture;
const routes = topology(`p2.notification-api.${run}`);
const fixture = (overrides = {}) => ({
  eventId: randomUUID(), eventType: 'notification.requested.v1', schemaVersion: 1, producer: 'core',
  aggregateType: 'notification', aggregateId: run, aggregateVersion: 1,
  occurredAt: '2026-10-11T01:00:00.000Z', correlationId: run,
  payload: { notificationId: randomUUID(), recipientOwnerId: a, title: run, message: 'Synthetic fixture', ...overrides },
});
async function request(path = '', { method = 'GET', token = tokens.a, proof: scope } = {}) {
  const response = await fetch(`${base}/api/notifications${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(scope ? { 'X-Branch-Scope': scope } : {}) }, signal: AbortSignal.timeout(3000) });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}
async function until(check) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) { const value = await check(); if (value) return value; await new Promise(r => setTimeout(r, 20)); }
  throw new Error('Fixture delivery timed out');
}
test.before(async () => {
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.equal(identity.db, 'p2_notification_test'); assert.equal(identity.role, 'p2_notification');
  const [marker] = await db.$queryRaw`SELECT marker FROM public.p2_test_marker`;
  assert.equal(marker.marker, 'pet-phase2-p1-test:notification:v1');
  const tables = await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'p1_proof' AND tablename = 'ProofNotification'`;
  if (tables.length) {
    upgradedFixture = randomUUID();
    await db.$executeRaw`INSERT INTO "ProofNotification" ("id","recipientOwnerId","title","message","read") VALUES (${upgradedFixture},${b},${run},'Migration fixture',true)`;
  }
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema', 'services/notification/prisma/schema.prisma'], { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  if (upgradedFixture) {
    const row = await db.notification.findUniqueOrThrow({ where: { id: upgradedFixture } });
    assert.equal(row.status, 'read'); assert.equal(row.recipientOwnerId, b); assert.equal(row.title, run);
  }
  server = createApp(db, verify, undefined, undefined, branchScopeVerifier(config)).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`;
  const deadline = Date.now() + 10000;
  while (!connection) {
    try { connection = await amqp.connect('amqp://p2_test:p2_broker_fixture_only@127.0.0.1:5679'); }
    catch { if (Date.now() > deadline) throw new Error('Fixture broker unavailable'); await new Promise(r => setTimeout(r, 100)); }
  }
  connection.on('error', () => {}); channel = await connection.createConfirmChannel(); channel.on('error', () => {});
  await declareTopology('amqp://p2_test:p2_broker_fixture_only@127.0.0.1:5679', routes);
  consumer = await consumeEvents('amqp://p2_test:p2_broker_fixture_only@127.0.0.1:5679', routes.notification, 'notification', raw => inbox.apply(raw));
});
test.after(async () => {
  const retained = [];
  try {
    await consumer?.close();
    if (channel) {
      for (const name of topologyQueues(routes, [routes.notification, routes.identity, routes.clinic])) {
        const state = await channel.checkQueue(name);
        if (state.messageCount) retained.push(name); else await channel.deleteQueue(name);
      }
      if (!retained.length) await channel.deleteExchange(routes.exchange);
    }
  } finally {
    await channel?.close().catch(() => {}); await connection?.close().catch(() => {});
    if (server) await new Promise(r => server.close(r)); await db.$disconnect();
  }
  assert.deepEqual(retained, [], 'Retain failed nonempty fixture queues');
});
test('real broker/inbox preserves all fields; rollback is atomic; replay after HTTP delete cannot resurrect', async () => {
  const event = fixture({ type: 'medical_record_updated', status: 'read', actionUrl: '/owner/medical-records', relatedPetId: 'fixture-pet', relatedAppointmentId: 'fixture-appointment', relatedBookingId: null, sentByStaffId: 'fixture-doctor', branchId: 'cn2', createdAt: '2026-01-02T03:04:05.000Z', sentAt: '2026-01-02T03:04:06.000Z' });
  await assert.rejects(inbox.apply(JSON.stringify(event), () => { throw new Error('TEST_ROLLBACK'); }));
  assert.equal(await db.notification.count({ where: { id: event.payload.notificationId } }), 0);
  assert.equal(await db.inboxEvent.count({ where: { eventId: event.eventId } }), 0);
  await publishConfirmed(channel, routes.exchange, event.eventType, Buffer.from(JSON.stringify(event)), { messageId: event.eventId, contentType: 'application/json' });
  const row = await until(() => db.notification.findUnique({ where: { id: event.payload.notificationId } }));
  for (const [key, value] of Object.entries(event.payload)) {
    if (key === 'notificationId') assert.equal(row.id, value);
    else if (key.endsWith('At')) assert.equal(row[key].toISOString(), value);
    else assert.equal(row[key], value);
  }
  const read = await request(`?id=${row.id}`); assert.equal(read.body.items[0].id, row.id);
  assert.equal((await request(`/${row.id}`, { method: 'DELETE' })).status, 204);
  await publishConfirmed(channel, routes.exchange, event.eventType, Buffer.from(JSON.stringify(event)), { messageId: event.eventId, contentType: 'application/json' });
  await until(async () => (await channel.checkQueue(routes.notification)).messageCount === 0);
  // A synchronous duplicate checks the durable inbox even if broker ACK is still in flight.
  assert.equal(await inbox.apply(JSON.stringify(event)), false);
  assert.equal(await db.notification.count({ where: { id: row.id } }), 0);
});
test('list/query/counts/pagination match legacy contract and never accept caller owner scope', async () => {
  const ids = [];
  for (let i = 0; i < 23; i++) {
    const event = fixture({ type: i < 5 ? 'appointment_created' : 'general', status: i < 3 ? 'read' : 'sent' });
    await inbox.apply(JSON.stringify(event)); ids.push(event.payload.notificationId);
  }
  await inbox.apply(JSON.stringify(fixture({ recipientOwnerId: b, title: `${run}-other-owner` })));
  await inbox.apply(JSON.stringify(fixture({ recipientOwnerId: null, recipientRole: 'admin', title: `${run}-admin` })));
  const page = await request(`?page=2&pageSize=10&ownerId=${b}`);
  assert.equal(page.status, 200); assert.equal(page.body.items.length, 10);
  assert.deepEqual(page.body.pagination, { page: 2, pageSize: 10, total: 23, totalPages: 3 });
  const expected = [...ids].sort().reverse().slice(10, 20); assert.deepEqual(page.body.items.map(x => x.id), expected);
  assert.ok(page.body.items.every(x => x.recipientOwnerId === a));
  assert.deepEqual(page.body.counts, { read: 3, sent: 20, 'category:appointments': 5, 'category:promo': 18, 'category:all': 23 });
  assert.ok(Object.values(page.body.related).every(x => Array.isArray(x) && !x.length));
  const filtered = await request(`?category=appointments&status=sent&q=${run.toUpperCase()}`);
  assert.equal(filtered.body.pagination.total, 2); assert.equal(filtered.body.counts.read, 3);
  assert.equal(filtered.body.counts['category:promo'], 18);
  for (const query of ['page=0', 'pageSize=101', 'page=1&page=2', 'status=pending', 'category=unknown', 'q=' + 'x'.repeat(101)]) assert.equal((await request(`?${query}`)).status, 422);
});
test('inbox tabs place a status update by the booking it names and cover billing and rescue', async () => {
  const c = randomUUID(), token = sign(c, 'owner');
  const sent = [['booking_status_updated', { relatedAppointmentId: randomUUID() }, 'appointments'], ['booking_status_updated', { relatedBookingId: randomUUID() }, 'hotel'],
    ['hotel_daily_update', {}, 'hotel'], ['invoice_paid', {}, 'billing'], ['transfer_rejected', {}, 'billing'], ['pet_rescue_report', {}, 'rescue'], ['general', {}, 'promo']];
  for (const [type, related] of sent) await inbox.apply(JSON.stringify(fixture({ recipientOwnerId: c, type, ...related })));
  const all = await request('', { token });
  assert.deepEqual(all.body.counts, { sent: 7, 'category:appointments': 1, 'category:hotel': 2, 'category:billing': 2, 'category:rescue': 1, 'category:promo': 1, 'category:all': 7 });
  for (const tab of ['appointments', 'hotel', 'medical', 'billing', 'rescue', 'promo']) {
    const page = await request(`?category=${tab}`, { token });
    assert.equal(page.status, 200, tab);
    assert.deepEqual(page.body.items.map(x => x.type).sort(), sent.filter(s => s[2] === tab).map(s => s[0]).sort(), tab);
    assert.equal(page.body.counts['category:all'], 7, 'tab counts ignore the selected tab');
  }
  const hotel = await request('?category=hotel&q=Synthetic', { token });
  assert.equal(hotel.body.pagination.total, 2, 'a search inside a tab keeps both filters');
});
test('M2.3: the inbox stores the branch an event names (null otherwise) and rejects a malformed one', async () => {
  // A fresh recipient keeps owner a's counts (asserted by the later visibility test) untouched.
  const d = randomUUID(), bad = fixture({ recipientOwnerId: d, branchId: 'BAD!' });
  await assert.rejects(inbox.apply(JSON.stringify(bad)));
  assert.equal(await db.notification.count({ where: { id: bad.payload.notificationId } }), 0);
  const withBranch = fixture({ recipientOwnerId: d, branchId: 'cn2' }), without = fixture({ recipientOwnerId: d });
  assert.equal(await inbox.apply(JSON.stringify(withBranch)), true); assert.equal(await inbox.apply(JSON.stringify(without)), true);
  assert.equal((await db.notification.findUniqueOrThrow({ where: { id: withBranch.payload.notificationId } })).branchId, 'cn2');
  assert.equal((await db.notification.findUniqueOrThrow({ where: { id: without.payload.notificationId } })).branchId, null);
});
test('M2.3: the inbox list filters rows and counts by branch; main also matches rows without a branch; the badge stays chain-wide', async () => {
  const mark = randomUUID(), rows = {};
  // Staff inbox rows: two on cn2, one on cn3, one without a branch, one explicitly on main.
  for (const [name, branchId, type] of [['cn2a', 'cn2', 'appointment_created'], ['cn2b', 'cn2', 'general'], ['cn3', 'cn3', 'general'], ['none', undefined, 'general'], ['main', 'main', 'appointment_created']]) {
    const event = fixture({ recipientOwnerId: null, recipientRole: 'admin', title: `${mark}-${name}`, type, ...(branchId ? { branchId } : {}) });
    await inbox.apply(JSON.stringify(event)); rows[name] = event.payload.notificationId;
  }
  const list = async (query, token = tokens.admin) => { const page = await request(`?q=${mark}${query}`, { token }); assert.equal(page.status, 200, query); return page.body; };
  const ids = body => body.items.map(x => x.id).sort();
  const everything = await list('');
  assert.deepEqual(ids(everything), Object.values(rows).sort());
  assert.deepEqual(everything.counts, { sent: 5, 'category:appointments': 2, 'category:promo': 3, 'category:all': 5 });
  assert.deepEqual(new Map(everything.items.map(x => [x.id, x.branchId])), new Map([[rows.cn2a, 'cn2'], [rows.cn2b, 'cn2'], [rows.cn3, 'cn3'], [rows.none, null], [rows.main, 'main']]));
  for (const unfiltered of ['&branchId=all', '&branchId=', '&branchId=%20']) assert.deepEqual(ids(await list(unfiltered)), ids(everything), unfiltered);
  const cn2 = await list('&branchId=cn2');
  assert.deepEqual(ids(cn2), [rows.cn2a, rows.cn2b].sort()); assert.equal(cn2.pagination.total, 2);
  assert.deepEqual(cn2.counts, { sent: 2, 'category:appointments': 1, 'category:promo': 1, 'category:all': 2 });
  const main = await list('&branchId=main');
  assert.deepEqual(ids(main), [rows.none, rows.main].sort());
  assert.deepEqual(main.counts, { sent: 2, 'category:appointments': 1, 'category:promo': 1, 'category:all': 2 });
  const cn2Tab = await list('&branchId=cn2&category=appointments&status=sent');
  assert.deepEqual(ids(cn2Tab), [rows.cn2a]); assert.equal(cn2Tab.counts['category:all'], 2, 'tab counts follow the branch but ignore the selected tab');
  assert.deepEqual((await list('&branchId=cn3&page=2&pageSize=1')).pagination, { page: 2, pageSize: 1, total: 1, totalPages: 1 });
  const none = await list('&branchId=cn9'); assert.equal(none.items.length, 0); assert.equal(none.pagination.total, 0); assert.equal(none.counts['category:all'], 0);
  // A branch never widens the actor's scope: owners do not see the staff inbox; their own rows filter the same way.
  assert.equal((await list('&branchId=cn2', tokens.a)).pagination.total, 0);
  const c = randomUUID(), owner = sign(c, 'owner'), own = {};
  for (const [name, extra] of [['cn2', { branchId: 'cn2' }], ['none', {}]]) { const event = fixture({ recipientOwnerId: c, title: `${mark}-owner-${name}`, ...extra }); await inbox.apply(JSON.stringify(event)); own[name] = event.payload.notificationId; }
  assert.deepEqual(ids(await list('&branchId=cn2', owner)), [own.cn2]); assert.deepEqual(ids(await list('&branchId=main', owner)), [own.none]);
  const before = (await request('/unread-count')).body.unread, ownerBefore = (await request('/unread-count', { token: owner })).body.unread;
  assert.equal(ownerBefore, 2); assert.equal((await request('/unread-count?branchId=cn2')).body.unread, before); assert.equal((await request('/unread-count?branchId=cn2', { token: owner })).body.unread, ownerBefore);
  for (const query of ['branchId=BAD!', 'branchId=Cn2', 'branchId=c', `branchId=${'x'.repeat(41)}`, 'branchId=cn2&branchId=cn3']) {
    const rejected = await request(`?${query}`, { token: tokens.admin });
    assert.equal(rejected.status, 422, query); assert.equal(rejected.body.error, 'Invalid branchId.', query);
  }
});
test('read, read-all, delete and unread-count enforce owner/staff visibility', async () => {
  const other = (await request(`?q=${run}&status=sent`, { token: tokens.b })).body.items[0];
  assert.equal((await request(`/${other.id}/read`, { method: 'PATCH' })).status, 404);
  assert.equal((await request(`/${other.id}`, { method: 'DELETE' })).status, 404);
  const own = (await request('?status=sent')).body.items[0];
  const marked = await request(`/${own.id}/read`, { method: 'PATCH' });
  assert.equal(marked.body.notification.status, 'read');
  assert.equal((await request(`/${own.id}/read`, { method: 'PATCH' })).status, 200);
  assert.equal((await request('/unread-count')).body.unread, 19);
  assert.equal((await request('/read-all', { method: 'PATCH' })).status, 200);
  assert.equal((await request('/unread-count')).body.unread, 0);
  assert.equal((await db.notification.findUniqueOrThrow({ where: { id: other.id } })).status, 'sent');
  for (const token of [tokens.admin, tokens.doctor]) {
    const as = { token, proof: token === tokens.doctor ? wholeChain : undefined };
    const staff = await request(`?q=${run}`, as);
    assert.equal(staff.body.items.length, 1); assert.equal(staff.body.items[0].recipientRole, 'admin');
    assert.equal((await request(`/${own.id}/read`, { method: 'PATCH', ...as })).status, 404);
    assert.equal((await request(`/${own.id}`, { method: 'DELETE', ...as })).status, 404);
  }
  const adminId = (await request(`?q=${run}`, { token: tokens.admin })).body.items[0].id;
  assert.equal((await request(`/${adminId}/read`, { method: 'PATCH' })).status, 404);
  assert.equal((await request(`/${adminId}/read`, { method: 'PATCH', token: tokens.doctor, proof: wholeChain })).body.notification.status, 'read');
  assert.equal((await request('/read-all', { method: 'PATCH', token: tokens.admin })).status, 200);
  assert.equal((await db.notification.findUniqueOrThrow({ where: { id: other.id } })).status, 'sent');
  assert.equal((await request(`/${adminId}`, { method: 'DELETE', token: tokens.admin })).status, 204);
  assert.equal((await request(`/${adminId}`, { method: 'DELETE', token: tokens.admin })).status, 404);
  const count = await request('/unread-count'); assert.ok(Number.isFinite(Date.parse(count.body.asOf)));
});
test('NOTIF-BRANCH-SCOPE: a doctor limited to cn2 sees and changes only cn2 admin rows; without the proof Core signs a doctor gets 403 and nothing changes', async () => {
  const mark = randomUUID(), rows = {};
  for (const [name, branchId] of [['cn2a', 'cn2'], ['cn2b', 'cn2'], ['cn3', 'cn3'], ['none', undefined], ['main', 'main']]) {
    const event = fixture({ recipientOwnerId: null, recipientRole: 'admin', title: `${mark}-${name}`, type: 'general', ...(branchId ? { branchId } : {}) });
    await inbox.apply(JSON.stringify(event)); rows[name] = event.payload.notificationId;
  }
  const status = async name => (await db.notification.findUnique({ where: { id: rows[name] } }))?.status;
  const ids = body => body.items.map(x => x.id).sort();
  const limited = { token: tokens.doctor, proof: proof(doctorId, ['cn2']) };
  const page = await request(`?q=${mark}`, limited);
  assert.equal(page.status, 200); assert.deepEqual(ids(page.body), [rows.cn2a, rows.cn2b].sort());
  assert.deepEqual(page.body.counts, { sent: 2, 'category:promo': 2, 'category:all': 2 });
  // The branchId filter only narrows: main, another branch, or a row of another branch by its id is empty, never wider.
  for (const query of ['&branchId=main', '&branchId=cn3', '&branchId=all&id=' + rows.cn3]) {
    const narrowed = await request(`?q=${mark}${query}`, limited);
    assert.equal(narrowed.status, 200, query); assert.deepEqual(narrowed.body.items, [], query);
  }
  assert.deepEqual(ids((await request(`?q=${mark}&branchId=cn2`, limited)).body), [rows.cn2a, rows.cn2b].sort());
  assert.equal((await request('/unread-count', limited)).body.unread, await db.notification.count({ where: { recipientRole: 'admin', status: 'sent', branchId: 'cn2' } }));
  // A row of another branch is not found: 404 and untouched.
  for (const name of ['main', 'none', 'cn3']) {
    assert.equal((await request(`/${rows[name]}/read`, { ...limited, method: 'PATCH' })).status, 404, name);
    assert.equal((await request(`/${rows[name]}`, { ...limited, method: 'DELETE' })).status, 404, name);
    assert.equal(await status(name), 'sent', name);
  }
  // Without a proof Core signed for this doctor (no header, a forged one, another user's, another key's) nothing is read or written.
  const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const unproven = [{ token: tokens.doctor }, { token: tokens.doctor, proof: 'forged-by-the-client' }, { token: tokens.doctor, proof: proof(randomUUID(), null) },
    { token: tokens.doctor, proof: proof(doctorId, null, { key: otherKey }) }];
  for (const attempt of unproven) {
    for (const [method, path] of [['GET', `?q=${mark}`], ['GET', '/unread-count'], ['PATCH', '/read-all'], ['PATCH', `/${rows.main}/read`], ['DELETE', `/${rows.main}`]]) {
      const res = await request(path, { ...attempt, method });
      assert.equal(res.status, 403, `${method} ${path}`); assert.equal(res.body.code, 'BRANCH_SCOPE_REQUIRED'); assert.equal(res.body.items, undefined);
    }
    for (const name of ['cn3', 'none', 'main']) assert.equal(await status(name), 'sent', name + ' untouched');
  }
  // Read-all by the limited doctor marks cn2 only.
  assert.equal((await request('/read-all', { ...limited, method: 'PATCH' })).status, 200);
  assert.deepEqual([await status('cn2a'), await status('cn2b'), await status('cn3'), await status('none'), await status('main')], ['read', 'read', 'sent', 'sent', 'sent']);
  // The whole chain, proven by Core, sees every branch.
  assert.deepEqual(ids((await request(`?q=${mark}`, { token: tokens.doctor, proof: wholeChain })).body), Object.values(rows).sort());
});
test('public-key verification rejects missing, expired, wrong issuer/audience/role/key and symmetric tokens', async () => {
  assert.equal((await request('', { token: null })).status, 401);
  const otherKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const invalid = [sign(a, 'owner', { expiresIn: -1 }), sign(a, 'owner', { issuer: 'other' }), sign(a, 'owner', { audience: 'other' }), sign(a, 'unknown'),
    jwt.sign({ role: 'owner' }, otherKeys.privateKey, { algorithm: 'RS256', subject: a, issuer: config.issuer, audience: config.audience, expiresIn: '5m' }),
    jwt.sign({ role: 'owner' }, 'fixture-hmac-secret', { algorithm: 'HS256', subject: a, issuer: config.issuer, audience: config.audience, expiresIn: '5m' }),
    jwt.sign({ role: 'owner' }, keys.privateKey, { algorithm: 'RS256', subject: a, issuer: config.issuer, audience: config.audience })];
  for (const token of invalid) assert.equal((await request('', { token })).status, 401);
});
test('DB failure returns unavailable instead of a false zero unread count; a bug is a 500; unconfigured API fails closed', async () => {
  const failing = error => ({ sessionRevocation: { findUnique: async () => null }, $transaction: async () => { throw error; } });
  const unreachable = Object.assign(new Error('Fixture credential must not leak'), { name: 'PrismaClientInitializationError' });
  const offline = createApp(failing(unreachable), verify).listen(0, '127.0.0.1'); await new Promise(r => offline.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${offline.address().port}/api/notifications/unread-count`, { headers: { Authorization: `Bearer ${tokens.a}` } });
    assert.equal(res.status, 503); assert.equal(res.headers.get('retry-after'), '1'); const body = await res.json(); assert.equal(body.unread, undefined); assert.equal(body.error, 'Notification service unavailable.');
  } finally { await new Promise(r => offline.close(r)); }
  const buggy = createApp(failing(new Error('Fixture credential must not leak')), verify).listen(0, '127.0.0.1'); await new Promise(r => buggy.once('listening', r));
  const stderr = process.stderr.write; const logged = []; process.stderr.write = chunk => (logged.push(String(chunk)), true);
  try {
    const res = await fetch(`http://127.0.0.1:${buggy.address().port}/api/notifications/unread-count`, { headers: { Authorization: `Bearer ${tokens.a}` } });
    process.stderr.write = stderr;
    assert.equal(res.status, 500); assert.deepEqual(await res.json(), { error: 'An unexpected server error occurred.', code: 'INTERNAL_ERROR' });
    assert.equal(logged.length, 1); assert.equal(JSON.parse(logged[0]).code, 'UNEXPECTED_APPLICATION_ERROR'); assert.doesNotMatch(logged[0], /credential/i);
  } finally { process.stderr.write = stderr; await new Promise(r => buggy.close(r)); }
  const closed = createApp(db).listen(0, '127.0.0.1'); await new Promise(r => closed.once('listening', r));
  try { assert.equal((await fetch(`http://127.0.0.1:${closed.address().port}/api/notifications`)).status, 503); }
  finally { await new Promise(r => closed.close(r)); }
});
