// "Ngày tiêm phòng dại miễn phí": many owners race for the clinic's 30-minute vaccination slots of one day
// (Node 18+, no dependencies).   node vaccine-rush.mjs http://127.0.0.1:8080 /out
// Real context (checked sources in the private survey): rabies vaccination is compulsory and free in HCMC from
// 20/12/2025, Decree 204/2026 fines owners who skip it, Hà Nội requires registration; a commune drive vaccinated
// 1,279 animals in one day. A clinic that opens online booking for such a day has far fewer places than callers.
//
// The path is Core -> clinic-gateway -> Clinic instances -> Clinic's slot trigger (exam group, 2 places per 30-minute
// slot, 08:00-17:30: 19 slots, 38 places a day). Waves as in tet-rush.mjs: opening burst with double-clicks and
// reloads, then RELEASE winners cancel and REFILL refused owners try again. Writes vaccine-summary.json; run.sh
// --scenario vaccine checks the database invariants with SQL.
//
// Branch scaling: VAX_BRANCHES=N (default 1) spreads the same owners over main, cn2..cnN (run.sh creates them): owner i
// books at branch i mod N, so the same demand meets N x 38 places on N x 19 slot rows. With 1 the body has no branchId.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const [base, out] = process.argv.slice(2);
if (!base || !out) { console.error('Usage: node vaccine-rush.mjs BASE_URL OUT_DIR'); process.exit(2); }
const env = (name, fallback) => Number(process.env[name] ?? fallback);
const USERS = env('VAX_USERS', 1000), BURST = env('VAX_BURST_SECONDS', 10), DOUBLE = env('VAX_DOUBLE', 100),
  RETRY = env('VAX_RETRY', 50), RELEASE = env('VAX_RELEASE', 2), REFILL = env('VAX_REFILL', 100);
const DAY = process.env.VAX_DAY ?? '2026-12-21';
const BRANCH_COUNT = env('VAX_BRANCHES', 1);
if (!Number.isInteger(BRANCH_COUNT) || BRANCH_COUNT < 1 || BRANCH_COUNT > 16) { console.error('VAX_BRANCHES must be 1..16'); process.exit(2); }
const BRANCHES = ['main', ...Array.from({ length: BRANCH_COUNT - 1 }, (_, k) => `cn${k + 2}`)];
const SLOTS = Array.from({ length: 19 }, (_, k) => { const m = 480 + 30 * k; return `${String(m / 60 | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; });
const run = Date.now().toString(36), password = 'Vax-' + randomUUID();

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
  if (phase) calls.push({ phase, status, ms: performance.now() - t0 });
  return { status, json };
}
const pool = async (items, size, fn) => { let i = 0; await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); };
const sleep = ms => new Promise(ok => setTimeout(ok, ms));

const t0 = Date.now(), owners = new Array(USERS);
await pool([...Array(USERS).keys()], 16, async i => {
  const reg = await call(null, 'POST', '/auth/owner/register', { body: { email: `vax-${run}-${i}@example.test`, password, confirmPassword: password, fullName: `Chủ nuôi ${i}` }, key: randomUUID() });
  if (reg.status !== 201) throw new Error('register ' + reg.status);
  const pet = await call(null, 'POST', '/pets', { token: reg.json.token, body: { name: `Bé ${i}`, species: i % 3 ? 'dog' : 'cat' }, key: randomUUID() });
  if (pet.status !== 201) throw new Error('pet ' + pet.status);
  owners[i] = { i, token: reg.json.token, petId: pet.json.pet.id, time: SLOTS[i % SLOTS.length], branch: BRANCHES[i % BRANCH_COUNT] };
});
console.log(`owners: ${USERS} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

const book = (o, phase, key) => call(phase, 'POST', '/appointments', { token: o.token, key, body: { petId: o.petId, type: 'vaccination', serviceName: 'Tiêm phòng dại miễn phí', date: DAY, time: o.time, ...(BRANCH_COUNT > 1 ? { branchId: o.branch } : {}) } });
const doubleOut = [], retryOut = [];
const w1 = Date.now();
await Promise.all(owners.map(async o => {
  await sleep(Math.random() * BURST * 1000);
  const key = randomUUID();
  if (o.i < DOUBLE) {
    const [a, b] = await Promise.all([book(o, 'wave1', key), book(o, 'wave1-double', key)]);
    o.first = a.status === 201 ? a : b.status === 201 ? b : a;
    const ida = a.json?.appointment?.id, idb = b.json?.appointment?.id;
    // Two successes (a replay answers 201 too) must be the same appointment (a replay), with an id: never two places for one click.
    doubleOut.push({ statuses: [a.status, b.status].sort().join('+'), consistent: [200, 201].includes(a.status) && [200, 201].includes(b.status) ? !!ida && ida === idb : true });
  } else {
    o.first = await book(o, 'wave1', key);
    if (o.i < DOUBLE + RETRY) { const again = await book(o, 'wave1-retry', randomUUID()); retryOut.push(`${o.first.status}->${again.status}`); }
  }
}));
const wave1Seconds = (Date.now() - w1) / 1000;
const accepted = {}, acceptedByBranch = Object.fromEntries(BRANCHES.map(b => [b, 0]));
for (const o of owners) if (o.first.status === 201) { accepted[o.time] = (accepted[o.time] ?? 0) + 1; acceptedByBranch[o.branch]++; }
const wrongBranch = owners.filter(o => o.first.status === 201 && (o.first.json?.appointment?.branchId ?? 'main') !== o.branch).length;

const slot0 = SLOTS[0];
const winners = owners.filter(o => o.first.status === 201 && o.time === slot0).slice(0, RELEASE);
for (const o of winners) {
  const a = o.first.json.appointment;
  const r = await call('cancel', 'PATCH', `/appointments/${a.id}/cancel`, { token: o.token, body: { expectedRevision: a.statusRevision ?? 0, ownerNote: 'Bận việc, nhường chỗ' } });
  if (r.status !== 200) throw new Error('cancel ' + r.status + ' ' + JSON.stringify(r.json));
}
const refused = owners.filter(o => o.first.status === 409 && o.time === slot0).slice(0, REFILL);
let refilled = 0;
await Promise.all(refused.map(async o => { const r = await book(o, 'wave2', randomUUID()); if (r.status === 201) refilled++; }));

const pct = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]) : null; };
const byPhase = {};
for (const c of calls) { const p = (byPhase[c.phase] ??= { n: 0, status: {}, ms: [] }); p.n++; p.status[c.status] = (p.status[c.status] ?? 0) + 1; p.ms.push(c.ms); }
const tally = xs => xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
const summary = {
  run, users: USERS, day: DAY, slots: SLOTS.length, branches: BRANCHES, burst_seconds: BURST, wave1_seconds: Math.round(wave1Seconds * 10) / 10,
  wave1_rps: Math.round(calls.filter(c => c.phase.startsWith('wave1')).length / wave1Seconds),
  phases: Object.fromEntries(Object.entries(byPhase).map(([k, v]) => [k, { requests: v.n, status: v.status, p50_ms: pct(v.ms, .5), p95_ms: pct(v.ms, .95), p99_ms: pct(v.ms, .99), max_ms: pct(v.ms, 1) }])),
  accepted_wave1_total: Object.values(accepted).reduce((a, b) => a + b, 0), accepted_wave1: accepted,
  accepted_wave1_by_branch: acceptedByBranch, accepted_wrong_branch: wrongBranch,
  double_click: { owners: doubleOut.length, outcomes: tally(doubleOut.map(d => d.statuses)), consistent: doubleOut.every(d => d.consistent) },
  reload_retry: { owners: retryOut.length, outcomes: tally(retryOut) },
  release: { cancelled: winners.length, refill_attempts: refused.length, refilled },
  server_errors: calls.filter(c => c.status >= 500 || c.status === 0).length,
};
writeFileSync(out + '/vaccine-summary.json', JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
