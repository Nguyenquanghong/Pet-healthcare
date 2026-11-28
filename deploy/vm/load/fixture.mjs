// Load fixture through the public API (Node 18+, no dependencies), for the load project only:
//   node fixture.mjs http://127.0.0.1:8080 800 /out/fixture.json
// Per owner, the PCN shape (benchmarks/phase2/kaggle/pcn_dataset.mjs) through the real write paths instead of direct
// database rows: self-registration (token), one dog with its QR enabled, one existing visit on its own 30-minute slot
// and one one-night hotel stay (10 per night, the standard room count). No medical record or invoice: those need staff flows; PCN reads of
// them therefore return empty pages. Accounts are named "Load owner N" so nobody mistakes them for demo data.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const [base, countArg, out] = process.argv.slice(2);
const count = Number(countArg);
if (!base || !Number.isInteger(count) || count < 1 || count > 3000 || !out) {
  console.error('Usage: node fixture.mjs BASE_URL COUNT OUT_JSON');
  process.exit(2);
}
const run = Date.now().toString(36);
const password = 'Load-' + randomUUID();
const vnToday = new Date(Date.now() + 7 * 3600e3);
const isoDay = days => new Date(Date.UTC(vnToday.getUTCFullYear(), vnToday.getUTCMonth(), vnToday.getUTCDate() + days)).toISOString().slice(0, 10);

async function call(method, path, { token, body } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(base + '/api' + path, {
      method,
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...(method === 'POST' ? { 'Idempotency-Key': randomUUID() } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    if ((res.status === 503 || res.status === 429) && attempt < 5) { await new Promise(ok => setTimeout(ok, 1000 * (attempt + 1))); continue; }
    if (res.status >= 300) throw new Error(`${method} ${path}: HTTP ${res.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
}

async function owner(i) {
  const email = `load-${run}-${i}@example.test`;
  const { token } = await call('POST', '/auth/owner/register', { body: { email, password, confirmPassword: password, fullName: `Load owner ${i}` } });
  const { pet } = await call('POST', '/pets', { token, body: { name: `Load pet ${i}`, species: 'dog', qrEnabled: true } });
  // Existing visit: day 2098-01-01 + i/19, slot 08:00 + 30 min * (i % 19); the load itself books from 2099 on.
  const minutes = 480 + 30 * (i % 19), day = new Date(Date.UTC(2098, 0, 1 + Math.floor(i / 19))).toISOString().slice(0, 10);
  await call('POST', '/appointments', { token, body: { petId: pet.id, type: 'general_checkup', serviceName: 'Khám định kỳ', date: day, time: `${String(minutes / 60 | 0).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}` } });
  const night = 30 + Math.floor(i / 10);
  await call('POST', '/hotel-bookings', { token, body: { petId: pet.id, checkIn: isoDay(night), checkOut: isoDay(night + 1), roomType: 'standard', serviceKeys: [] } });
  if (!pet.qrToken) throw new Error('pet without qrToken');
  return { email, token, petId: pet.id, qrToken: pet.qrToken };
}

const users = new Array(count), started = Date.now();
let next = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (next < count) { const i = next++; users[i] = await owner(i); if ((i + 1) % 100 === 0) console.log(`fixture ${i + 1}/${count}`); }
}));
writeFileSync(out, JSON.stringify({ run, created: new Date().toISOString(), seconds: (Date.now() - started) / 1000, users }));
console.log(`fixture: ${count} owners in ${((Date.now() - started) / 1000).toFixed(0)} s -> ${out}`);
