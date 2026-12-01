// "Core replica failover": while steady read + idempotent write traffic runs against peak mode (2 Core replicas),
// run.sh stops one Core replica abruptly (docker stop -t 0) and writes its timestamp to failover.killed.
// Measures the actual 5xx/transport error window under proxy_next_upstream off (Docker DNS TTL = 10 s), checks that
// the final 10 s on the single surviving Core replica has 0 errors, and verifies that retrying failed writes with the
// same Idempotency-Key produces 0 duplicate bookings.
//   node failover-rush.mjs http://127.0.0.1:8080 /out
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const [base, out] = process.argv.slice(2);
if (!base || !out) { console.error('Usage: node failover-rush.mjs BASE_URL OUT_DIR'); process.exit(2); }
const env = (name, fallback) => Number(process.env[name] ?? fallback);
const DURATION_S = env('FAILOVER_SECONDS', 30);
const CONCURRENCY = env('FAILOVER_CONCURRENCY', 8);
const PETS = env('FAILOVER_PETS', 24);
const run = Date.now().toString(36), password = 'Fail-' + randomUUID();
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

async function req(method, path, { token, body, key } = {}) {
  const t0 = Date.now();
  let status = 0, json;
  try {
    const res = await fetch(base + '/api' + path, {
      method,
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12000),
    });
    status = res.status;
    try { json = await res.json(); } catch { json = undefined; }
  } catch { status = 0; }
  return { status, json, at: t0, ms: Date.now() - t0 };
}

// Setup: one owner with PETS pets (for non-overlapping hotel writes on far-future dates).
const reg = await req('POST', '/auth/owner/register', {
  body: { email: `failover-${run}@example.test`, password, confirmPassword: password, fullName: 'Failover Probe' },
  key: randomUUID(),
});
if (reg.status !== 201) throw new Error('register ' + reg.status);
const token = reg.json.token;
const pets = [];
for (let i = 0; i < PETS; i++) {
  const pet = await req('POST', '/pets', {
    token, key: randomUUID(), body: { name: `Pet ${i}`, species: i % 2 ? 'cat' : 'dog' },
  });
  if (pet.status !== 201) throw new Error('pet ' + pet.status);
  pets.push(pet.json.pet.id);
}

const events = [];
const writeKeys = new Map(); // logicalId -> { key, petId, checkIn, checkOut, status, bookingId, retried }
let nextWriteSeq = 0;
const startAt = Date.now();
const endAt = startAt + DURATION_S * 1000;
const readyPath = out + '/failover.ready';
const killedPath = out + '/failover.killed';
writeFileSync(readyPath, String(startAt));

const sleep = ms => new Promise(ok => setTimeout(ok, ms));

// Read workers + one dedicated idempotent-write worker (which retries the same Idempotency-Key on 5xx/transport error).
const workers = Array.from({ length: Math.max(1, CONCURRENCY - 1) }, (_, idx) => (async () => {
  let n = 0;
  while (Date.now() < endAt) {
    const path = (n++ + idx) % 2 === 0 ? '/pets?pageSize=5' : '/appointments?pageSize=5';
    const r = await req('GET', path, { token });
    events.push({ kind: 'read', at: r.at, status: r.status, ms: r.ms });
    await sleep(40);
  }
})());

workers.push((async () => {
  let pending = null;
  while (Date.now() < endAt) {
    if (!pending) {
      const seq = nextWriteSeq++;
      const petId = pets[seq % pets.length];
      const dayOffset = Math.floor(seq / pets.length) * 3;
      const checkIn = addDays('2028-06-01', dayOffset);
      const checkOut = addDays(checkIn, 1);
      pending = { seq, key: randomUUID(), petId, checkIn, checkOut, retried: 0 };
      writeKeys.set(seq, pending);
    }
    const r = await req('POST', '/hotel-bookings', {
      token, key: pending.key,
      body: { petId: pending.petId, checkIn: pending.checkIn, checkOut: pending.checkOut, roomType: 'standard', serviceKeys: [] },
    });
    events.push({ kind: 'write', at: r.at, status: r.status, ms: r.ms, seq: pending.seq });
    if (r.status === 200 || r.status === 201) {
      pending.status = r.status;
      pending.bookingId = r.json?.booking?.id ?? null;
      pending = null;
    } else if (r.status === 0 || r.status >= 500) {
      pending.retried++;
      await sleep(250);
    } else {
      pending.status = r.status;
      pending = null;
    }
    await sleep(120);
  }
  // If a write was still retrying when the loop ended, give it one final replay attempt after recovery.
  if (pending) {
    const r = await req('POST', '/hotel-bookings', {
      token, key: pending.key,
      body: { petId: pending.petId, checkIn: pending.checkIn, checkOut: pending.checkOut, roomType: 'standard', serviceKeys: [] },
    });
    if (r.status === 200 || r.status === 201) {
      pending.status = r.status;
      pending.bookingId = r.json?.booking?.id ?? null;
    }
  }
})());

await Promise.all(workers);

const killedAt = existsSync(killedPath) ? Number(readFileSync(killedPath, 'utf8').trim()) : null;
const isErr = e => e.status === 0 || e.status >= 500;
const before = killedAt ? events.filter(e => e.at < killedAt) : events;
const after = killedAt ? events.filter(e => e.at >= killedAt) : [];
const afterErrs = after.filter(isErr);
const lastErrAt = afterErrs.length ? Math.max(...afterErrs.map(e => e.at)) : null;
const recoverySeconds = killedAt && lastErrAt ? Math.round(((lastErrAt - killedAt) / 1000) * 10) / 10 : 0;
const tailStart = endAt - 10000;
const tail = events.filter(e => e.at >= tailStart);
const writes = [...writeKeys.values()];
const succeededWrites = writes.filter(w => w.status === 200 || w.status === 201);
const retriedWrites = writes.filter(w => w.retried > 0);
const uniqueIds = new Set(succeededWrites.map(w => w.bookingId).filter(Boolean));

const summary = {
  run,
  duration_seconds: DURATION_S,
  killed_at: killedAt,
  before_kill: { requests: before.length, errors: before.filter(isErr).length },
  after_kill: {
    requests: after.length,
    errors: afterErrs.length,
    status_counts: after.reduce((m, e) => ((m[e.status] = (m[e.status] ?? 0) + 1), m), {}),
    recovery_seconds: recoverySeconds,
  },
  tail_10s: { requests: tail.length, errors: tail.filter(isErr).length },
  writes: {
    attempted: writes.length,
    succeeded: succeededWrites.length,
    unique_booking_ids: uniqueIds.size,
    retried_after_5xx: retriedWrites.length,
    client_duplicate_ids: succeededWrites.length - uniqueIds.size,
  },
};
writeFileSync(out + '/failover-summary.json', JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
