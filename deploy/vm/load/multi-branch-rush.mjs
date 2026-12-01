// "Hai chi nhánh cùng mở đặt chỗ": the multi-branch feature under concurrent load (Node 18+, no dependencies).
//   node multi-branch-rush.mjs http://127.0.0.1:8080 /out
//   MB_PASSWORD=... node multi-branch-rush.mjs --admin-sql      # prints the SQL that creates the load admin and doctor
// Branch 'main' always exists; the script creates the second branch (MB_BRANCH2, default cn2) if it is missing and
// gives both branches the SAME small capacities (hotel rooms per type, exam places per 30-minute slot), so a refused
// booking can only mean "this branch is full" or "this pet is already booked somewhere in the chain".
//
// 1. Setup (admin token): the second branch, hotel capacity per room type (PUT /hotel-capacity/{roomType} with
//    branchId) and exam capacity (PATCH /appointments/capacity/exam with branchId), read back as the effective values.
//    The load doctor (optional) is limited to the second branch (PUT /branches/staff/{id}) for the read phase and
//    set back afterwards. Then the owners and pets register through the public API.
// 2. Wave A (both branches at once): every owner asks for a hotel stay (70/20/10 standard/deluxe/vip, some 2-night)
//    or a vaccination slot, half at main and half at the second branch, with the same demand on each side. Some
//    owners then also try the OTHER branch for the same nights/slot (a customer shopping around), which the chain-wide
//    rule must refuse when the first request was accepted.
// 3. Cross-branch race: for each pair, one stay at main and one at the second branch for the same nights, fired at
//    once (some pairs from two different actors: the owner and the admin), the same for one appointment slot, and for
//    two different pets that want the same doctor at the same slot in different branches. Exactly one 201 per pair
//    and the other answer 409; two 201 is a violation.
// 4. Main full, second branch open: main is filled up to its capacity (and refused beyond it), the refused pets then
//    book the second branch (they must get places) and a burst at the second branch fills it exactly to its own capacity.
// 5. Read load: the admin (all branches) and the scoped doctor list appointments and hotel bookings with and without
//    ?branchId=, checking that every row belongs to the branch asked for or to the doctor's branch.
// Writes multi-summary.json (accepted per branch, room-nights, pair results and violations, latency per endpoint,
// status counts, the exact nights/days/capacities). run.sh --scenario multi checks the databases afterwards with SQL.
// Exit code: non-zero only when the setup fails; 5xx and transport errors are counted and reported, never thrown.
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const env = (name, fallback) => Number(process.env[name] ?? fallback);
const str = (name, fallback) => process.env[name] || fallback;
const ADMIN_USER = str('MB_ADMIN_USERNAME', 'mb_admin'), DOCTOR_USER = str('MB_DOCTOR_USERNAME', 'mb_doctor');

if (process.argv[2] === '--admin-sql') {
  const pw = process.env.MB_PASSWORD;
  if (!pw) { console.error('MB_PASSWORD is required'); process.exit(2); }
  // Same pbkdf2 as backend/src/lib/password.ts (210000 rounds, sha256, 32 bytes, base64); ids are plain uuids.
  const row = (username, role, fullName) => {
    const salt = randomBytes(16);
    const hash = pbkdf2Sync(pw, salt, 210_000, 32, 'sha256');
    return `INSERT INTO users (id, username, password_hash, password_salt, full_name, role, updated_at) VALUES ('${randomUUID()}', '${username}', '${hash.toString('base64')}', '${salt.toString('base64')}', '${fullName}', '${role}', now()) ON CONFLICT (username) DO NOTHING;`;
  };
  console.log(row(ADMIN_USER, 'admin', 'Load admin'));
  console.log(row(DOCTOR_USER, 'doctor', 'Load doctor'));
  process.exit(0);
}

const [base, out] = process.argv.slice(2);
if (!base || !out) { console.error('Usage: node multi-branch-rush.mjs BASE_URL OUT_DIR'); process.exit(2); }

const USERS = env('MB_USERS', 80), BURST = env('MB_BURST_SECONDS', 5), CROSS_PCT = env('MB_WAVE_CROSS_PCT', 25),
  RACE_PAIRS = env('MB_RACE_PAIRS', 12), RACE_LEN = Math.max(1, env('MB_RACE_STAY_NIGHTS', 2)),
  DOCTOR_PAIRS = env('MB_DOCTOR_PAIRS', 6), EXTRA = env('MB_FULL_EXTRA', 2), WAVE_SLOTS = env('MB_SLOTS', 6),
  READ_SECONDS = env('MB_READ_SECONDS', 8), READ_CONCURRENCY = env('MB_READ_CONCURRENCY', 2), READ_SLEEP_MS = env('MB_READ_SLEEP_MS', 250),
  ADMIN_WRITE_BUDGET = env('MB_ADMIN_WRITE_BUDGET', 90), SETUP_POOL = env('MB_SETUP_CONCURRENCY', 8), PETS_PER_OWNER = 8;
const B2 = str('MB_BRANCH2', 'cn2');
if (!/^[a-z0-9-]{2,40}$/.test(B2) || B2 === 'main') { console.error('MB_BRANCH2 must be a branch slug other than main'); process.exit(2); }
const BRANCHES = ['main', B2];
const ROOMS = ['standard', 'deluxe', 'vip'];
const CAP_HOTEL = { standard: env('MB_CAP_STANDARD', 3), deluxe: env('MB_CAP_DELUXE', 2), vip: env('MB_CAP_VIP', 1) };
const CAP_EXAM = env('MB_CAP_EXAM', 1);
const run = Date.now().toString(36), password = 'Mb-' + randomUUID();
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);   // Vietnam's date, as the services use
const ahead = n => addDays(today, n);
const SLOTS = Array.from({ length: 19 }, (_, k) => { const m = 480 + 30 * k; return `${String(m / 60 | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; });
const NIGHTS = (process.env.MB_NIGHTS ?? [ahead(60), ahead(61), ahead(62)].join(',')).split(',');
const VAX_DAY = str('MB_DAY', ahead(21));
const contiguous = NIGHTS.length >= 2 && NIGHTS.every((d, i) => i === 0 || addDays(NIGHTS[i - 1], 1) === d);
const roomOf = h => (h % 10 < 7 ? 'standard' : h % 10 < 9 ? 'deluxe' : 'vip');

// ---- plumbing -------------------------------------------------------------------------------------------------
const calls = [], setupCalls = [];
async function call(phase, method, path, { token, body, key, label, retry = 0 } = {}) {
  let status = 0, json, ms = 0;
  for (let attempt = 0; ; attempt++) {
    const t0 = performance.now();
    status = 0; json = undefined;
    try {
      const res = await fetch(base + '/api' + path, {
        method,
        headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
      });
      status = res.status;
      try { json = await res.json(); } catch { json = undefined; }
    } catch { status = 0; }
    ms = performance.now() - t0;
    // Setup only: the stack's own back-pressure (429/503, a dropped connection) is waited out, and reported as retries.
    if (attempt < retry && (status === 0 || status === 429 || status === 503)) { setupCalls.push({ phase, status }); await sleep(400 * (attempt + 1)); continue; }
    break;
  }
  (phase === 'setup' ? setupCalls : calls).push({ phase, label: label ?? `${method} ${path.split('?')[0]}`, status, ms });
  return { status, json };
}
const pool = async (items, size, fn) => { let i = 0; await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); };
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const pct = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]) : null; };
const tally = xs => xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
const latency = rows => ({ requests: rows.length, status: tally(rows.map(r => r.status)), p50_ms: pct(rows.map(r => r.ms), .5), p95_ms: pct(rows.map(r => r.ms), .95), p99_ms: pct(rows.map(r => r.ms), .99), max_ms: pct(rows.map(r => r.ms), 1) });
const groupBy = (rows, keyOf) => rows.reduce((m, r) => ((m[keyOf(r)] ??= []).push(r), m), {});
const isErr = s => s === 0 || s >= 500;

const notes = [], phaseErrors = {};
const counters = { branch_mismatch: 0, read_scope_leaks: 0 };
// Every list read must answer 200 with an items array (4xx/429 and a wrong shape are counted, not skipped).
const readCheck = { ok: 0, doctor_ok: 0, bad_status: {}, bad_shape: 0, empty_in_scope: 0 };
const hotelLedger = [], apptLedger = [];   // every 201 the API gave, whatever the phase

const setupFail = message => { throw Object.assign(new Error(message), { setup: true }); };
const must = (r, what, ok = [200, 201]) => { if (!ok.includes(r.status)) setupFail(`${what}: HTTP ${r.status} ${JSON.stringify(r.json ?? '').slice(0, 200)}`); return r.json; };
const guard = async (name, fn) => { try { return await fn(); } catch (error) { phaseErrors[name] = String(error?.message ?? error); console.error(`phase ${name} failed: ${phaseErrors[name]}`); } };

// ---- bookings (all three phases use these, so every 201 lands in the ledger) -----------------------------------
const stayBody = (pet, branch, checkIn, nights, room, omitBranch) => ({ petId: pet.petId, checkIn, checkOut: addDays(checkIn, nights), roomType: room, serviceKeys: [], ...(omitBranch ? {} : { branchId: branch }) });
async function bookHotel(phase, actor, pet, branch, checkIn, nights, room, omitBranch = false) {
  const r = await call(phase, 'POST', '/hotel-bookings', { token: actor.token, key: randomUUID(), label: `POST /hotel-bookings branch=${branch}`, body: stayBody(pet, branch, checkIn, nights, room, omitBranch) });
  if (r.status === 201) {
    if (r.json?.booking?.branchId !== branch) counters.branch_mismatch++;
    hotelLedger.push({ phase, branch, petId: pet.petId, checkIn, checkOut: addDays(checkIn, nights), nights, room });
  }
  return r;
}
async function bookAppt(phase, actor, pet, branch, date, time, { doctorId, omitBranch = false } = {}) {
  const r = await call(phase, 'POST', '/appointments', {
    token: actor.token, key: randomUUID(), label: `POST /appointments branch=${branch}`,
    body: { petId: pet.petId, type: 'vaccination', serviceName: 'Tiêm phòng dại (đa chi nhánh)', date, time, ...(omitBranch ? {} : { branchId: branch }), ...(doctorId ? { doctorId } : {}) },
  });
  if (r.status === 201) {
    if (r.json?.appointment?.branchId !== branch) counters.branch_mismatch++;
    apptLedger.push({ phase, branch, petId: pet.petId, date, time, doctorId: doctorId ?? null });
  }
  return r;
}
const outcome = s => (s === 201 ? 'accepted' : s === 409 ? 'full_409' : isErr(s) ? 'server_error' : 'other');
const newStats = () => ({ requests: 0, accepted: 0, full_409: 0, server_error: 0, other: {} });
const count = (stats, status) => {
  stats.requests++;
  const o = outcome(status);
  if (o === 'other') stats.other[status] = (stats.other[status] ?? 0) + 1; else stats[o]++;
};

// ---- 1. setup ---------------------------------------------------------------------------------------------------
const cap = { hotel: {}, exam: {} };   // effective capacities read back per branch
const setup = { branch_created: false, capacity_changes: [], doctor: null, owners: 0, pets: 0 };
let admin, doctor = null, doctorRestore = null;
const wave = [], extras = [];
const tSetup = Date.now();
async function readCapacities(branch) {
  const h = must(await call('setup', 'GET', `/hotel-capacity?branchId=${branch}`, { token: admin.token, retry: 3 }), 'hotel capacity ' + branch);
  cap.hotel[branch] = Object.fromEntries((h.items ?? []).map(i => [i.roomType, i.capacity]));
  const e = must(await call('setup', 'GET', `/appointments/capacity?branchId=${branch}`, { token: admin.token, retry: 3 }), 'exam capacity ' + branch);
  cap.exam[branch] = (e.items ?? []).find(i => i.resourceGroup === 'exam')?.capacity;
  if (cap.exam[branch] === undefined) setupFail('no exam resource group in the capacities of ' + branch);
}
try {
  const login = must(await call('setup', 'POST', '/auth/admin/login', { body: { username: ADMIN_USER, password: process.env.MB_PASSWORD ?? '' }, retry: 3 }), `admin login (${ADMIN_USER}; set MB_PASSWORD, create the accounts with --admin-sql)`);
  admin = { token: login.token, id: login.user?.id };

  const branches = must(await call('setup', 'GET', '/branches?includeInactive=true', { token: admin.token, retry: 3 }), 'read branches').items ?? [];
  if (!branches.some(b => b.id === 'main')) setupFail('branch main is missing; apply the Core migrations');
  if (!branches.some(b => b.id === B2)) {
    // A 409/422 here means someone else created it (or its code) between the read and now: the read below decides.
    const created = await call('setup', 'POST', '/branches', { token: admin.token, body: { id: B2, code: B2.toUpperCase(), name: `Nippon Pet Care — ${B2}`, address: 'Chi nhánh tải thử', openingHours: '08:00 - 20:00' }, retry: 3 });
    setup.branch_created = created.status === 201;
    const after = must(await call('setup', 'GET', '/branches?includeInactive=true', { token: admin.token, retry: 3 }), 'read branches').items ?? [];
    if (!after.some(b => b.id === B2)) setupFail(`branch ${B2} could not be created: HTTP ${created.status} ${JSON.stringify(created.json ?? '').slice(0, 200)}`);
  }
  const bch = (branches.find(b => b.id === B2) ?? {});
  if (bch.isActive === false) setupFail(`branch ${B2} is inactive`);

  // The same capacities on both branches; a value already there is not written again.
  for (const branch of BRANCHES) {
    await readCapacities(branch);
    for (const room of ROOMS) if (cap.hotel[branch][room] !== CAP_HOTEL[room]) {
      const r = await call('setup', 'PUT', `/hotel-capacity/${room}`, { token: admin.token, body: { capacity: CAP_HOTEL[room], branchId: branch }, retry: 3 });
      setup.capacity_changes.push({ branch, what: 'hotel:' + room, from: cap.hotel[branch][room], to: CAP_HOTEL[room], status: r.status });
      if (r.status !== 200 && r.status !== 409) must(r, `set hotel capacity ${branch}/${room}`);
    }
    if (cap.exam[branch] !== CAP_EXAM) {
      const r = await call('setup', 'PATCH', '/appointments/capacity/exam', { token: admin.token, body: { capacity: CAP_EXAM, branchId: branch }, retry: 3 });
      setup.capacity_changes.push({ branch, what: 'exam', from: cap.exam[branch], to: CAP_EXAM, status: r.status });
      if (r.status !== 200 && r.status !== 409) must(r, `set exam capacity ${branch}`);
    }
    await readCapacities(branch);   // the effective values are what the verdict compares with, whatever was refused
  }
  for (const room of ROOMS) if (cap.hotel.main[room] !== cap.hotel[B2][room]) notes.push(`hotel capacity of ${room} differs between branches (${cap.hotel.main[room]} vs ${cap.hotel[B2][room]})`);
  if (cap.exam.main !== cap.exam[B2]) notes.push(`exam capacity differs between branches (${cap.exam.main} vs ${cap.exam[B2]})`);

  // The load doctor, limited to the second branch while the read phase runs (set back in the finally below).
  if (DOCTOR_PAIRS > 0 || READ_SECONDS > 0) {
    const dl = await call('setup', 'POST', '/auth/admin/login', { body: { username: DOCTOR_USER, password: process.env.MB_PASSWORD ?? '' }, retry: 3 });
    if (dl.status === 200) {
      doctor = { token: dl.json.token, id: dl.json.user?.id };
      const staff = await call('setup', 'GET', '/branches/staff', { token: admin.token, retry: 3 });
      doctorRestore = staff.json?.items?.find(s => s.id === doctor.id)?.branchIds ?? null;
      const scoped = await call('setup', 'PUT', `/branches/staff/${doctor.id}`, { token: admin.token, body: { branchIds: [B2] }, retry: 3 });
      setup.doctor = { id: doctor.id, scoped_to: scoped.status === 200 ? B2 : null, scope_status: scoped.status, restore_to: doctorRestore };
      if (scoped.status !== 200) notes.push(`doctor could not be limited to ${B2} (HTTP ${scoped.status}); the scoped reads are not meaningful`);
    } else notes.push(`doctor ${DOCTOR_USER} could not sign in (HTTP ${dl.status}): doctor race and scoped reads skipped`);
  }
  const doctorPairs = doctor ? DOCTOR_PAIRS : 0;

  // Demand sizes that need pets, from the effective capacities.
  const capM = cap.hotel.main.standard, capC = cap.hotel[B2].standard, exM = cap.exam.main, exC = cap.exam[B2];
  const extraPets = RACE_PAIRS * 2 + doctorPairs * 2 + (capM + capC + 2 * EXTRA) + (exM + exC + 2 * EXTRA);
  const extraOwners = Math.ceil(extraPets / PETS_PER_OWNER);

  const register = async (tag, i) => {
    const reg = await call('setup', 'POST', '/auth/owner/register', { body: { email: `mb-${run}-${tag}-${i}@example.test`, password, confirmPassword: password, fullName: `Khách đa chi nhánh ${tag}${i}` }, key: randomUUID(), retry: 6 });
    if (reg.status !== 201) setupFail('register ' + reg.status);
    setup.owners++;
    return { token: reg.json.token };
  };
  const addPet = async (owner, name, species) => {
    const pet = await call('setup', 'POST', '/pets', { token: owner.token, body: { name, species }, key: randomUUID(), retry: 6 });
    if (pet.status !== 201) setupFail('pet ' + pet.status);
    setup.pets++;
    return { who: owner, petId: pet.json.pet.id };
  };
  await pool([...Array(USERS).keys()], SETUP_POOL, async i => {
    const owner = await register('w', i);
    const pet = await addPet(owner, `Bé ${i}`, i % 2 ? 'cat' : 'dog');
    // i%4: 0 hotel@main, 1 hotel@branch2, 2 vaccine@main, 3 vaccine@branch2; the same demand index k on each side.
    const k = Math.floor(i / 4), kind = i % 4 < 2 ? 'hotel' : 'vaccine', branch = i % 2 === 0 ? 'main' : B2;
    wave[i] = { i, k, kind, branch, ...pet };
  });
  await pool([...Array(extraOwners).keys()], SETUP_POOL, async o => {
    const owner = await register('x', o);
    const n = Math.min(PETS_PER_OWNER, extraPets - o * PETS_PER_OWNER);
    for (let p = 0; p < n; p++) extras[o * PETS_PER_OWNER + p] = await addPet(owner, `Bé ${o}-${p}`, p % 2 ? 'cat' : 'dog');
  });
  console.log(`owners: ${setup.owners} (${setup.pets} pets) in ${((Date.now() - tSetup) / 1000).toFixed(0)} s`);
} catch (error) {
  if (doctorRestore !== null && doctor) await call('setup', 'PUT', `/branches/staff/${doctor.id}`, { token: admin.token, body: { branchIds: doctorRestore } });
  console.error('SETUP FAILED: ' + (error?.message ?? error));
  writeFileSync(out + '/multi-summary.json', JSON.stringify({ run, setup_failed: String(error?.message ?? error), setup, notes }, null, 1));
  process.exit(1);
}

// ---- the windows every phase uses (and run.sh reads back from the summary) ---------------------------------------
const takePets = n => extras.splice(0, n);
const doctorPairs = doctor ? DOCTOR_PAIRS : 0;
const capM = cap.hotel.main.standard, capC = cap.hotel[B2].standard, exM = cap.exam.main, exC = cap.exam[B2];
const raceNightsPer = Math.max(1, Math.min(capM, capC)), raceGroups = Math.ceil(RACE_PAIRS / raceNightsPer);
const RACE_START = str('MB_RACE_START', ahead(80));
const FULL_NIGHT = str('MB_FULL_NIGHT', addDays(RACE_START, raceGroups * RACE_LEN + 2));
const racePerSlot = Math.max(1, Math.min(exM, exC)), raceDayCount = Math.max(1, Math.ceil(RACE_PAIRS / (19 * racePerSlot)));
const RACE_DAY = str('MB_RACE_DAY', addDays(VAX_DAY, 7));
const DOCTOR_DAY = str('MB_DOCTOR_DAY', addDays(RACE_DAY, raceDayCount + 1));
const doctorDayCount = Math.max(1, Math.ceil(doctorPairs / 19));
const FULL_DAY = str('MB_FULL_DAY', addDays(DOCTOR_DAY, doctorDayCount + 1));
const raceStay = k => ({ checkIn: addDays(RACE_START, Math.floor(k / raceNightsPer) * RACE_LEN) });
const raceSlot = k => { const s = Math.floor(k / racePerSlot); return { date: addDays(RACE_DAY, Math.floor(s / 19)), time: SLOTS[s % 19] }; };
const doctorSlot = k => ({ date: addDays(DOCTOR_DAY, Math.floor(k / 19)), time: SLOTS[k % 19] });
const raceNights = [...new Set(Array.from({ length: RACE_PAIRS }, (_, k) => raceStay(k).checkIn).flatMap(d => Array.from({ length: RACE_LEN }, (_, n) => addDays(d, n))))];
const windows = {
  wave_nights: NIGHTS, race_nights: raceNights, full_night: FULL_NIGHT,
  hotel_nights: [...new Set([...NIGHTS, ...raceNights, FULL_NIGHT])].sort(),
  wave_day: VAX_DAY, race_days: [...new Set(Array.from({ length: RACE_PAIRS }, (_, k) => raceSlot(k).date))],
  doctor_days: [...new Set(Array.from({ length: doctorPairs }, (_, k) => doctorSlot(k).date))], full_day: FULL_DAY,
};
windows.exam_days = [...new Set([VAX_DAY, ...windows.race_days, ...windows.doctor_days, FULL_DAY])].sort();

// ---- 2. wave A ----------------------------------------------------------------------------------------------------
const stayOf = k => (contiguous && k % 5 === 4 ? { idx: k % (NIGHTS.length - 1), nights: 2 } : { idx: k % NIGHTS.length, nights: 1 });
const waveStats = { hotel: Object.fromEntries(BRANCHES.map(b => [b, newStats()])), vaccine: Object.fromEntries(BRANCHES.map(b => [b, newStats()])) };
const cross = { attempts: 0, after_accepted: { refused_409: 0, accepted_violation: 0, other: 0 }, after_refused: { accepted: 0, refused_409: 0, other: 0 } };
let waveSeconds = 0;
await guard('wave_a', async () => {
  const w0 = Date.now();
  await Promise.all(wave.map(async o => {
    await sleep(Math.random() * BURST * 1000);
    const other = o.branch === 'main' ? B2 : 'main';
    const omit = o.branch === 'main' && o.k % 2 === 0;   // half of main's requests name no branch: the default must be main
    const shop = (o.i * 37) % 100 < CROSS_PCT;           // some owners also try the other branch for the same thing
    let first, second;
    if (o.kind === 'hotel') {
      const room = roomOf(o.k), stay = stayOf(o.k), night = NIGHTS[stay.idx];
      first = await bookHotel('wave_a', o.who, o, o.branch, night, stay.nights, room, omit);
      count(waveStats.hotel[o.branch], first.status);
      if (shop) second = await bookHotel('wave_a_cross', o.who, o, other, night, stay.nights, room);
    } else {
      const time = SLOTS[o.k % WAVE_SLOTS];
      first = await bookAppt('wave_a', o.who, o, o.branch, VAX_DAY, time, { omitBranch: omit });
      count(waveStats.vaccine[o.branch], first.status);
      if (shop) second = await bookAppt('wave_a_cross', o.who, o, other, VAX_DAY, time);
    }
    if (second) {
      cross.attempts++;
      if (first.status === 201) cross.after_accepted[second.status === 409 ? 'refused_409' : second.status === 201 ? 'accepted_violation' : 'other']++;
      else if (first.status === 409) cross.after_refused[second.status === 201 ? 'accepted' : second.status === 409 ? 'refused_409' : 'other']++;
    }
  }));
  waveSeconds = (Date.now() - w0) / 1000;
});

// ---- 3. cross-branch races ---------------------------------------------------------------------------------------
const pairResult = () => ({ pairs: 0, ok_one_201_one_409: 0, both_accepted_violation: 0, other_combos: {}, winners: Object.fromEntries(BRANCHES.map(b => [b, 0])), combos: {} });
const classify = (res, [a, b]) => {
  res.pairs++;
  const combo = `${BRANCHES[0]}:${a.status}+${B2}:${b.status}`;
  res.combos[combo] = (res.combos[combo] ?? 0) + 1;
  const accepted = [a.status === 201, b.status === 201];
  if (accepted[0] && accepted[1]) res.both_accepted_violation++;
  else if (accepted[0] !== accepted[1] && (accepted[0] ? b : a).status === 409) { res.ok_one_201_one_409++; res.winners[accepted[0] ? 'main' : B2]++; }
  else res.other_combos[combo] = (res.other_combos[combo] ?? 0) + 1;
};
const race = { hotel: pairResult(), appointment: pairResult(), doctor: pairResult() };
let adminBudget = ADMIN_WRITE_BUDGET - 2 * doctorPairs;
await guard('race', async () => {
  const hotelPets = takePets(RACE_PAIRS), apptPets = takePets(RACE_PAIRS), doctorPets = takePets(2 * doctorPairs);
  // Every other pair is fired by two different actors (the owner and the admin) while the admin's write budget lasts:
  // two requests of one owner queue on that owner's lock, two actors meet on the pet's lock (and in the database).
  const sidesOf = (k, owner) => (k % 2 === 1 && adminBudget-- > 0 ? (k % 4 === 1 ? [owner, admin] : [admin, owner]) : [owner, owner]);
  const pair = async (res, k, pet, fire) => {
    const sides = sidesOf(k, pet.who);
    classify(res, await Promise.all([fire(sides[0], 'main'), fire(sides[1], B2)]));
  };
  await Promise.all([
    ...hotelPets.map((pet, k) => pair(race.hotel, k, pet, (who, branch) => bookHotel('race_hotel', who, pet, branch, raceStay(k).checkIn, RACE_LEN, 'standard'))),
    ...apptPets.map((pet, k) => pair(race.appointment, k, pet, (who, branch) => { const s = raceSlot(k); return bookAppt('race_appt', who, pet, branch, s.date, s.time); })),
    // Two different pets, one doctor, one slot, two branches: the doctor cannot be in both places.
    ...Array.from({ length: doctorPairs }, (_, k) => { const s = doctorSlot(k), [p1, p2] = [doctorPets[2 * k], doctorPets[2 * k + 1]]; return Promise.all([bookAppt('race_doctor', admin, p1, 'main', s.date, s.time, { doctorId: doctor.id }), bookAppt('race_doctor', admin, p2, B2, s.date, s.time, { doctorId: doctor.id })]).then(r => classify(race.doctor, r)); }),
  ]);
});

// ---- 4. main full, second branch open ---------------------------------------------------------------------------
const stage = rs => ({ attempts: rs.length, accepted: rs.filter(r => r.status === 201).length, refused_409: rs.filter(r => r.status === 409).length, other: tally(rs.filter(r => r.status !== 201 && r.status !== 409).map(r => r.status)) });
// Stage 1: a burst at main beyond its capacity. Stage 2: the pets main refused try the second branch (it must have
// places). Stage 3: a burst at the second branch beyond what is left. Each branch ends exactly at its own capacity.
async function mainFullSecondOpen(capMain, capSecond, attempt) {
  const burstMain = takePets(capMain + EXTRA), burstSecond = takePets(capSecond + EXTRA);
  const s1 = await Promise.all(burstMain.map(p => attempt(p, 'main')));
  const refused = burstMain.filter((_, i) => s1[i].status === 409);
  const s2 = await Promise.all(refused.map(p => attempt(p, B2)));
  const s3 = await Promise.all(burstSecond.map(p => attempt(p, B2)));
  const [st1, st2, st3] = [stage(s1), stage(s2), stage(s3)];
  const r = {
    capacity: { main: capMain, [B2]: capSecond }, stage1_main_burst: st1, stage2_refused_try_branch2: st2, stage3_branch2_burst: st3,
    main_filled_exactly: st1.accepted === Math.min(burstMain.length, capMain),
    branch2_open_after_main_full: st2.accepted === Math.min(refused.length, capSecond),
    branch2_filled_exactly: st2.accepted + st3.accepted === Math.min(refused.length + burstSecond.length, capSecond),
    accepted: { main: st1.accepted, [B2]: st2.accepted + st3.accepted },
  };
  r.ok = r.main_filled_exactly && r.branch2_open_after_main_full && r.branch2_filled_exactly && ![st1, st2, st3].some(s => Object.keys(s.other).length);
  return r;
}
const full = { hotel: null, appointment: null };
await guard('main_full', async () => {
  await Promise.all([
    mainFullSecondOpen(capM, capC, (p, branch) => bookHotel('full_hotel', p.who, p, branch, FULL_NIGHT, 1, 'standard')).then(r => { full.hotel = { night: FULL_NIGHT, room: 'standard', ...r }; }),
    mainFullSecondOpen(exM, exC, (p, branch) => bookAppt('full_appt', p.who, p, branch, FULL_DAY, SLOTS[0])).then(r => { full.appointment = { day: FULL_DAY, time: SLOTS[0], ...r }; }),
  ]);
});

// ---- 5. read load (the M2.2 scope path) -------------------------------------------------------------------------
await guard('read', async () => {
  if (READ_SECONDS <= 0) return;
  const actors = [{ name: 'admin', token: admin.token, scope: null }];
  if (doctor && setup.doctor?.scoped_to) actors.push({ name: 'doctor', token: doctor.token, scope: B2 });
  const targets = [];
  for (const path of ['/appointments', '/hotel-bookings']) for (const branch of [null, 'main', B2]) targets.push({ path, branch });
  targets.push({ path: '/branches', branch: null, plain: true });
  const until = Date.now() + READ_SECONDS * 1000;
  await Promise.all(actors.flatMap(a => Array.from({ length: READ_CONCURRENCY }, (_, w) => (async () => {
    for (let n = w; Date.now() < until; n++) {
      const t = targets[n % targets.length];
      const r = await call('read', 'GET', t.path + (t.plain ? '' : `?pageSize=20${t.branch ? '&branchId=' + t.branch : ''}`), { token: a.token, label: `GET ${t.path} actor=${a.name} branch=${t.branch ?? 'all'}` });
      if (!isErr(r.status)) {
        if (r.status !== 200) readCheck.bad_status[r.status] = (readCheck.bad_status[r.status] ?? 0) + 1;
        else if (!t.plain) {
          if (!Array.isArray(r.json?.items)) readCheck.bad_shape++;
          else {
            readCheck.ok++; if (a.name === 'doctor') readCheck.doctor_ok++;
            // Rows belong to the branch asked for; a scoped doctor asking for another branch gets an empty list
            // (the API answers 200 with no items, never rows of the doctor's own branch instead).
            const outside = Boolean(a.scope && t.branch && t.branch !== a.scope);
            const allowed = outside ? [] : a.scope ? [a.scope] : t.branch ? [t.branch] : null;
            if (allowed && r.json.items.some(row => !allowed.includes(row.branchId))) counters.read_scope_leaks++;
            // Both branches hold bookings by now, so a list within scope that comes back empty is a broken read.
            if (!outside && r.json.items.length === 0) readCheck.empty_in_scope++;
          }
        }
      }
      await sleep(READ_SLEEP_MS);
    }
  })())));
});

// The doctor's own scope goes back to what it was (the load stack's doctor had none).
if (doctor && admin) {
  const back = await call('setup', 'PUT', `/branches/staff/${doctor.id}`, { token: admin.token, body: { branchIds: doctorRestore ?? [] } });
  setup.doctor = { ...setup.doctor, restored: back.status === 200 };
}

// ---- summary ----------------------------------------------------------------------------------------------------
const sumBy = (rows, f) => rows.reduce((n, r) => n + f(r), 0);
const acceptedBy = Object.fromEntries(BRANCHES.map(b => [b, {
  hotel_bookings: hotelLedger.filter(x => x.branch === b).length,
  hotel_room_nights: sumBy(hotelLedger.filter(x => x.branch === b), x => x.nights),
  appointments: apptLedger.filter(x => x.branch === b).length,
}]));
const acceptedByPhase = {};
for (const x of hotelLedger) { const p = ((acceptedByPhase[x.phase] ??= {})[x.branch] ??= { hotel_bookings: 0, hotel_room_nights: 0, appointments: 0 }); p.hotel_bookings++; p.hotel_room_nights += x.nights; }
for (const x of apptLedger) { const p = ((acceptedByPhase[x.phase] ??= {})[x.branch] ??= { hotel_bookings: 0, hotel_room_nights: 0, appointments: 0 }); p.appointments++; }
const waveRoomNights = Object.fromEntries(BRANCHES.map(b => [b, {}])), waveSlots = Object.fromEntries(BRANCHES.map(b => [b, {}]));
for (const x of hotelLedger) if (x.phase === 'wave_a') for (let n = 0; n < x.nights; n++) { const k = `${x.room} ${addDays(x.checkIn, n)}`; waveRoomNights[x.branch][k] = (waveRoomNights[x.branch][k] ?? 0) + 1; }
for (const x of apptLedger) if (x.phase === 'wave_a') waveSlots[x.branch][x.time] = (waveSlots[x.branch][x.time] ?? 0) + 1;

// What the API accepted, checked on the client side against the effective capacities and the chain-wide rules.
const nightUse = {}, slotUse = {};
for (const x of hotelLedger) for (let n = 0; n < x.nights; n++) { const k = `${x.branch}|${x.room}|${addDays(x.checkIn, n)}`; nightUse[k] = (nightUse[k] ?? 0) + 1; }
for (const x of apptLedger) { const k = `${x.branch}|${x.date}|${x.time}`; slotUse[k] = (slotUse[k] ?? 0) + 1; }
const overCapacity = [
  ...Object.entries(nightUse).filter(([k, n]) => { const [b, room] = k.split('|'); return n > (cap.hotel[b]?.[room] ?? 0); }).map(([k]) => k),
  ...Object.entries(slotUse).filter(([k, n]) => n > (cap.exam[k.split('|')[0]] ?? 0)).map(([k]) => k),
];
const petStays = groupBy(hotelLedger, x => x.petId);
const petsOverlapping = Object.values(petStays).filter(xs => xs.some((a, i) => xs.some((b, j) => i < j && a.checkIn < b.checkOut && b.checkIn < a.checkOut))).length;
const dupKeys = (rows, keyOf) => Object.values(groupBy(rows, keyOf)).filter(xs => xs.length > 1).length;
const petsDoubleSlot = dupKeys(apptLedger, x => `${x.petId}|${x.date}|${x.time}`);
const doctorsDoubleSlot = dupKeys(apptLedger.filter(x => x.doctorId), x => `${x.doctorId}|${x.date}|${x.time}`);
const raceBoth = race.hotel.both_accepted_violation + race.appointment.both_accepted_violation + race.doctor.both_accepted_violation;
const violations = {
  race_both_accepted: raceBoth, wave_cross_accepted_after_accept: cross.after_accepted.accepted_violation,
  pets_with_overlapping_stays: petsOverlapping, pets_double_slot: petsDoubleSlot, doctors_double_slot: doctorsDoubleSlot,
  branch_mismatch: counters.branch_mismatch, api_over_capacity: overCapacity.length, read_scope_leaks: counters.read_scope_leaks,
};
violations.total = Object.values(violations).reduce((a, b) => a + b, 0);
const unexpected = {
  race_other_combos: ['hotel', 'appointment', 'doctor'].reduce((n, k) => n + Object.values(race[k].other_combos).reduce((a, b) => a + b, 0), 0),
  full_phase_not_ok: ['hotel', 'appointment'].filter(k => !full[k]?.ok).length, phase_errors: Object.keys(phaseErrors).length,
};

const byLabel = groupBy(calls, c => c.label), reads = calls.filter(c => c.phase === 'read');
const scopeOf = c => c.label.replace(/^GET \S+ /, '');   // "actor=doctor branch=all"
const serverErrors = calls.filter(c => isErr(c.status));
const summary = {
  run, base_url: base, branches: BRANCHES, users: USERS, burst_seconds: BURST, wave_a_seconds: Math.round(waveSeconds * 10) / 10,
  wave_a_rps: waveSeconds ? Math.round(calls.filter(c => c.phase.startsWith('wave_a')).length / waveSeconds) : 0,
  capacity: { hotel: cap.hotel, exam_places_per_slot: cap.exam, requested: { hotel: CAP_HOTEL, exam: CAP_EXAM } },
  windows,
  setup: { ...setup, seconds: Math.round((Date.now() - tSetup) / 1000), retries: tally(setupCalls.filter(c => c.label === undefined).map(c => c.status)), final_errors: setupCalls.filter(c => c.label && isErr(c.status)).length },
  wave_a: { hotel: waveStats.hotel, vaccine: waveStats.vaccine, accepted_room_nights_by_type_night: waveRoomNights, accepted_by_slot: waveSlots, cross_branch_second_try: cross },
  race, main_full_second_open: full,
  accepted: { by_branch: acceptedBy, by_phase: acceptedByPhase, total: { hotel_bookings: sumBy(Object.values(acceptedBy), x => x.hotel_bookings), hotel_room_nights: sumBy(Object.values(acceptedBy), x => x.hotel_room_nights), appointments: sumBy(Object.values(acceptedBy), x => x.appointments) } },
  violations, unexpected, over_capacity_keys: overCapacity.slice(0, 10), read_check: readCheck,
  latency: {
    phases: Object.fromEntries(Object.entries(groupBy(calls, c => c.phase)).map(([k, v]) => [k, latency(v)])),
    endpoints: Object.fromEntries(Object.entries(byLabel).filter(([, v]) => v[0].phase !== 'read').map(([k, v]) => [k, latency(v)])),
    reads: Object.fromEntries(Object.entries(groupBy(reads, c => c.label)).map(([k, v]) => [k, latency(v)])),
    reads_by_scope: Object.fromEntries(Object.entries(groupBy(reads, scopeOf)).map(([k, v]) => [k, latency(v)])),
  },
  status_counts: tally(calls.map(c => c.status)),
  errors_by_status: tally(calls.filter(c => c.status < 200 || c.status >= 300).map(c => c.status)),
  server_errors: serverErrors.length,
  server_error_samples: serverErrors.slice(0, 5).map(c => ({ phase: c.phase, label: c.label, status: c.status })),
  phase_errors: phaseErrors, notes,
  config: { MB_USERS: USERS, MB_RACE_PAIRS: RACE_PAIRS, MB_DOCTOR_PAIRS: doctorPairs, MB_RACE_STAY_NIGHTS: RACE_LEN, MB_WAVE_CROSS_PCT: CROSS_PCT, MB_FULL_EXTRA: EXTRA, MB_SLOTS: WAVE_SLOTS, MB_READ_SECONDS: READ_SECONDS },
};
writeFileSync(out + '/multi-summary.json', JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
