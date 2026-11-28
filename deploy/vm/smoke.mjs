// Checks a VM demo stack from outside, the way a browser reaches it (Node 18+, no dependencies):
//   node deploy/vm/smoke.mjs http://203.0.113.10              read-only: pages, hidden paths, staff login, lists
//   node deploy/vm/smoke.mjs http://203.0.113.10 --image      also uploads a 1x1 PNG to a seeded pet, downloads it
//                                                             through its presigned URL, then deletes it again
// Staff account: SMOKE_USERNAME (default dev_admin) and SMOKE_PASSWORD (the dev-seed password; required for login).
// --image leaves a tombstone row and a deletion-log entry in Clinic (the image itself is deleted); use it on a demo
// stack only, never on data somebody else keeps.
const [base, ...flags] = process.argv.slice(2);
if (!base || !/^https?:\/\/[^/]+$/.test(base) || flags.some(f => f !== '--image')) {
  console.error('Usage: node deploy/vm/smoke.mjs http://HOST[:PORT] [--image]');
  process.exit(2);
}
const withImage = flags.includes('--image');
let failed = 0;
const report = (ok, what, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? ' (' + detail + ')' : ''}`);
};
const call = async (path, { method = 'GET', token, body, raw } = {}) => {
  const res = await fetch(raw ? path : base + path, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const buffer = Buffer.from(await res.arrayBuffer());
  let json;
  try { json = JSON.parse(buffer.toString('utf8')); } catch { json = undefined; }
  return { status: res.status, json, buffer, type: res.headers.get('content-type') ?? '' };
};
const expect = async (path, status, what, options) => {
  const res = await call(path, options);
  report(res.status === status, what, `${path} -> ${res.status}`);
  return res;
};

const home = await expect('/', 200, 'web app');
report(home.type.includes('text/html'), 'web app is HTML', home.type);
await expect('/api/health', 200, 'Core health through the gateway');
for (const path of ['/health/ready', '/internal/directory', '/metrics']) await expect(path, 404, 'hidden from outside');

const password = process.env.SMOKE_PASSWORD;
if (!password) {
  console.log('skip login and lists: set SMOKE_PASSWORD (the dev-seed password) to check them');
} else {
  const login = await expect('/api/auth/admin/login', 200, 'staff login', {
    method: 'POST', body: { username: process.env.SMOKE_USERNAME ?? 'dev_admin', password },
  });
  const token = login.json?.token;
  if (token) {
    const pets = await expect('/api/pets?pageSize=5', 200, 'pets (Core)', { token });
    await expect('/api/appointments?pageSize=5', 200, 'appointments (Clinic)', { token });
    await expect('/api/notifications?pageSize=5', 200, 'notifications (Notification)', { token });
    report((pets.json?.pagination?.total ?? 0) > 0, 'demo data present', `pets=${pets.json?.pagination?.total ?? 0}`);
    const pet = pets.json?.items?.[0];
    if (withImage && pet) {
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
      const created = await expect('/api/medical-records/images', 201, 'image upload (Clinic -> bucket)', {
        method: 'POST', token, body: { petId: pet.id, title: 'Smoke check (deleted again)', imageUrl: 'data:image/png;base64,' + png.toString('base64'), mimeType: 'image/png' },
      });
      const image = created.json?.image;
      const list = await expect(`/api/medical-records/images?petId=${encodeURIComponent(pet.id)}`, 200, 'image list', { token });
      const url = list.json?.items?.find(item => item.id === image?.id)?.url;
      const signed = typeof url === 'string' ? new URL(url) : undefined;
      report(signed?.hostname === new URL(base).hostname && signed.pathname.startsWith('/medical-images/'), 'presigned URL points at this host', signed ? signed.origin + '/medical-images/...' : 'no url');
      if (url) {
        await expect(signed.origin + '/medical-images/', 403, 'bucket refuses anonymous listing', { raw: true });
        await expect(signed.origin + '/', 404, 'image endpoint serves nothing else', { raw: true });
        const download = await call(url, { raw: true });
        report(download.status === 200 && download.buffer.equals(png), 'presigned download returns the same bytes', `status ${download.status}`);
        const tampered = await call(url.replace(/X-Amz-Signature=([0-9a-f])/, (_, c) => 'X-Amz-Signature=' + (c === '0' ? '1' : '0')), { raw: true });
        report(tampered.status === 403, 'tampered signature refused', `status ${tampered.status}`);
        const put = await call(url, { raw: true, method: 'PUT' });
        report(put.status === 403, 'write through the public route refused', `status ${put.status}`);
      }
      if (image?.id) await expect(`/api/medical-records/images/${image.id}`, 204, 'image deleted again', { method: 'DELETE', token });
    } else if (withImage) {
      report(false, 'image check needs at least one pet (run deploy/vm/seed.sh)');
    }
  }
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exitCode = failed ? 1 : 0;
