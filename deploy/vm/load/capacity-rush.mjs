// "Đổi sức chứa trực tuyến": live capacity changes racing bookings, cancels and reschedules (Node 18+, no dependencies).
//   node capacity-rush.mjs http://127.0.0.1:8080 /out
//   CAP_PASSWORD=... node capacity-rush.mjs --admin-sql      # prints the SQL that creates the two load admins
// Two admins on purpose (each account has its own 120 writes/min): cap_admin_hotel changes the hotel capacity, cap_admin_clinic
// the exam capacity. Owners book, cancel and reschedule with their own tokens (their own quota, paced below it).
//
// 0. Setup: the second branch (CAP_BRANCH2, default cn2), the same starting capacities on main and the second branch (hotel
//    standard 20 / deluxe 15, exam 6), CAP_USERS owners with two pets each (a hotel pet and a clinic pet). Then the traps:
//    - Hotel, per (branch, room type): a 1-night "anchor" at D+4 booked FIRST and a 1-night stay at D+0 booked second (so the
//      D+4 night row sits before the D+0 row in the heap of hotel_room_nights), then CAP_PREBOOKED_MULTI stays of nights
//      [D+0, D+5) that the cancel wave takes. The nights D+5.. are left blank: wave 1 creates their rows during the race.
//      The anchors are never cancelled, so booked >= 1 and "capacity 0" must always be answered 409.
//    - Clinic, per branch: an anchor at 08:00 on CLINIC_DAY (never cancelled or rescheduled) and CAP_PREBOOKED_CLINIC
//      appointments on the slots 08:30..11:30; the last 11 slots (12:00..17:00) stay blank for wave 2.
// 1. Hotel wave (CAP_DURATION_SECONDS): bookers (1-2 nights, mostly on the blank nights), cancellers (the multi-night
//    prebooks first) and the hotel admin changing the capacity of (main|branch2) x (standard|deluxe) over and over, with
//    increases, valid decreases and 0 (below booked on purpose).
// 2. Clinic wave: bookers (12:00..17:00 and 08:30..11:30), reschedule (to 08:30..17:00) / cancel workers (50/50) and the clinic admin changing the exam
//    capacity of main and the second branch (8, 0, 5, 10, 4, 7, ...).
// 3. Convergence: the capacities are read back and left as the race ended; run.sh --scenario capacity-race compares the
//    databases with them (no row above its capacity, no phantom stale capacity, trigger counters == active rows, API ledger == DB).
// Writes capacity-summary.json; the first stdout line is a one-line summary. Exit code: non-zero only when the setup fails;
// 5xx, timeouts and transport errors are counted (server_errors + samples), never thrown. Unexpected 409s on cancel/reschedule
// are counted as conflicts, not errors (the status machine may legitimately refuse).
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const env = (name, fallback) => { const n = Number(process.env[name] ?? fallback); return Number.isFinite(n) ? n : fallback; };
const str = (name, fallback) => process.env[name] || fallback;
const ADMIN_HOTEL_USER = str('CAP_HOTEL_ADMIN_USERNAME', 'cap_admin_hotel'), ADMIN_CLINIC_USER = str('CAP_CLINIC_ADMIN_USERNAME', 'cap_admin_clinic');

if (process.argv[2] === '--admin-sql') {
  const pw = process.env.CAP_PASSWORD;
  if (!pw) { console.error('CAP_PASSWORD is required'); process.exit(2); }
  // Same pbkdf2 as backend/src/lib/password.ts (210000 rounds, sha256, 32 bytes, base64); ids are plain uuids.
  const row = (username, role, fullName) => {
    const salt = randomBytes(16);
    const hash = pbkdf2Sync(pw, salt, 210_000, 32, 'sha256');
    return `INSERT INTO users (id, username, password_hash, password_salt, full_name, role, updated_at) VALUES ('${randomUUID()}', '${username}', '${hash.toString('base64')}', '${salt.toString('base64')}', '${fullName}', '${role}', now()) ON CONFLICT (username) DO NOTHING;`;
  };
  console.log(row(ADMIN_HOTEL_USER, 'admin', 'Capacity Load Admin Hotel'));
  console.log(row(ADMIN_CLINIC_USER, 'admin', 'Capacity Load Admin Clinic'));
  process.exit(0);
}

const [base, out] = process.argv.slice(2);
if (!base || !out) { console.error('Usage: node capacity-rush.mjs BASE_URL OUT_DIR'); process.exit(2); }

const notes = [];
const B2 = str('CAP_BRANCH2', 'cn2');
if (!/^[a-z0-9-]{2,40}$/.test(B2) || B2 === 'main') { console.error('CAP_BRANCH2 must be a branch slug other than main'); process.exit(2); }
const BRANCHES = ['main', B2];
const ROOMS_RACE = ['standard', 'deluxe'];                       // the room types the race uses (vip is never touched)
const START_CAP_HOTEL = { standard: 20, deluxe: 15 }, START_CAP_EXAM = 6;
const COMBOS = BRANCHES.flatMap(branch => ROOMS_RACE.map(room => ({ branch, room })));   // main/standard, main/deluxe, B2/standard, B2/deluxe
const PRE = 5;                                                   // nights D+0..D+4 hold the prebooks; D+5.. are blank at the start
const HEAP_OWNERS = 2 * COMBOS.length, CLINIC_ANCHORS = BRANCHES.length, SPARE_OWNERS = 4;

const rawUsers = Math.floor(env('CAP_USERS', 80));
const USERS = Math.max(HEAP_OWNERS + SPARE_OWNERS, rawUsers);
if (USERS !== rawUsers) notes.push(`CAP_USERS raised from ${rawUsers} to ${USERS} (the anchors and the heap-order stays need that many owners)`);
const DURATION = Math.max(1, env('CAP_DURATION_SECONDS', 20)), CONC = Math.max(2, Math.floor(env('CAP_CONCURRENCY', 24)));
const MUT_INTERVAL = Math.max(50, env('CAP_MUTATION_INTERVAL_MS', 600));
const MULTI_WANT = Math.max(0, Math.floor(env('CAP_PREBOOKED_MULTI', 12))), CLINIC_WANT = Math.max(0, Math.floor(env('CAP_PREBOOKED_CLINIC', 16)));
const P_MULTI = Math.min(MULTI_WANT, USERS - HEAP_OWNERS - SPARE_OWNERS), P_CLINIC = Math.min(CLINIC_WANT, USERS - CLINIC_ANCHORS - SPARE_OWNERS);
if (P_MULTI !== MULTI_WANT) notes.push(`CAP_PREBOOKED_MULTI clamped from ${MULTI_WANT} to ${P_MULTI} (owners available)`);
if (P_CLINIC !== CLINIC_WANT) notes.push(`CAP_PREBOOKED_CLINIC clamped from ${CLINIC_WANT} to ${P_CLINIC} (owners available)`);
const HOTEL_START = Math.floor(env('CAP_HOTEL_START_DAYS', 90)), NIGHT_COUNT = Math.max(PRE + 1, Math.floor(env('CAP_HOTEL_NIGHTS', 10)));
const CLINIC_OFFSET = Math.floor(env('CAP_CLINIC_DAY_OFFSET', 45)), SETUP_POOL = Math.max(1, Math.floor(env('CAP_SETUP_CONCURRENCY', 12)));
// Rate limits (per account, 120 writes/min): every actor stays well under it with a sliding-window guard of its own.
const ADMIN_PHASE_BUDGET = env('CAP_ADMIN_WRITE_BUDGET', 75), ADMIN_MINUTE_BUDGET = env('CAP_ADMIN_MINUTE_BUDGET', 100), OWNER_MINUTE_BUDGET = env('CAP_OWNER_WRITE_BUDGET', 100);
const THINK_MS = Math.max(0, env('CAP_THINK_MS', 20));

const run = Date.now().toString(36), password = 'Cap-' + randomUUID();
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);   // Vietnam's date, as the services use
const ahead = n => addDays(today, n);
const SLOTS = Array.from({ length: 19 }, (_, k) => { const m = 480 + 30 * k; return `${String(m / 60 | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; });
const ANCHOR_SLOT = 0, BUSY_FIRST = 1, BLANK_FIRST = 8;           // 08:00 anchor; 08:30..11:30 (1..7) hold the prebooks; 12:00..17:00 (8..18) are blank at the start
const HOTEL_D = ahead(HOTEL_START);
const NIGHTS = Array.from({ length: NIGHT_COUNT }, (_, k) => addDays(HOTEL_D, k));
const CLINIC_DAY = ahead(CLINIC_OFFSET);

// ---- plumbing -------------------------------------------------------------------------------------------------
const calls = [], setupCalls = [];
let rate429 = 0;
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const think = () => (THINK_MS ? sleep(Math.random() * THINK_MS * 2) : Promise.resolve());
// An actor is { token, writes: [timestamps of its writes] }; the timestamps drive the per-minute guards below.
async function call(phase, method, path, { actor, token, body, key, label, retry = 0 } = {}) {
  const bearer = token ?? actor?.token;
  let status = 0, json, ms = 0;
  for (let attempt = 0; ; attempt++) {
    if (actor?.writes && method !== 'GET') actor.writes.push(Date.now());
    const t0 = performance.now();
    status = 0; json = undefined;
    try {
      const res = await fetch(base + '/api' + path, {
        method,
        headers: { ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
      });
      status = res.status;
      try { json = await res.json(); } catch { json = undefined; }
    } catch { status = 0; }
    ms = performance.now() - t0;
    if (status === 429) rate429++;
    // Setup only: the stack's own back-pressure (429/503, a dropped connection) is waited out, and reported as retries.
    if (attempt < retry && (status === 0 || status === 429 || status === 503)) { setupCalls.push({ phase, status }); await sleep(400 * (attempt + 1)); continue; }
    break;
  }
  (phase === 'setup' ? setupCalls : calls).push({ phase, label: label ?? `${method} ${path.split('?')[0]}`, status, ms });
  return { status, json };
}
const pool = async (items, size, fn) => { let i = 0; await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); };
const pct = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]) : null; };
const tally = xs => xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
const latency = rows => ({ requests: rows.length, status: tally(rows.map(r => r.status)), p50_ms: pct(rows.map(r => r.ms), .5), p95_ms: pct(rows.map(r => r.ms), .95), p99_ms: pct(rows.map(r => r.ms), .99), max_ms: pct(rows.map(r => r.ms), 1) });
const groupBy = (rows, keyOf) => rows.reduce((m, r) => ((m[keyOf(r)] ??= []).push(r), m), {});
const isErr = s => s === 0 || s >= 500;
const recentWrites = (actor, now) => { const w = actor.writes; while (w.length && w[0] < now - 60_000) w.shift(); return w.length; };

const phaseErrors = {};
const setupFail = message => { throw Object.assign(new Error(message), { setup: true }); };
const must = (r, what, ok = [200, 201]) => { if (!ok.includes(r.status)) setupFail(`${what}: HTTP ${r.status} ${JSON.stringify(r.json ?? '').slice(0, 200)}`); return r.json; };
const guard = async (name, fn) => { try { return await fn(); } catch (error) { phaseErrors[name] = String(error?.message ?? error); } };

// ---- statistics (the shape run.sh reads) ---------------------------------------------------------------------------
const bookingStats = () => ({ requests: 0, accepted_201: 0, full_409: 0, server_error: 0, other: {} });
const stepStats = () => ({ requests: 0, ok_200: 0, conflict_409: 0, server_error: 0, other: {} });
const mutationStats = () => ({ requests: 0, accepted_200: 0, rejected_409: 0, rejected_zero_409: 0, accepted_zero_violation: 0, rate_limited_429: 0, server_error: 0, other: {} });
const stat = {
  hotel: { bookings: bookingStats(), cancels: stepStats(), mutations: mutationStats(), active_ledger_by_branch: Object.fromEntries(BRANCHES.map(b => [b, 0])), mutation_log: [] },
  clinic: { bookings: bookingStats(), cancels: stepStats(), reschedules: stepStats(), mutations: mutationStats(), active_ledger_by_branch: Object.fromEntries(BRANCHES.map(b => [b, 0])), mutation_log: [] },
};
const bump = (st, status, okStatus, okKey, conflictKey) => {
  st.requests++;
  if (status === okStatus) st[okKey]++;
  else if (status === 409) st[conflictKey]++;
  else if (isErr(status)) st.server_error++;
  else st.other[status] = (st.other[status] ?? 0) + 1;
};
const bumpMutation = (st, status, value) => {
  st.requests++;
  if (status === 200) { if (value === 0) st.accepted_zero_violation++; else st.accepted_200++; }
  else if (status === 409) { if (value === 0) st.rejected_zero_409++; else st.rejected_409++; }
  else if (status === 429) st.rate_limited_429++;
  else if (isErr(status)) st.server_error++;
  else st.other[status] = (st.other[status] ?? 0) + 1;
};
const counters = { branch_mismatch: 0, missing_id: 0, owner_budget_waits: 0 };

// ---- state shared by the workers (JS is single threaded: taking from these arrays needs no lock) -----------------
const owners = [];                       // { i, token, hotelPet, clinicPet, writes }
const hotelFree = [], clinicFree = [];   // owners whose hotel / clinic pet has no active booking (FIFO: load spreads evenly)
const hotelQueue = [], clinicQueue = []; // active bookings a worker may cancel (or reschedule): { id, owner, branch, revision, delay, notBefore, ... }
const anchors = { hotel: {}, clinic: {} };
const setup = { branch_created: false, capacity_changes: [], owners: 0, pets: 0, prebooked_hotel_heap_pairs: 0, prebooked_hotel_multi: 0, prebooked_clinic: 0, anchors: { hotel: 0, clinic: 0 }, prebook_refused: 0 };
const cap = { hotel: {}, exam: {} };     // effective capacities read back per branch
let hotelAdmin, clinicAdmin;
const tSetup = Date.now();

// An owner eligible for work: its sliding-minute write count under the budget (a pool rotates until it finds one).
function takeFree(poolArr) {
  const now = Date.now();
  for (let k = 0; k < poolArr.length; k++) {
    const o = poolArr.shift();
    if (recentWrites(o, now) < OWNER_MINUTE_BUDGET) return o;
    poolArr.push(o);
  }
  if (poolArr.length) counters.owner_budget_waits++;
  return null;
}
function takeReady(queue) {
  const now = Date.now();
  for (let k = 0; k < queue.length; k++) {
    const e = queue[k];
    if (e.notBefore <= now && recentWrites(e.owner, now) < OWNER_MINUTE_BUDGET) { queue.splice(k, 1); return e; }
  }
  return null;
}

// ---- bookings (every 201 lands in the ledger of its branch) ---------------------------------------------------------
async function bookHotel(phase, owner, branch, room, startNight, nights) {
  const checkIn = addDays(HOTEL_D, startNight);
  const r = await call(phase, 'POST', '/hotel-bookings', { actor: owner, key: randomUUID(), label: 'POST /hotel-bookings', body: { petId: owner.hotelPet, checkIn, checkOut: addDays(checkIn, nights), roomType: room, serviceKeys: [], branchId: branch } });
  let entry = null;
  if (r.status === 201) {
    stat.hotel.active_ledger_by_branch[branch]++;
    const b = r.json?.booking;
    if (b?.branchId !== branch) counters.branch_mismatch++;
    if (b?.id) entry = { kind: 'hotel', id: b.id, owner, branch, room, revision: b.statusRevision ?? 0, delay: 0, notBefore: 0, conflicts: 0 };
    else counters.missing_id++;
  }
  return { r, entry };
}
async function bookAppt(phase, owner, branch, slot) {
  const r = await call(phase, 'POST', '/appointments', { actor: owner, key: randomUUID(), label: 'POST /appointments', body: { petId: owner.clinicPet, type: 'vaccination', serviceName: 'Tiêm phòng (capacity race)', date: CLINIC_DAY, time: SLOTS[slot], branchId: branch } });
  let entry = null;
  if (r.status === 201) {
    stat.clinic.active_ledger_by_branch[branch]++;
    const a = r.json?.appointment;
    if (a?.branchId !== branch) counters.branch_mismatch++;
    if (a?.id) entry = { kind: 'clinic', id: a.id, owner, branch, slot, revision: a.statusRevision ?? 0, delay: 0, notBefore: 0, conflicts: 0 };
    else counters.missing_id++;
  }
  return { r, entry };
}

// ---- 0. setup -----------------------------------------------------------------------------------------------------
async function readCapacities(branch) {
  const h = must(await call('setup', 'GET', `/hotel-capacity?branchId=${branch}`, { actor: hotelAdmin, retry: 3 }), 'hotel capacity ' + branch);
  cap.hotel[branch] = Object.fromEntries((h.items ?? []).map(i => [i.roomType, i.capacity]));
  const e = must(await call('setup', 'GET', `/appointments/capacity?branchId=${branch}`, { actor: clinicAdmin, retry: 3 }), 'exam capacity ' + branch);
  cap.exam[branch] = (e.items ?? []).find(i => i.resourceGroup === 'exam')?.capacity;
  if (cap.exam[branch] === undefined) setupFail('no exam resource group in the capacities of ' + branch);
}
try {
  const loginAs = async user => {
    const login = must(await call('setup', 'POST', '/auth/admin/login', { body: { username: user, password: process.env.CAP_PASSWORD ?? '' }, retry: 3 }), `admin login (${user}; set CAP_PASSWORD, create the accounts with --admin-sql)`);
    return { token: login.token, writes: [] };
  };
  hotelAdmin = await loginAs(ADMIN_HOTEL_USER);
  clinicAdmin = await loginAs(ADMIN_CLINIC_USER);

  const readBranches = async () => must(await call('setup', 'GET', '/branches?includeInactive=true', { actor: hotelAdmin, retry: 3 }), 'read branches').items ?? [];
  let branches = await readBranches();
  if (!branches.some(b => b.id === 'main')) setupFail('branch main is missing; apply the Core migrations');
  if (!branches.some(b => b.id === B2)) {
    // A 409/422 here means someone else created it (or its code) between the read and now: the read below decides.
    const created = await call('setup', 'POST', '/branches', { actor: hotelAdmin, body: { id: B2, code: B2.toUpperCase(), name: `Nippon Pet Care — ${B2}`, address: 'Chi nhánh tải thử', openingHours: '08:00 - 20:00' }, retry: 3 });
    setup.branch_created = created.status === 201;
    branches = await readBranches();
    if (!branches.some(b => b.id === B2)) setupFail(`branch ${B2} could not be created: HTTP ${created.status} ${JSON.stringify(created.json ?? '').slice(0, 200)}`);
  }
  for (const id of BRANCHES) if (branches.find(b => b.id === id)?.isActive === false) setupFail(`branch ${id} is inactive`);

  // The same starting capacities on both branches; a value already there is not written again.
  for (const branch of BRANCHES) {
    await readCapacities(branch);
    for (const room of ROOMS_RACE) if (cap.hotel[branch][room] !== START_CAP_HOTEL[room]) {
      const r = await call('setup', 'PUT', `/hotel-capacity/${room}`, { actor: hotelAdmin, body: { capacity: START_CAP_HOTEL[room], branchId: branch }, retry: 3 });
      setup.capacity_changes.push({ branch, what: 'hotel:' + room, from: cap.hotel[branch][room], to: START_CAP_HOTEL[room], status: r.status });
      if (r.status !== 200 && r.status !== 409) must(r, `set hotel capacity ${branch}/${room}`);
    }
    if (cap.exam[branch] !== START_CAP_EXAM) {
      const r = await call('setup', 'PATCH', '/appointments/capacity/exam', { actor: clinicAdmin, body: { capacity: START_CAP_EXAM, branchId: branch }, retry: 3 });
      setup.capacity_changes.push({ branch, what: 'exam', from: cap.exam[branch], to: START_CAP_EXAM, status: r.status });
      if (r.status !== 200 && r.status !== 409) must(r, `set exam capacity ${branch}`);
    }
    await readCapacities(branch);
    for (const room of ROOMS_RACE) if (cap.hotel[branch][room] !== START_CAP_HOTEL[room]) notes.push(`hotel ${branch}/${room} starts at ${cap.hotel[branch][room]} instead of ${START_CAP_HOTEL[room]}`);
    if (cap.exam[branch] !== START_CAP_EXAM) notes.push(`exam ${branch} starts at ${cap.exam[branch]} instead of ${START_CAP_EXAM}`);
  }

  // Owners: one hotel pet and one clinic pet each.
  await pool([...Array(USERS).keys()], SETUP_POOL, async i => {
    const reg = await call('setup', 'POST', '/auth/owner/register', { body: { email: `cap-${run}-${i}@example.test`, password, confirmPassword: password, fullName: `Khách sức chứa ${i}` }, key: randomUUID(), retry: 6 });
    if (reg.status !== 201) setupFail('register ' + reg.status);
    setup.owners++;
    const owner = { i, token: reg.json.token, hotelPet: null, clinicPet: null, writes: [] };
    for (const [field, name, species] of [['hotelPet', `Bé khách sạn ${i}`, 'dog'], ['clinicPet', `Bé phòng khám ${i}`, 'cat']]) {
      const pet = await call('setup', 'POST', '/pets', { actor: owner, body: { name, species }, key: randomUUID(), retry: 6 });
      if (pet.status !== 201) setupFail('pet ' + pet.status);
      setup.pets++;
      owner[field] = pet.json.pet.id;
    }
    owners[i] = owner;
  });

  // Hotel traps. Stage 1: per (branch, room) the D+4 anchor FIRST, then a D+0 stay (heap order D+4 before D+0). Stage 2: the
  // multi-night stays over [D+0, D+5). The nights D+5.. stay blank. Every 201 is in the ledger (check_in is inside NIGHTS).
  await pool(COMBOS.map((c, k) => ({ ...c, k })), SETUP_POOL, async ({ branch, room, k }) => {
    const anchor = await bookHotel('prebook', owners[2 * k], branch, room, PRE - 1, 1);
    if (!anchor.entry) setupFail(`hotel anchor ${branch}/${room} refused: HTTP ${anchor.r.status} ${JSON.stringify(anchor.r.json ?? '').slice(0, 160)}`);
    anchors.hotel[`${branch}/${room}`] = anchor.entry.id;
    setup.anchors.hotel++;
    const trap = await bookHotel('prebook', owners[2 * k + 1], branch, room, 0, 1);
    if (trap.entry) { trap.entry.delay = Math.random() * 0.7 * DURATION * 1000; hotelQueue.push(trap.entry); setup.prebooked_hotel_heap_pairs++; }
    else { setup.prebook_refused++; hotelFree.push(owners[2 * k + 1]); }
  });
  await pool([...Array(P_MULTI).keys()], SETUP_POOL, async k => {
    const owner = owners[HEAP_OWNERS + k], { branch, room } = COMBOS[k % COMBOS.length];
    const multi = await bookHotel('prebook', owner, branch, room, 0, PRE);
    if (multi.entry) { multi.entry.delay = Math.random() * 0.7 * DURATION * 1000; hotelQueue.push(multi.entry); setup.prebooked_hotel_multi++; }
    else { setup.prebook_refused++; hotelFree.push(owner); }
  });
  for (let k = HEAP_OWNERS + P_MULTI; k < USERS; k++) hotelFree.push(owners[k]);

  // Clinic traps: one anchor per branch at 08:00, then CAP_PREBOOKED_CLINIC appointments on the first 8 slots. The clinic
  // pets are taken from the end of the owner list so the hotel and clinic prebooks do not load the same owners.
  const clinicOrder = [...owners].reverse();
  await pool(BRANCHES.map((branch, k) => ({ branch, k })), SETUP_POOL, async ({ branch, k }) => {
    const anchor = await bookAppt('prebook', clinicOrder[k], branch, ANCHOR_SLOT);
    if (!anchor.entry) setupFail(`clinic anchor ${branch} refused: HTTP ${anchor.r.status} ${JSON.stringify(anchor.r.json ?? '').slice(0, 160)}`);
    anchors.clinic[branch] = anchor.entry.id;
    setup.anchors.clinic++;
  });
  await pool([...Array(P_CLINIC).keys()], SETUP_POOL, async k => {
    const owner = clinicOrder[CLINIC_ANCHORS + k];
    const pre = await bookAppt('prebook', owner, BRANCHES[k % 2], BUSY_FIRST + (Math.floor(k / 2) % (BLANK_FIRST - BUSY_FIRST)));
    if (pre.entry) { pre.entry.delay = Math.random() * 0.7 * DURATION * 1000; clinicQueue.push(pre.entry); setup.prebooked_clinic++; }
    else { setup.prebook_refused++; clinicFree.push(owner); }
  });
  for (let k = CLINIC_ANCHORS + P_CLINIC; k < USERS; k++) clinicFree.push(clinicOrder[k]);
} catch (error) {
  console.error('SETUP FAILED: ' + (error?.message ?? error));
  writeFileSync(out + '/capacity-summary.json', JSON.stringify({ run, setup_failed: String(error?.message ?? error), setup, notes }, null, 1));
  process.exit(1);
}
setup.seconds = Math.round((Date.now() - tSetup) / 1000);

// ---- the plans of the waves -------------------------------------------------------------------------------------------
// Hotel booking n: alternating branch and room type; every 5th stay overlaps the prebooked night D+4 (D+4, D+5) and the
// others take 1-2 nights of the blank nights D+5.. so new room-night rows keep being created while the admin changes capacity.
const hotelPlan = n => {
  const branch = BRANCHES[n % 2], room = ROOMS_RACE[(n >> 1) % 2];
  if (n % 5 === 4) return { branch, room, start: PRE - 1, nights: 2 };
  const start = PRE + ((n * 3) % (NIGHT_COUNT - PRE));
  return { branch, room, start, nights: n % 3 === 0 && start + 2 <= NIGHT_COUNT ? 2 : 1 };
};
// Clinic booking n: 40% on the busy slots 08:30..11:30, 60% on the blank ones (12:00..17:00); never on the 08:00 anchor slot.
const clinicPlan = n => ({ branch: BRANCHES[n % 2], slot: n % 5 < 2 ? BUSY_FIRST + ((n * 3) % (BLANK_FIRST - BUSY_FIRST)) : BLANK_FIRST + ((n * 5) % (SLOTS.length - BLANK_FIRST)) });
// Capacity sequences: 0 is below booked on purpose (the anchors keep booked >= 1), and it comes early for every pair.
const HOTEL_PAIRS = COMBOS, HOTEL_VALUES = [18, 0, 25, 12, 16];
const hotelStep = n => ({ ...HOTEL_PAIRS[n % HOTEL_PAIRS.length], value: HOTEL_VALUES[n % HOTEL_VALUES.length] });
const CLINIC_VALUES = [8, 0, 5, 10, 4, 7];
const clinicStep = n => ({ branch: BRANCHES[(n + Math.floor(n / CLINIC_VALUES.length)) % 2], value: CLINIC_VALUES[n % CLINIC_VALUES.length] });

// One admin changing capacity every CAP_MUTATION_INTERVAL_MS until the phase ends, the phase budget or the minute budget is spent.
async function mutator(phase, admin, block, label, until, call1) {
  let writes = 0;
  for (let n = 0; Date.now() < until && writes < ADMIN_PHASE_BUDGET; n++) {
    while (recentWrites(admin, Date.now()) >= ADMIN_MINUTE_BUDGET && Date.now() < until) await sleep(250);
    if (Date.now() >= until) break;
    const step = call1(n);
    const r = await call(phase, step.method, step.path, { actor: admin, label, body: { capacity: step.value, branchId: step.branch } });
    writes++;
    bumpMutation(block.mutations, r.status, step.value);
    if (block.mutation_log.length < 80) block.mutation_log.push({ n, branch: step.branch, ...(step.room ? { room: step.room } : {}), capacity: step.value, status: r.status });
    await sleep(MUT_INTERVAL);
  }
}
const hotelMutation = n => { const s = hotelStep(n); return { ...s, method: 'PUT', path: `/hotel-capacity/${s.room}` }; };
const clinicMutation = n => { const s = clinicStep(n); return { ...s, method: 'PATCH', path: '/appointments/capacity/exam' }; };

// ---- 1. hotel wave ------------------------------------------------------------------------------------------------
let hotelSeq = 0;
async function hotelBooker(until) {
  while (Date.now() < until) {
    const owner = takeFree(hotelFree);
    if (!owner) { await sleep(20); continue; }
    const plan = hotelPlan(hotelSeq++);
    const { r, entry } = await bookHotel('hotel_wave', owner, plan.branch, plan.room, plan.start, plan.nights);
    bump(stat.hotel.bookings, r.status, 201, 'accepted_201', 'full_409');
    if (entry) { entry.delay = Math.random() * 1500; entry.notBefore = Date.now() + entry.delay; hotelQueue.push(entry); }
    else if (!isErr(r.status)) hotelFree.push(owner);   // refused: the pet is free again (an unknown state, 0/5xx, keeps it out)
    await think();
  }
}
async function hotelCanceller(until) {
  while (Date.now() < until) {
    const e = takeReady(hotelQueue);
    if (!e) { await sleep(15); continue; }
    const r = await call('hotel_wave', 'PATCH', `/hotel-bookings/${e.id}/cancel`, { actor: e.owner, label: 'PATCH /hotel-bookings/:id/cancel', body: { expectedRevision: e.revision, ownerNote: 'capacity load cancel' } });
    bump(stat.hotel.cancels, r.status, 200, 'ok_200', 'conflict_409');
    if (r.status === 200) { stat.hotel.active_ledger_by_branch[e.branch]--; hotelFree.push(e.owner); }
    else if (r.status === 429) { e.notBefore = Date.now() + 500; hotelQueue.push(e); }
    await think();
  }
}
await guard('hotel_wave', async () => {
  const start = Date.now(), until = start + DURATION * 1000;
  for (const e of hotelQueue) e.notBefore = start + e.delay;   // the prebooked stays are cancelled spread over the wave
  const bookers = Math.max(1, Math.ceil(CONC / 2)), cancellers = Math.max(1, CONC - bookers);
  await Promise.all([
    ...Array.from({ length: bookers }, () => hotelBooker(until)),
    ...Array.from({ length: cancellers }, () => hotelCanceller(until)),
    mutator('hotel_wave', hotelAdmin, stat.hotel, 'PUT /hotel-capacity/:roomType', until, hotelMutation),
  ]);
});

// ---- 2. clinic wave -----------------------------------------------------------------------------------------------
let clinicSeq = 0, clinicOp = 0;
async function clinicBooker(until) {
  while (Date.now() < until) {
    const owner = takeFree(clinicFree);
    if (!owner) { await sleep(20); continue; }
    const plan = clinicPlan(clinicSeq++);
    const { r, entry } = await bookAppt('clinic_wave', owner, plan.branch, plan.slot);
    bump(stat.clinic.bookings, r.status, 201, 'accepted_201', 'full_409');
    if (entry) { entry.delay = Math.random() * 1500; entry.notBefore = Date.now() + entry.delay; clinicQueue.push(entry); }
    else if (!isErr(r.status)) clinicFree.push(owner);
    await think();
  }
}
// Reschedule and cancel alternate (50/50). A reschedule moves the appointment to another slot of the same day, so it never
// changes the ledger; a 409 (slot full, stale state) leaves it where it was, and an entry that keeps conflicting is dropped.
async function clinicActor(until) {
  while (Date.now() < until) {
    const e = takeReady(clinicQueue);
    if (!e) { await sleep(15); continue; }
    if (clinicOp++ % 2 === 0) {
      // Another slot of 08:30..17:00 (index 1..18) than the current one; the 08:00 slot only ever holds the anchors.
      let j = BUSY_FIRST + Math.floor(Math.random() * (SLOTS.length - BUSY_FIRST));
      if (j === e.slot) j = (j % (SLOTS.length - BUSY_FIRST)) + BUSY_FIRST;
      const r = await call('clinic_wave', 'PATCH', `/appointments/${e.id}/reschedule`, { actor: e.owner, label: 'PATCH /appointments/:id/reschedule', body: { date: CLINIC_DAY, time: SLOTS[j], expectedRevision: e.revision, ownerNote: 'capacity load reschedule' } });
      bump(stat.clinic.reschedules, r.status, 200, 'ok_200', 'conflict_409');
      if (r.status === 200) { e.slot = j; e.revision = r.json?.appointment?.statusRevision ?? e.revision + 1; e.conflicts = 0; e.notBefore = Date.now() + Math.random() * 500; clinicQueue.push(e); }
      else if ((r.status === 409 && ++e.conflicts < 5) || r.status === 429) { e.notBefore = Date.now() + 200; clinicQueue.push(e); }
    } else {
      const r = await call('clinic_wave', 'PATCH', `/appointments/${e.id}/cancel`, { actor: e.owner, label: 'PATCH /appointments/:id/cancel', body: { expectedRevision: e.revision, ownerNote: 'capacity load cancel' } });
      bump(stat.clinic.cancels, r.status, 200, 'ok_200', 'conflict_409');
      if (r.status === 200) { stat.clinic.active_ledger_by_branch[e.branch]--; clinicFree.push(e.owner); }
      else if (r.status === 429) { e.notBefore = Date.now() + 500; clinicQueue.push(e); }
    }
    await think();
  }
}
await guard('clinic_wave', async () => {
  const start = Date.now(), until = start + DURATION * 1000;
  for (const e of clinicQueue) e.notBefore = start + e.delay;
  const bookers = Math.max(1, Math.ceil(CONC / 2)), actors = Math.max(1, CONC - bookers);
  await Promise.all([
    ...Array.from({ length: bookers }, () => clinicBooker(until)),
    ...Array.from({ length: actors }, () => clinicActor(until)),
    mutator('clinic_wave', clinicAdmin, stat.clinic, 'PATCH /appointments/capacity/exam', until, clinicMutation),
  ]);
});

// ---- 3. convergence: the capacities as the race left them (nothing is changed any more) ------------------------------
const finalCap = { hotel: {}, exam: {} };
await guard('final_read', async () => {
  for (const branch of BRANCHES) {
    const h = await call('final', 'GET', `/hotel-capacity?branchId=${branch}`, { actor: hotelAdmin, label: 'GET /hotel-capacity' });
    if (h.status !== 200) throw new Error(`final hotel capacity ${branch}: HTTP ${h.status}`);
    finalCap.hotel[branch] = Object.fromEntries((h.json?.items ?? []).map(i => [i.roomType, i.capacity]));
    const e = await call('final', 'GET', `/appointments/capacity?branchId=${branch}`, { actor: clinicAdmin, label: 'GET /appointments/capacity' });
    if (e.status !== 200) throw new Error(`final exam capacity ${branch}: HTTP ${e.status}`);
    finalCap.exam[branch] = (e.json?.items ?? []).find(i => i.resourceGroup === 'exam')?.capacity ?? null;
  }
});

// ---- summary ----------------------------------------------------------------------------------------------------
const serverErrors = calls.filter(c => isErr(c.status));
const summary = {
  run, base_url: base,
  config: {
    CAP_BRANCH2: B2, CAP_USERS: USERS, CAP_DURATION_SECONDS: DURATION, CAP_CONCURRENCY: CONC, CAP_MUTATION_INTERVAL_MS: MUT_INTERVAL,
    CAP_PREBOOKED_MULTI: P_MULTI, CAP_PREBOOKED_CLINIC: P_CLINIC, CAP_HOTEL_START_DAYS: HOTEL_START, CAP_HOTEL_NIGHTS: NIGHT_COUNT,
    CAP_CLINIC_DAY_OFFSET: CLINIC_OFFSET, CAP_SETUP_CONCURRENCY: SETUP_POOL, CAP_ADMIN_WRITE_BUDGET: ADMIN_PHASE_BUDGET, CAP_OWNER_WRITE_BUDGET: OWNER_MINUTE_BUDGET, CAP_THINK_MS: THINK_MS,
  },
  windows: { branches: BRANCHES, hotel_nights: NIGHTS, hotel_prebooked_nights: NIGHTS.slice(0, PRE), hotel_blank_nights: NIGHTS.slice(PRE), clinic_day: CLINIC_DAY, clinic_slots: SLOTS, clinic_anchor_slot: SLOTS[ANCHOR_SLOT], clinic_busy_slots: SLOTS.slice(BUSY_FIRST, BLANK_FIRST), clinic_blank_slots: SLOTS.slice(BLANK_FIRST) },
  setup: { ...setup, retries: tally(setupCalls.filter(c => c.label === undefined).map(c => c.status)), final_errors: setupCalls.filter(c => c.label && isErr(c.status)).length },
  anchors: { hotel: anchors.hotel, clinic: anchors.clinic },
  hotel: stat.hotel,
  clinic: stat.clinic,
  start_capacity: cap,
  final_capacity: finalCap,
  counters,
  latency: {
    by_label: Object.fromEntries(Object.entries(groupBy(calls, c => c.label)).map(([k, v]) => [k, latency(v)])),
    by_phase: Object.fromEntries(Object.entries(groupBy(calls, c => c.phase)).map(([k, v]) => [k, latency(v)])),
  },
  status_counts: tally(calls.map(c => c.status)),
  rate_limited_429: rate429,
  server_errors: serverErrors.length,
  server_error_samples: serverErrors.slice(0, 20).map(c => ({ phase: c.phase, label: c.label, status: c.status })),
  phase_errors: phaseErrors, notes,
};
writeFileSync(out + '/capacity-summary.json', JSON.stringify(summary, null, 1));
const h = stat.hotel, c = stat.clinic;
// The first stdout line is the one run.sh prints (head -n 1); the full summary follows.
console.log(`capacity-race: hotel book=${h.bookings.accepted_201} cancel=${h.cancels.ok_200} cap200=${h.mutations.accepted_200} zero409=${h.mutations.rejected_zero_409} zeroViolation=${h.mutations.accepted_zero_violation} | clinic book=${c.bookings.accepted_201} cancel=${c.cancels.ok_200} resched=${c.reschedules.ok_200} cap200=${c.mutations.accepted_200} zero409=${c.mutations.rejected_zero_409} zeroViolation=${c.mutations.accepted_zero_violation} | 5xx=${serverErrors.length} 429=${rate429} phaseErrors=${Object.keys(phaseErrors).length}`);
console.log(JSON.stringify(summary, null, 1));
