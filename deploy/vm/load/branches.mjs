// Branch fixture for the branch-scaling runs (Node 18+, no dependencies), for the load project only:
//   MB_PASSWORD=... node branches.mjs http://127.0.0.1:8080 4 /out/branches.json
// Logs in as the load admin (created by `multi-branch-rush.mjs --admin-sql`), creates the branches cn2..cnN that are
// missing (POST /branches), and checks that every branch main..cnN is active and has the same exam places per slot as
// main (no per-branch override: the default of the exam group). Writes the list and capacities to OUT_JSON.
import { writeFileSync } from 'node:fs';

const [base, countArg, out] = process.argv.slice(2);
const count = Number(countArg);
if (!base || !Number.isInteger(count) || count < 1 || count > 16 || !out) {
  console.error('Usage: MB_PASSWORD=... node branches.mjs BASE_URL N(1-16) OUT_JSON');
  process.exit(2);
}
const ADMIN_USER = process.env.MB_ADMIN_USERNAME || 'mb_admin';
const ids = ['main', ...Array.from({ length: count - 1 }, (_, k) => `cn${k + 2}`)];

async function call(method, path, { token, body } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(base + '/api' + path, {
      method,
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(method === 'POST' ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    if ((res.status === 503 || res.status === 429) && attempt < 5) { await new Promise(ok => setTimeout(ok, 1000 * (attempt + 1))); continue; }
    let json; try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, json, text };
  }
}
const must = (r, what) => { if (r.status >= 300) { console.error(`${what}: HTTP ${r.status} ${r.text.slice(0, 200)}`); process.exit(1); } return r.json; };

const login = must(await call('POST', '/auth/admin/login', { body: { username: ADMIN_USER, password: process.env.MB_PASSWORD ?? '' } }), `admin login (${ADMIN_USER})`);
const token = login.token;
const existing = (must(await call('GET', '/branches?includeInactive=true', { token }), 'read branches').items ?? []).map(b => b.id);
const created = [];
for (const id of ids.filter(id => !existing.includes(id))) {
  if (id === 'main') { console.error('branch main is missing; apply the Core migrations'); process.exit(1); }
  const r = await call('POST', '/branches', { token, body: { id, code: id.toUpperCase(), name: `Nippon Pet Care — ${id}`, address: 'Chi nhánh tải thử', openingHours: '08:00 - 20:00' } });
  if (r.status !== 201 && r.status !== 409) must(r, `create branch ${id}`);
  created.push(id);
}
const after = must(await call('GET', '/branches?includeInactive=true', { token }), 'read branches').items ?? [];
const exam = {};
for (const id of ids) {
  const b = after.find(x => x.id === id);
  if (!b) { console.error(`branch ${id} is missing after creation`); process.exit(1); }
  if (b.isActive === false) { console.error(`branch ${id} is inactive`); process.exit(1); }
  const caps = must(await call('GET', `/appointments/capacity?branchId=${id}`, { token }), `exam capacity ${id}`);
  exam[id] = (caps.items ?? []).find(i => i.resourceGroup === 'exam')?.capacity;
}
const alike = ids.every(id => exam[id] === exam.main);
writeFileSync(out, JSON.stringify({ branches: ids, created, exam_places_per_slot: exam, alike }, null, 1));
console.log(`branches: ${ids.join(',')} (created ${created.length}), exam places per slot ${JSON.stringify(exam)}`);
if (!alike) { console.error('exam capacity differs between branches'); process.exit(1); }
