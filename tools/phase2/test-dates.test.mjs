import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { vietnamDateOffsets } from './test-dates.mjs';

test('one fixture keeps the same nights when the live clock crosses Vietnam midnight', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T16:59:59.999Z') });
  const at = vietnamDateOffsets();
  assert.equal(at(1), '2027-01-01');
  t.mock.timers.tick(2);
  assert.equal(vietnamDateOffsets()(1), '2027-01-02', 'a new fixture sees the new business day');
  assert.equal(at(1), '2027-01-01', 'the existing fixture retains its original day');
  assert.equal(at(3), '2027-01-03');
  assert.equal((Date.parse(at(3)) - Date.parse(at(1))) / 86_400_000, 2);
});

for (const tz of ['UTC', 'Asia/Ho_Chi_Minh', 'America/Los_Angeles']) {
  test(`Vietnam fixture dates keep leap/month/year boundaries under ${tz}`, () => {
    const moduleUrl = new URL('./test-dates.mjs', import.meta.url).href;
    const script = `import assert from 'node:assert/strict';
      import { vietnamDateOffsets } from ${JSON.stringify(moduleUrl)};
      for (const [instant, today, tomorrow] of [
        ['2026-12-31T16:59:59.999Z', '2026-12-31', '2027-01-01'],
        ['2026-12-31T17:00:00Z', '2027-01-01', '2027-01-02'],
        ['2028-02-28T17:00:00Z', '2028-02-29', '2028-03-01'],
        ['2026-04-30T17:00:00Z', '2026-05-01', '2026-05-02'],
      ]) {
        const at = vietnamDateOffsets(Date.parse(instant));
        assert.equal(at(0), today); assert.equal(at(1), tomorrow);
      }`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, TZ: tz }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  });
}
