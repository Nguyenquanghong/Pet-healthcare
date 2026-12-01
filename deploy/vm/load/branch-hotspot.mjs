// "Một chi nhánh bị dồn đặt lịch có làm chậm chi nhánh khác không" (Node 18+, no dependencies), for the load project only:
//   node branch-hotspot.mjs http://127.0.0.1:8080 /out
// Criteria fixed beforehand: phase2-plan/multi-branch-effect-prereg-20261202.md, B.
// Background: HOT_BG owners at main and HOT_BG at cn2, closed loop for HOT_SECONDS, each repeating three operations with a
// 0.5-1.5 s pause: GET own appointments, GET availability of its branch, POST a booking at its branch on its own slot of
// a 2099+ grid (no slot contention). At HOT_AT seconds HOT_USERS other owners book one day at main within HOT_BURST
// seconds (19 slots x 2 places, as the one-branch vaccine rush). Every background request is put in a window by its start:
// before [30 s, HOT_AT), during [first burst request, last burst answer], after (60 s). Each operation of the cn2 group
// is scored like T2/T3 (>= 30 requests before and during; failed <= 1 %, a failure being a 5xx or no answer within 10 s;
// p95 <= max(2 x before, before + 30 ms); rps >= 80 % of before). The main group is scored the same way and only reported.
// Writes hotspot-summary.json and hotspot-report.txt; run.sh adds the database check (the day at main full, 38) and RESULT.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const [base, out] = process.argv.slice(2);
if (!base || !out) { console.error('Usage: node branch-hotspot.mjs BASE_URL OUT_DIR'); process.exit(2); }
const env = (name, fallback) => Number(process.env[name] ?? fallback);
const BG = env('HOT_BG', 40), USERS = env('HOT_USERS', 2000), AT = env('HOT_AT', 90), BURST = env('HOT_BURST', 10),
  SECONDS = env('HOT_SECONDS', 210), TIMEOUT_MS = 10000, BEFORE_FROM = 30, AFTER_S = 60;
const DAY = process.env.HOT_DAY ?? '2026-12-23';
if (AT - BEFORE_FROM < 30 || SECONDS < AT + BURST + AFTER_S + 20) { console.error('HOT_AT/HOT_SECONDS leave no room for the windows'); process.exit(2); }
const SLOTS = Array.from({ length: 19 }, (_, k) => { const m = 480 + 30 * k; return `${String(m / 60 | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; });
const run = Date.now().toString(36), password = 'Hot-' + randomUUID();

async function call(method, path, { token, body, key, timeout = TIMEOUT_MS } = {}) {
  const t0 = performance.now();
  let status = 0, json;
  try {
    const res = await fetch(base + '/api' + path, {
      method,
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
    });
    status = res.status;
    try { json = await res.json(); } catch { json = undefined; }
  } catch { status = 0; }
  return { status, json, start: t0, end: performance.now() };
}
const pool = async (items, size, fn) => { let i = 0; await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); };
const sleep = ms => new Promise(ok => setTimeout(ok, ms));

async function owner(tag, i) {
  for (let attempt = 0; ; attempt++) {
    const reg = await call('POST', '/auth/owner/register', { body: { email: `hot-${run}-${tag}-${i}@example.test`, password, confirmPassword: password, fullName: `Chủ nuôi ${tag} ${i}` }, key: randomUUID(), timeout: 30000 });
    if (reg.status === 201) {
      const pet = await call('POST', '/pets', { token: reg.json.token, body: { name: `Bé ${i}`, species: i % 3 ? 'dog' : 'cat' }, key: randomUUID(), timeout: 30000 });
      if (pet.status !== 201) throw new Error('pet ' + pet.status);
      return { token: reg.json.token, petId: pet.json.pet.id };
    }
    if (attempt >= 3 || ![0, 429, 503].includes(reg.status)) throw new Error('register ' + reg.status);
    await sleep(1000 * (attempt + 1));
  }
}

const t0 = Date.now();
const bg = [];
for (const branch of ['main', 'cn2']) for (let i = 0; i < BG; i++) bg.push({ branch, i });
await pool(bg, 16, async (u, k) => Object.assign(u, await owner('bg-' + u.branch, k)));
const burst = new Array(USERS);
await pool([...Array(USERS).keys()], 16, async i => { burst[i] = { i, time: SLOTS[i % SLOTS.length], ...(await owner('burst', i)) }; });
console.log(`owners: ${bg.length} background + ${USERS} burst in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

// One slot of the 2099+ grid per background booking: a counter per branch (the slot rows of two branches are separate).
const grid = { main: 0, cn2: 0 };
const nextSlot = branch => { const n = grid[branch]++; const d = new Date(Date.UTC(2099, 0, 1) + Math.floor(n / 19) * 86_400_000); return { date: d.toISOString().slice(0, 10), time: SLOTS[n % 19] }; };
const samples = [];   // background: { group, op, status, start (s from origin), ms }
const origin = performance.now();
const stopAt = origin + SECONDS * 1000;
const ops = [
  ['GET appointments', u => call('GET', '/appointments', { token: u.token })],
  ['GET availability', u => call('GET', `/appointments/availability?type=vaccination&date=${DAY}&branchId=${u.branch}`, { token: u.token })],
  ['POST appointment', u => { const s = nextSlot(u.branch); return call('POST', '/appointments', { token: u.token, key: randomUUID(), body: { petId: u.petId, type: 'vaccination', serviceName: 'Khám định kỳ', date: s.date, time: s.time, branchId: u.branch } }); }],
];
const background = Promise.all(bg.map(async (u, k) => {
  await sleep(Math.random() * 1000);
  for (let n = k % ops.length; performance.now() < stopAt; n++) {
    const [name, op] = ops[n % ops.length];
    const r = await op(u);
    samples.push({ group: u.branch, op: name, status: r.status, start: (r.start - origin) / 1000, ms: r.end - r.start });
    await sleep(500 + Math.random() * 1000);
  }
}));

// The burst on one day at main.
await sleep(AT * 1000 - (performance.now() - origin));
const burstCalls = [];
await Promise.all(burst.map(async o => {
  await sleep(Math.random() * BURST * 1000);
  const r = await call('POST', '/appointments', { token: o.token, key: randomUUID(), timeout: 30000, body: { petId: o.petId, type: 'vaccination', serviceName: 'Tiêm phòng dại miễn phí', date: DAY, time: o.time, branchId: 'main' } });
  burstCalls.push({ status: r.status, start: (r.start - origin) / 1000, end: (r.end - origin) / 1000, ms: r.end - r.start, branchId: r.json?.appointment?.branchId });
}));
await background;

const pct = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] * 10) / 10 : null; };
const tally = xs => xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
const answered = burstCalls.filter(c => c.status !== 0);
const during = [Math.min(...burstCalls.map(c => c.start)), Math.max(...burstCalls.map(c => c.end))];
const windows = { before: [BEFORE_FROM, AT], during, after: [during[1], during[1] + AFTER_S] };
const failed = s => s.status === 0 || s.status >= 500;
const stats = (xs, [from, to]) => {
  const ok = xs.filter(s => !failed(s));
  return { requests: xs.length, rps: Math.round(xs.length / (to - from) * 100) / 100, failed_pct: xs.length ? Math.round(xs.filter(failed).length / xs.length * 10000) / 100 : null,
    p50_ms: pct(ok.map(s => s.ms), .5), p95_ms: pct(ok.map(s => s.ms), .95), p99_ms: pct(ok.map(s => s.ms), .99), status: tally(xs.map(s => s.status)) };
};
const lines = [], groups = {};
lines.push(`burst at main ${DAY}: ${burstCalls.length} requests, ${answered.length} answered, ${(during[1] - during[0]).toFixed(1)} s from t=${during[0].toFixed(1)} s, ${JSON.stringify(tally(burstCalls.map(c => c.status)))}, p95 ${pct(answered.map(c => c.ms), .95)} ms, p99 ${pct(answered.map(c => c.ms), .99)} ms`);
lines.push('window  group  operation           req     rps  failed%     p50     p95     p99  status');
for (const group of ['cn2', 'main']) {
  const verdicts = [];
  for (const [op] of ops) {
    const w = Object.fromEntries(Object.entries(windows).map(([name, range]) => [name, stats(samples.filter(s => s.group === group && s.op === op && s.start >= range[0] && s.start < range[1]), range)]));
    for (const [name, st] of Object.entries(w))
      lines.push(`${name.padEnd(7)} ${group.padEnd(6)} ${op.padEnd(18)} ${String(st.requests).padStart(5)} ${String(st.rps).padStart(7)} ${String(st.failed_pct).padStart(8)} ${String(st.p50_ms).padStart(7)} ${String(st.p95_ms).padStart(7)} ${String(st.p99_ms).padStart(7)}  ${JSON.stringify(st.status)}`);
    const b = w.before, d = w.during;
    if (b.requests < 30 || d.requests < 30) { verdicts.push('INVALID'); lines.push(`INVALID ${group} ${op}: too few samples (before ${b.requests}, during ${d.requests}, need 30)`); continue; }
    const limit = Math.max(2 * b.p95_ms, b.p95_ms + 30);
    const ok = d.failed_pct <= 1 && d.p95_ms !== null && d.p95_ms <= limit && d.rps >= 0.8 * b.rps;
    verdicts.push(ok ? 'PASS' : 'FAIL');
    lines.push(`${ok ? 'PASS' : 'FAIL'} isolation ${group} ${op}: failed ${d.failed_pct} %, p95 ${b.p95_ms} -> ${d.p95_ms} ms (limit ${limit}), rps ${b.rps} -> ${d.rps}`);
  }
  groups[group] = verdicts.includes('INVALID') ? 'INVALID' : verdicts.includes('FAIL') ? 'NOT ISOLATED' : 'ISOLATED';
}
// The burst must have happened: most requests answered (the day at main being full is checked in the database by run.sh).
const burstValid = answered.length >= 1500;
if (!burstValid) lines.push(`INVALID burst: ${answered.length} answered requests, need 1500`);
lines.push(`GROUP main ${groups.main} (reported only)`);
lines.push(`GROUP cn2 ${burstValid ? groups.cn2 : 'INVALID'}`);
const summary = { run, day: DAY, background_per_branch: BG, burst_users: USERS, hot_at: AT, windows,
  burst: { requests: burstCalls.length, answered: answered.length, status: tally(burstCalls.map(c => c.status)), accepted_elsewhere: burstCalls.filter(c => c.status === 201 && c.branchId !== 'main').length },
  background_requests: samples.length, background_server_errors: samples.filter(failed).length, groups };
writeFileSync(out + '/hotspot-summary.json', JSON.stringify(summary, null, 1));
writeFileSync(out + '/hotspot-report.txt', lines.join('\n') + '\n');
console.log(lines.join('\n'));
