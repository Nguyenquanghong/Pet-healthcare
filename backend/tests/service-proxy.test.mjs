import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { createCoreApp } from '../dist/src/composition/coreApp.js';
import { signToken } from '../dist/src/lib/token.js';
import jwt from 'jsonwebtoken';

// P08 part A: the Core gateway forwards Clinic and Notification routes. These
// tests pin what the client sees, so the shared proxy keeps the old behaviour.
const credential = 'fixture-service-credential-'.repeat(2);
const listen = async server => { await once(server.listen(0, '127.0.0.1'), 'listening'); return `http://127.0.0.1:${server.address().port}`; };
const close = server => new Promise(resolve => server.close(resolve));

// `account` is the row Core's currentAccount reads for the caller; a test may change it between requests.
async function gateway(env, run, account = { role: 'admin' }) {
  const saved = { ...process.env };
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  delete process.env.REDIS_URL; delete process.env.PHASE2_RUNTIME_REQUIRED;
  Object.assign(process.env, {
    JWT_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    JWT_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
    JWT_ISSUER: 'proxy-fixture', JWT_AUDIENCE: 'proxy-fixture', JWT_KEY_ID: 'fixture', ...env,
  });
  const state = { reply: () => ({ status: 200, body: { ok: true } }), calls: [] };
  const downstream = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    state.calls.push({ method: req.method, url: req.url, headers: req.headers, body: raw });
    const { status, body, headers = {}, text, hang } = state.reply(req);
    if (hang) return;
    res.writeHead(status, { 'Content-Type': text === undefined ? 'application/json' : 'text/html', ...headers });
    res.end(status === 204 ? undefined : text ?? JSON.stringify(body));
  });
  let core;
  try {
    const origin = await listen(downstream);
    const db = { user: { findUnique: async () => ({ id: 'fixture', passwordChangedAt: null, ...account }) } };
    core = createCoreApp(db, { clinicUrl: origin, clinicToken: credential, notificationUrl: origin, notificationToken: credential }).listen(0, '127.0.0.1');
    await once(core, 'listening');
    const base = `http://127.0.0.1:${core.address().port}`;
    const token = signToken('fixture', account.role);
    await run({ base, token, state, account, stopDownstream: () => { downstream.closeAllConnections(); return close(downstream); } });
  } finally {
    if (core) { core.closeAllConnections(); await close(core); }
    if (downstream.listening) { downstream.closeAllConnections(); await close(downstream); }
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
  }
}

// The path goes out as written; a URL string would resolve the dot segments first.
const rawGet = (base, path, token) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(base);
  const req = httpRequest({ hostname, port, path, headers: { Authorization: `Bearer ${token}` } }, res => {
    let body = ''; res.on('data', chunk => body += chunk); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
  });
  req.on('error', reject); req.end();
});

test('Clinic routes: allowed headers go both ways, body and status pass through, private headers never do', async () => {
  await gateway({}, async ({ base, token, state }) => {
    state.reply = () => ({ status: 409, body: { error: 'Fixture conflict', code: 'MEDICAL_RECORD_STALE' }, headers: {
      'X-Service-Instance': 'replica-1', 'X-Service-Degraded': 'clinic', 'Retry-After': '2', 'X-Clinic-Read-Token': 'read-token',
      'X-Clinic-Read-Source': 'authoritative', 'X-Clinic-Projection-Generation': 'g1', 'Cache-Control': 'no-store',
      'X-Service-Token': 'private-fixture', 'Set-Cookie': 'internal=private' } });
    const res = await fetch(base + '/api/medical-records/r1', { method: 'PATCH', headers: {
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'key-1', 'X-Clinic-Min-Version': 'v1',
      'X-Clinic-Read-Consistency': 'strong', 'X-Service-Token': 'untrusted-client-value', Cookie: 'session=private',
      'X-Forwarded-For': '203.0.113.9' }, body: JSON.stringify({ title: 'T', expectedRevision: 3 }) });
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { error: 'Fixture conflict', code: 'MEDICAL_RECORD_STALE' });
    assert.equal(res.headers.get('x-service-instance'), 'clinic:replica-1');
    for (const [name, value] of [['x-service-degraded', 'clinic'], ['retry-after', '2'], ['cache-control', 'no-store']]) assert.equal(res.headers.get(name), value, name);
    for (const name of ['x-clinic-read-token', 'x-clinic-read-source', 'x-clinic-projection-generation']) assert.equal(res.headers.get(name), null, name + ' is no longer a Clinic response header');
    assert.equal(res.headers.get('x-service-token'), null);
    assert.equal(res.headers.get('set-cookie'), null);
    const [call] = state.calls;
    assert.equal(call.method, 'PATCH'); assert.equal(call.url, '/api/medical-records/r1');
    assert.deepEqual(JSON.parse(call.body), { title: 'T', expectedRevision: 3 });
    assert.equal(call.headers['content-type'], 'application/json');
    for (const [name, value] of [['authorization', `Bearer ${token}`], ['idempotency-key', 'key-1']]) assert.equal(call.headers[name], value, name);
    assert.equal(call.headers['x-clinic-min-version'], undefined); assert.equal(call.headers['x-clinic-read-consistency'], undefined);
    assert.equal(call.headers['x-service-token'], undefined); assert.equal(call.headers.cookie, undefined);
    // The client's address as Core resolved it (no trusted proxy here: the socket), never the value the client sent;
    // without it Clinic's per-client limits count every client as Core.
    assert.match(call.headers['x-forwarded-for'], /127\.0\.0\.1$/);
    assert.notEqual(call.headers['x-forwarded-for'], '203.0.113.9');
    state.reply = () => ({ status: 204 });
    const deleted = await fetch(base + '/api/medical-records/r1?expectedRevision=4', { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    assert.equal(deleted.status, 204); assert.equal(await deleted.text(), '');
    assert.equal(state.calls.at(-1).url, '/api/medical-records/r1?expectedRevision=4');
  });
});

test('Clinic and Notification routes refuse paths that leave their prefix', async () => {
  await gateway({}, async ({ base, token, state }) => {
    for (const [path, error] of [['/api/appointments/%2e%2e/internal/directory/export', 'Clinic route not found.'], ['/api/notifications/%2e%2e/internal/x', 'Notification route not found.']]) {
      const res = await rawGet(base, path, token);
      assert.equal(res.status, 404, path); assert.equal(res.body.error, error);
    }
    assert.equal(state.calls.length, 0);
  });
});

test('a dead downstream answers 503 with the retry message of its service', async () => {
  await gateway({}, async ({ base, token, stopDownstream }) => {
    await stopDownstream();
    for (const [path, error] of [['/api/appointments', 'Clinic service unavailable. Retry the same request key.'], ['/api/notifications', 'Notification service unavailable. Retry the same request key.']]) {
      const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(res.status, 503, path); assert.equal((await res.json()).error, error);
    }
  });
});

test('Clinic breaker: repeated 5xx opens it and fails fast; after the open window one probe closes it', async () => {
  await gateway({ CLINIC_GATEWAY_BREAKER_FAILURES: '3', CLINIC_GATEWAY_BREAKER_OPEN_MS: '300' }, async ({ base, token, state }) => {
    const get = () => fetch(base + '/api/appointments', { headers: { Authorization: `Bearer ${token}` } });
    state.reply = () => ({ status: 503, body: { error: 'Clinic unavailable. Retry the same request key.' }, headers: { 'X-Service-Instance': 'replica-1' } });
    for (let i = 0; i < 3; i++) {
      const res = await get();
      assert.equal(res.status, 503); assert.equal((await res.json()).error, 'Clinic unavailable. Retry the same request key.', 'the downstream answer reaches the client');
      assert.equal(res.headers.get('x-service-instance'), 'clinic:replica-1');
    }
    const started = performance.now(), open = await get(), elapsed = performance.now() - started;
    assert.equal(open.status, 503); assert.equal((await open.json()).error, 'Clinic service unavailable. Retry the same request key.');
    assert.equal(open.headers.get('retry-after'), '1'); assert.equal(open.headers.get('x-service-degraded'), 'clinic');
    assert.equal(state.calls.length, 3, 'an open circuit does not call Clinic'); assert.ok(elapsed < 250, `fails fast (${elapsed} ms)`);
    // The Notification circuit is separate.
    state.reply = () => ({ status: 200, body: { unread: 0 } });
    assert.equal((await fetch(base + '/api/notifications/unread-count', { headers: { Authorization: `Bearer ${token}` } })).status, 200);
    await new Promise(resolve => setTimeout(resolve, 350));
    const probe = await get();
    assert.equal(probe.status, 200); assert.equal(state.calls.length, 5);
    assert.equal((await get()).status, 200, 'a good probe closes the circuit');
  });
});

test('business answers and deliberate degradation never open the Clinic circuit', async () => {
  await gateway({ CLINIC_GATEWAY_BREAKER_FAILURES: '2' }, async ({ base, token, state }) => {
    const get = () => fetch(base + '/api/appointments', { headers: { Authorization: `Bearer ${token}` } });
    for (const status of [401, 403, 404, 409, 422, 401, 403, 404, 409, 422]) { state.reply = () => ({ status, body: { error: 'Business' } }); assert.equal((await get()).status, status); }
    state.reply = () => ({ status: 503, body: { error: 'Projection busy' }, headers: { 'X-Service-Degraded': 'projection', 'Retry-After': '1' } });
    for (let i = 0; i < 4; i++) { const res = await get(); assert.equal(res.status, 503); assert.equal((await res.json()).error, 'Projection busy'); assert.equal(res.headers.get('x-service-degraded'), 'projection'); }
    state.reply = () => ({ status: 200, body: { items: [] } });
    assert.equal((await get()).status, 200);
    assert.equal(state.calls.length, 15, 'every request reached Clinic');
  });
});

test('a draining instance: its refusal reaches the client and never opens the circuit', async () => {
  await gateway({ CLINIC_GATEWAY_BREAKER_FAILURES: '2' }, async ({ base, token, state }) => {
    // The runtime marks the refusal of one draining instance (X-Service-Degraded: draining): not an outage.
    state.reply = () => ({ status: 503, body: { error: 'Service is draining.' }, headers: { 'X-Service-Degraded': 'draining', 'Retry-After': '1' } });
    for (let i = 0; i < 4; i++) {
      const res = await fetch(base + '/api/appointments', { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(res.status, 503); assert.equal((await res.json()).error, 'Service is draining.');
      assert.equal(res.headers.get('x-service-degraded'), 'draining'); assert.equal(res.headers.get('retry-after'), '1');
    }
    assert.equal(state.calls.length, 4, 'sent once each, and no request refused by an open circuit');
    // Any other 503 still counts against the breaker.
    state.reply = () => ({ status: 503, body: { error: 'down' } });
    for (let i = 0; i < 2; i++) assert.equal((await fetch(base + '/api/appointments', { headers: { Authorization: `Bearer ${token}` } })).status, 503);
    const open = await fetch(base + '/api/appointments', { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(open.status, 503); assert.equal(open.headers.get('x-service-degraded'), 'clinic'); assert.equal(state.calls.length, 6);
  });
});

test('a downstream body that is not JSON is a 502 with a code, not an outage', async () => {
  await gateway({}, async ({ base, token, state }) => {
    state.reply = () => ({ status: 200, text: '<html>proxy error page</html>' });
    for (const path of ['/api/appointments', '/api/notifications']) {
      const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(res.status, 502, path); assert.equal((await res.json()).code, 'DOWNSTREAM_INVALID_RESPONSE');
    }
  });
});

// With a Clinic URL, createApp gets clinical: false (servesClinical), so the legacy appointment and
// medical-record routers are not mounted behind the proxy at all; only the monolith (no Clinic URL)
// mounts them. Nothing may reach a legacy handler either way: the fake database has no clinical
// tables, so such a handler could not produce the stub's marker.
test('split mode: every Clinic prefix reaches the Clinic proxy and never a legacy Core handler', async () => {
  const requests = [
    ['GET', '/api/appointments'], ['GET', '/api/appointments/'], ['GET', '/api/appointments?status=pending&page=2'],
    ['POST', '/api/appointments'], ['GET', '/api/appointments/calendar?month=2099-01'], ['GET', '/api/appointments/availability?date=2099-01-01'],
    ['GET', '/api/appointments/a1'], ['PATCH', '/api/appointments/a1/status'], ['PATCH', '/api/appointments/a1/reschedule'],
    ['PATCH', '/api/appointments/a1/cancel'], ['POST', '/api/appointments/a1/undo-status'], ['GET', '/api/appointments/a1/status-history'],
    ['GET', '/api/medical-records'], ['POST', '/api/medical-records'], ['GET', '/api/medical-records/images'], ['POST', '/api/medical-records/images'],
    ['GET', '/api/medical-records/images/i1'], ['DELETE', '/api/medical-records/images/i1'], ['GET', '/api/medical-records/r1'],
    ['PATCH', '/api/medical-records/r1'], ['DELETE', '/api/medical-records/r1?expectedRevision=1'],
    ['GET', '/api/dashboard/clinic'], ['GET', '/api/dashboard/clinic/activity'],
  ];
  await gateway({}, async ({ base, token, state }) => {
    state.reply = () => ({ status: 200, body: { marker: 'clinic-stub' } });
    for (const [method, path] of requests) {
      const before = state.calls.length;
      const res = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: ['GET', 'DELETE'].includes(method) ? undefined : '{}' });
      const label = `${method} ${path}`;
      assert.equal(res.status, 200, label); assert.deepEqual(await res.json(), { marker: 'clinic-stub' }, label);
      assert.equal(state.calls.length, before + 1, label + ': exactly one Clinic call');
      assert.equal(state.calls.at(-1).method, method, label); assert.equal(state.calls.at(-1).url, path, label);
    }
    // Express matches the prefix without regard to case; the proxy then refuses, so the legacy router still never answers.
    for (const path of ['/API/appointments', '/api/Appointments/a1', '/api/MEDICAL-RECORDS', '/api/Dashboard/Clinic']) {
      const before = state.calls.length, res = await rawGet(base, path, token);
      assert.equal(res.status, 404, path); assert.equal(res.body.error, 'Clinic route not found.', path);
      assert.equal(state.calls.length, before, path + ': refused before any call');
    }
    // Control: a Core route is not proxied.
    const before = state.calls.length;
    await fetch(base + '/api/health');
    assert.equal(state.calls.length, before, 'Core routes stay in Core');
  });
});

// NOTIF-BRANCH-SCOPE (review 02/12): Notification keeps no accounts, so Core's proxy proves the caller's branch scope in a
// signed header, built from the account row of this very request. Nothing the client sends can stand in for it.
test('Notification proxy: a branch-limited staff member or doctor gets a signed proof of their branches, re-read on every request', async () => {
  const account = { role: 'staff', branchIds: ['cn2'] };
  await gateway({}, async ({ base, token, state }) => {
    const publicKey = process.env.JWT_PUBLIC_KEY;
    const proofOf = async (headers = {}, path = '/api/notifications/unread-count') => {
      await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, ...headers } });
      const proof = state.calls.at(-1).headers['x-branch-scope'];
      return proof === undefined ? undefined : jwt.verify(proof, publicKey, { algorithms: ['RS256'], issuer: 'proxy-fixture', audience: 'proxy-fixture', complete: true });
    };
    const limited = await proofOf({ 'X-Branch-Scope': 'forged-by-the-client' });
    assert.equal(limited.header.kid, 'fixture');
    const { iat, exp, ...claims } = limited.payload;
    assert.deepEqual(claims, { use: 'notification-branch-scope', branchIds: ['cn2'], sub: 'fixture', iss: 'proxy-fixture', aud: 'proxy-fixture' }, 'no role: never usable as a sign-in token');
    assert.equal(exp - iat, 30, 'short-lived');
    // The same token, a changed assignment: the next request carries the new scope, no new sign-in.
    account.branchIds = ['cn2', 'main'];
    assert.deepEqual((await proofOf()).payload.branchIds, ['cn2', 'main']);
    // No assignment is the whole chain, and still proven: Notification cannot tell it from a missing header otherwise.
    delete account.branchIds;
    assert.equal((await proofOf()).payload.branchIds, null);
    account.role = 'doctor'; account.branchIds = ['cn3'];
    const doctorToken = signToken('fixture', 'doctor');
    await fetch(base + '/api/notifications', { headers: { Authorization: `Bearer ${doctorToken}` } });
    assert.deepEqual(jwt.decode(state.calls.at(-1).headers['x-branch-scope']).branchIds, ['cn3']);
  }, account);
});

test('Notification proxy: a Core that cannot sign the proof answers 500 and sends nothing downstream', async () => {
  await gateway({}, async ({ base, token, state }) => {
    const key = process.env.JWT_PRIVATE_KEY;
    const before = state.calls.length;
    delete process.env.JWT_PRIVATE_KEY;
    try {
      const res = await fetch(base + '/api/notifications/unread-count', { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(res.status, 500);
      assert.equal(state.calls.length, before, 'no request reaches Notification without its proof');
    } finally {
      process.env.JWT_PRIVATE_KEY = key;
    }
  }, { role: 'staff', branchIds: ['cn2'] });
});

test('Notification proxy: admins and owners are never limited, so no proof is sent and a forged one is dropped; Clinic never gets one', async () => {
  for (const role of ['admin', 'owner']) {
    await gateway({}, async ({ base, token, state }) => {
      for (const path of ['/api/notifications', '/api/notifications/unread-count', '/api/appointments']) {
        const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, 'X-Branch-Scope': 'forged-by-the-client' } });
        assert.equal(res.status, 200, `${role} ${path}`);
        assert.equal(state.calls.at(-1).headers['x-branch-scope'], undefined, `${role} ${path}: the client's value is not forwarded`);
      }
    }, { role });
  }
  await gateway({}, async ({ base, token, state }) => {
    await fetch(base + '/api/appointments', { headers: { Authorization: `Bearer ${token}`, 'X-Branch-Scope': 'forged-by-the-client' } });
    assert.equal(state.calls.at(-1).headers['x-branch-scope'], undefined, 'a Clinic request carries no proof, signed or forged');
  }, { role: 'staff', branchIds: ['cn2'] });
});
