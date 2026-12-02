// Correctness of the clinic-direct route before it is measured, load project only. run.sh --route clinic-direct runs it
// before any load or scenario; by hand, from a container on the pet-load network:
//   node route-probe.mjs http://frontend:8080 http://api:5000
// The same requests through the gateway (Clinic's prefixes straight to Clinic) and through Core (its serviceProxy, the
// demo's path), from inside the pet-load network. Each row prints both statuses; a check fails when the routes answer
// differently where they must not, or when either answers what neither route may. A new owner, its pet and two visits
// in 2097 (outside the load's 2098/2099 grids) are the only data it writes.
import { randomUUID } from 'node:crypto';

const [gateway, core] = process.argv.slice(2);
if (!gateway || !core) {
  console.error('Usage: node route-probe.mjs GATEWAY_URL CORE_URL');
  process.exit(2);
}
const routes = { gateway, core };
const run = Date.now().toString(36);

async function call(base, method, path, { token, body, key, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json };
}

let failed = 0;
function row(name, statuses, ok, note = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(58)} gateway ${statuses.gateway ?? '-'}  core ${statuses.core ?? '-'}${note ? '  ' + note : ''}`);
}
async function both(method, path, options) {
  const out = {};
  for (const [name, base] of Object.entries(routes)) out[name] = await call(base, method, path, typeof options === 'function' ? options(name) : options);
  return out;
}
const statuses = r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.status]));
const same = (r, expected) => r.gateway.status === r.core.status && (expected === undefined || [].concat(expected).includes(r.gateway.status));

// An owner through the gateway (Core's routes are the same on both).
const password = 'Probe-' + randomUUID();
const email = `probe-${run}@example.test`;
const reg = await call(gateway, 'POST', '/api/auth/owner/register', { body: { email, password, confirmPassword: password, fullName: 'Route probe owner' }, key: randomUUID() });
if (reg.status !== 201 && reg.status !== 200) throw new Error('register: HTTP ' + reg.status);
const token = reg.json.token;
const pet = (await call(gateway, 'POST', '/api/pets', { token, body: { name: 'Probe pet', species: 'dog' }, key: randomUUID() })).json.pet;

let r = await both('GET', '/api/appointments', {});
row('no token is refused', statuses(r), same(r, 401));
r = await both('GET', '/api/appointments', { token: 'not-a-token' });
row('an invalid token is refused', statuses(r), same(r, 401));
r = await both('GET', '/api/appointments', { token });
row('the owner lists appointments', statuses(r), same(r, 200));
r = await both('GET', `/api/medical-records?petId=${pet.id}`, { token });
row('the owner lists medical records of the pet', statuses(r), same(r, 200));

// A booking and its replay with the same Idempotency-Key, on its own slot per route (2097-01-0x 09:00).
const keys = { gateway: randomUUID(), core: randomUUID() };
const booking = name => ({ token, key: keys[name], body: { petId: pet.id, type: 'general_checkup', serviceName: 'Khám định kỳ', date: name === 'gateway' ? '2097-01-02' : '2097-01-03', time: '09:00' } });
const first = await both('POST', '/api/appointments', booking);
row('a booking is created', statuses(first), same(first, 201));
const replay = await both('POST', '/api/appointments', booking);
const sameIds = ['gateway', 'core'].every(k => replay[k].json?.appointment?.id && replay[k].json.appointment.id === first[k].json?.appointment?.id);
row('a replay with the same key returns the same booking', statuses(replay), same(replay) && replay.gateway.status < 300 && sameIds);

// Nothing internal through the gateway (the Core route is Core's own port, not a gateway, so it is not asked).
for (const path of ['/internal/directory/authorize', '/metrics', '/health/ready']) {
  const g = await call(gateway, 'GET', path);
  row(`gateway hides ${path}`, { gateway: g.status }, g.status === 404);
}
// A forged client address does not reach Clinic as the client: the gateway overwrites X-Forwarded-For. Not observable
// as a status here (the load limits are raised); the template sets it, and test:docker:ingress covers Clinic's count.

// Notification is still Core's: the owner's inbox through the gateway.
const n = await call(gateway, 'GET', '/api/notifications', { token });
row('the inbox (through Core on both routes)', { gateway: n.status }, n.status === 200);

// After a password change the old token is refused by both routes (Clinic asks Core's directory on the gateway route).
const newPassword = 'Probe-' + randomUUID();
const changed = await call(gateway, 'POST', '/api/auth/me/password', { token, body: { currentPassword: password, newPassword, confirmPassword: newPassword } });
row('the password is changed', { gateway: changed.status }, changed.status === 204);
// With Clinic's local read authorization (ADR-P18) a read may still pass until the change reaches Clinic's replica:
// PROBE_REVOCATION_GRACE_MS (run.sh: 5000 with LOCAL_READ_AUTH=1, else 0) bounds that window, and the lag measured here
// on the real broker and database is printed. Writes and the Core route must refuse at once.
const grace = Number(process.env.PROBE_REVOCATION_GRACE_MS ?? 0);
const changedAt = Date.now();
const oldWrite = await call(gateway, 'POST', '/api/appointments', { token, key: randomUUID(), body: { petId: pet.id, type: 'general_checkup', serviceName: 'Khám định kỳ', date: '2097-01-04', time: '09:00' } });
row('a write with the old token is refused at once (gateway)', { gateway: oldWrite.status }, [401, 403].includes(oldWrite.status));
r = await both('GET', '/api/appointments', { token });
let lag = 0;
while (![401, 403].includes(r.gateway.status) && Date.now() - changedAt < grace) {
  await new Promise(ok => setTimeout(ok, 50));
  r.gateway = await call(gateway, 'GET', '/api/appointments', { token });
  lag = Date.now() - changedAt;
}
row('the old token is refused after the password change', statuses(r), [401, 403].includes(r.gateway.status) && [401, 403].includes(r.core.status),
  grace ? `gateway read refused after ${lag} ms (grace ${grace} ms)` : r.gateway.status === r.core.status ? '' : 'routes differ');
const login = await call(gateway, 'POST', '/api/auth/owner/login', { body: { email, password: newPassword }, key: randomUUID() });
r = await both('GET', '/api/appointments', { token: login.json?.token });
row('a new login lists appointments on both routes', statuses(r), same(r, 200));

console.log(failed ? `ROUTE PROBE FAIL (${failed})` : 'ROUTE PROBE PASS');
process.exit(failed ? 1 : 0);
