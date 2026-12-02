// "Khách bị chi nhánh đầy từ chối có được chi nhánh khác nhận không" (Node 18+, no dependencies), for the load project only:
//   node branch-spillover.mjs http://127.0.0.1:8080 /out
// Criteria fixed beforehand: phase2-plan/multi-branch-effect-prereg-20261202.md, C.
// SPILL_USERS owners book one day at main within SPILL_BURST seconds (slot i mod 19; 19 slots x 2 = 38 places). An owner
// refused with 409 reads cn2's availability for that day, picks a slot with places left (its own time first) and books
// it; on another 409 it reads again and tries again, at most 4 bookings at cn2, and stops when cn2 has no place left.
// Writes spillover-summary.json; run.sh checks the database (places per branch, one active appointment per owner).
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const [base, out] = process.argv.slice(2);
if (!base || !out) { console.error('Usage: node branch-spillover.mjs BASE_URL OUT_DIR'); process.exit(2); }
const env = (name, fallback) => Number(process.env[name] ?? fallback);
const USERS = env('SPILL_USERS', 60), BURST = env('SPILL_BURST', 10), TRIES = 4;
const DAY = process.env.SPILL_DAY ?? '2026-12-24';
const SLOTS = Array.from({ length: 19 }, (_, k) => { const m = 480 + 30 * k; return `${String(m / 60 | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; });
const run = Date.now().toString(36), password = 'Spill-' + randomUUID();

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
  const reg = await call(null, 'POST', '/auth/owner/register', { body: { email: `spill-${run}-${i}@example.test`, password, confirmPassword: password, fullName: `Chủ nuôi ${i}` }, key: randomUUID() });
  if (reg.status !== 201) throw new Error('register ' + reg.status);
  const pet = await call(null, 'POST', '/pets', { token: reg.json.token, body: { name: `Bé ${i}`, species: i % 3 ? 'dog' : 'cat' }, key: randomUUID() });
  if (pet.status !== 201) throw new Error('pet ' + pet.status);
  owners[i] = { i, token: reg.json.token, petId: pet.json.pet.id, time: SLOTS[i % SLOTS.length] };
});
console.log(`owners: ${USERS} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

const book = (o, phase, branchId, time) => call(phase, 'POST', '/appointments', { token: o.token, key: randomUUID(), body: { petId: o.petId, type: 'vaccination', serviceName: 'Tiêm phòng dại miễn phí', date: DAY, time, branchId } });
await Promise.all(owners.map(async o => {
  await sleep(Math.random() * BURST * 1000);
  const started = performance.now();
  const first = await book(o, 'main', 'main', o.time);
  o.main = first.status;
  if (first.status === 201) { o.booked = { branch: first.json?.appointment?.branchId, id: first.json?.appointment?.id }; return; }
  if (first.status !== 409) return;
  o.cn2Tries = 0;
  while (o.cn2Tries < TRIES) {
    const av = await call('cn2-availability', 'GET', `/appointments/availability?type=vaccination&date=${DAY}&branchId=cn2`, { token: o.token });
    if (av.status !== 200) { o.stopped = 'availability ' + av.status; return; }
    const free = (av.json?.slots ?? []).filter(s => s.available);
    if (!free.length) { o.stopped = 'cn2 full'; return; }
    const pick = free.find(s => s.time === o.time) ?? free[Math.floor(Math.random() * free.length)];
    o.cn2Tries++;
    const r = await book(o, 'cn2', 'cn2', pick.time);
    if (r.status === 201) { o.booked = { branch: r.json?.appointment?.branchId, id: r.json?.appointment?.id }; o.rescueMs = performance.now() - started; return; }
    if (r.status !== 409) { o.stopped = 'cn2 ' + r.status; return; }
  }
  o.stopped = 'tries';
}));

const pct = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]) : null; };
const tally = xs => xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
const byPhase = {};
for (const c of calls) { const p = (byPhase[c.phase] ??= { n: 0, status: {}, ms: [] }); p.n++; p.status[c.status] = (p.status[c.status] ?? 0) + 1; p.ms.push(c.ms); }
const refused = owners.filter(o => o.main === 409), rescued = refused.filter(o => o.booked);
const summary = {
  run, users: USERS, day: DAY, burst_seconds: BURST,
  accepted_main: owners.filter(o => o.main === 201).length, refused_main: refused.length,
  rescued_cn2: rescued.length, rescued_pct: refused.length ? Math.round(rescued.length / refused.length * 1000) / 10 : null,
  accepted_by_branch: tally(owners.filter(o => o.booked).map(o => o.booked.branch ?? 'main')),
  rescue_ms: { p50: pct(rescued.map(o => o.rescueMs), .5), p95: pct(rescued.map(o => o.rescueMs), .95), max: pct(rescued.map(o => o.rescueMs), 1) },
  cn2_tries: tally(rescued.map(o => o.cn2Tries)), stopped: tally(refused.filter(o => !o.booked).map(o => o.stopped)),
  phases: Object.fromEntries(Object.entries(byPhase).map(([k, v]) => [k, { requests: v.n, status: v.status, p50_ms: pct(v.ms, .5), p95_ms: pct(v.ms, .95), p99_ms: pct(v.ms, .99) }])),
  server_errors: calls.filter(c => c.status >= 500 || c.status === 0).length,
  other_main_status: tally(owners.filter(o => ![201, 409].includes(o.main)).map(o => o.main)),
};
writeFileSync(out + '/spillover-summary.json', JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
