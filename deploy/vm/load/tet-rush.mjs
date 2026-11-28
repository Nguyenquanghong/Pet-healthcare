// "Mở đặt hotel dịp Tết": many owners race for the few rooms of the Tết nights (Node 18+, no dependencies).
//   node tet-rush.mjs http://127.0.0.1:8080 /out
// Real context: pet hotels in HCMC were 90-95% busier before Tết 2026 and turned customers away; in Hà Nội 70% of rooms
// were deposited by mid-December (lunar). See the private survey for sources.
//
// 1. USERS owners register, each with one pet.
// 2. Wave 1 (opening): every owner asks for one night of the Tết window, standard/deluxe/vip at 70/20/10, the requests
//    spread over BURST_SECONDS. DOUBLE owners double-click (the same request twice, same Idempotency-Key, at once);
//    RETRY owners send again with a new key after their answer (a reload), which must never give a pet two stays.
// 3. Wave 2 (release): RELEASE winners of the first night's standard rooms cancel; REFILL owners who were refused that
//    night try again at once. Exactly RELEASE of them must get a room.
// Writes tet-summary.json (status counts, latency, accepted per room type and night, double-click and retry outcomes).
// The database invariants are checked afterwards with SQL by run.sh --scenario tet.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const [base, out] = process.argv.slice(2);
if (!base || !out) { console.error('Usage: node tet-rush.mjs BASE_URL OUT_DIR'); process.exit(2); }
const env = (name, fallback) => Number(process.env[name] ?? fallback);
const USERS = env('TET_USERS', 1000), BURST = env('TET_BURST_SECONDS', 10), DOUBLE = env('TET_DOUBLE', 100),
  RETRY = env('TET_RETRY', 50), RELEASE = env('TET_RELEASE', 3), REFILL = env('TET_REFILL', 100);
const NIGHTS = (process.env.TET_NIGHTS ?? '2027-02-04,2027-02-05,2027-02-06').split(',');
const nextDay = d => new Date(Date.parse(d + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10);
const roomOf = i => (i % 10 < 7 ? 'standard' : i % 10 < 9 ? 'deluxe' : 'vip');
const run = Date.now().toString(36), password = 'Tet-' + randomUUID();

const calls = [];
async function call(phase, method, path, { token, body, key } = {}) {
  const t0 = performance.now();
  let status = 0, json;
  try {
    const res = await fetch(base + '/api' + path, {
      method,
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
    });
    status = res.status;
    try { json = await res.json(); } catch { json = undefined; }
  } catch { status = 0; }
  const ms = performance.now() - t0;
  if (phase) calls.push({ phase, status, ms });
  return { status, json };
}
const pool = async (items, size, fn) => { let i = 0; await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); };
const sleep = ms => new Promise(ok => setTimeout(ok, ms));

// 1. owners
const t0 = Date.now(), owners = new Array(USERS);
await pool([...Array(USERS).keys()], 16, async i => {
  const reg = await call(null, 'POST', '/auth/owner/register', { body: { email: `tet-${run}-${i}@example.test`, password, confirmPassword: password, fullName: `Khách Tết ${i}` }, key: randomUUID() });
  if (reg.status !== 201) throw new Error('register ' + reg.status);
  const pet = await call(null, 'POST', '/pets', { token: reg.json.token, body: { name: `Bé ${i}`, species: i % 2 ? 'cat' : 'dog' }, key: randomUUID() });
  if (pet.status !== 201) throw new Error('pet ' + pet.status);
  owners[i] = { i, token: reg.json.token, petId: pet.json.pet.id, night: NIGHTS[i % NIGHTS.length], room: roomOf(i) };
});
console.log(`owners: ${USERS} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

// 2. wave 1
const book = (o, phase, key) => call(phase, 'POST', '/hotel-bookings', { token: o.token, key, body: { petId: o.petId, checkIn: o.night, checkOut: nextDay(o.night), roomType: o.room, serviceKeys: [] } });
const doubleOut = [], retryOut = [];
const w1 = Date.now();
await Promise.all(owners.map(async o => {
  await sleep(Math.random() * BURST * 1000);
  const key = randomUUID();
  if (o.i < DOUBLE) {
    const [a, b] = await Promise.all([book(o, 'wave1', key), book(o, 'wave1-double', key)]);
    // Whichever of the two got the room counts as the owner's answer.
    o.first = a.status === 201 ? a : b.status === 201 ? b : a;
    const ida = a.json?.booking?.id, idb = b.json?.booking?.id;
    // Two successes (201, or 200 for a replay) must be the same booking (a replay), with an id: never two rooms for one click.
    doubleOut.push({ statuses: [a.status, b.status].sort().join('+'), consistent: [200, 201].includes(a.status) && [200, 201].includes(b.status) ? !!ida && ida === idb : true });
  } else {
    o.first = await book(o, 'wave1', key);
    if (o.i < DOUBLE + RETRY) { const again = await book(o, 'wave1-retry', randomUUID()); retryOut.push(`${o.first.status}->${again.status}`); }
  }
}));
const wave1Seconds = (Date.now() - w1) / 1000;
const accepted = {};
for (const o of owners) if (o.first.status === 201) { const k = `${o.room} ${o.night}`; accepted[k] = (accepted[k] ?? 0) + 1; }

// 3. wave 2: some winners cancel, refused owners try again
const night0 = NIGHTS[0];
const winners = owners.filter(o => o.first.status === 201 && o.room === 'standard' && o.night === night0).slice(0, RELEASE);
for (const o of winners) {
  const b = o.first.json.booking;
  const r = await call('cancel', 'PATCH', `/hotel-bookings/${b.id}/cancel`, { token: o.token, body: { expectedRevision: b.statusRevision ?? 0, ownerNote: 'Đổi kế hoạch, không gửi nữa' } });
  if (r.status !== 200) throw new Error('cancel ' + r.status + ' ' + JSON.stringify(r.json));
}
const refused = owners.filter(o => o.first.status === 409 && o.room === 'standard' && o.night === night0).slice(0, REFILL);
let refilled = 0;
await Promise.all(refused.map(async o => { const r = await book(o, 'wave2', randomUUID()); if (r.status === 201) refilled++; }));

// summary
const pct = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]) : null; };
const byPhase = {};
for (const c of calls) { const p = (byPhase[c.phase] ??= { n: 0, status: {}, ms: [] }); p.n++; p.status[c.status] = (p.status[c.status] ?? 0) + 1; p.ms.push(c.ms); }
const phases = Object.fromEntries(Object.entries(byPhase).map(([k, v]) => [k, { requests: v.n, status: v.status, p50_ms: pct(v.ms, .5), p95_ms: pct(v.ms, .95), p99_ms: pct(v.ms, .99), max_ms: pct(v.ms, 1) }]));
const tally = xs => xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
const summary = {
  run, users: USERS, nights: NIGHTS, burst_seconds: BURST, wave1_seconds: Math.round(wave1Seconds * 10) / 10,
  wave1_rps: Math.round(calls.filter(c => c.phase.startsWith('wave1')).length / wave1Seconds),
  phases, accepted_wave1_total: Object.values(accepted).reduce((a, b) => a + b, 0), accepted_wave1: accepted,
  double_click: { owners: doubleOut.length, outcomes: tally(doubleOut.map(d => d.statuses)), consistent: doubleOut.every(d => d.consistent) },
  reload_retry: { owners: retryOut.length, outcomes: tally(retryOut) },
  release: { cancelled: winners.length, refill_attempts: refused.length, refilled },
  server_errors: calls.filter(c => c.status >= 500 || c.status === 0).length,
};
writeFileSync(out + '/tet-summary.json', JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
