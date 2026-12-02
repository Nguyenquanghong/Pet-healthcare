import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const bash = process.env.BASH_BINARY ?? (process.platform === 'win32' && existsSync('C:/Program Files/Git/bin/bash.exe') ? 'C:/Program Files/Git/bin/bash.exe' : 'bash');
const fullUp = 'up --build -d --wait --wait-timeout 900';
const gatewayRestart = 'restart --no-deps clinic-gateway';
const gatewayWait = 'up -d --no-deps --no-recreate --wait --wait-timeout 90 clinic-gateway';
const frontendRestart = 'restart --no-deps frontend';
const frontendWait = 'up -d --no-deps --no-recreate --wait --wait-timeout 90 frontend';
const refresh = [gatewayRestart, gatewayWait, frontendRestart, frontendWait];
const fingerprint = (core, clinic) => 'api\n' + core.split('\n').sort().join('\n') + '\nclinic-api\n' + clinic.split('\n').sort().join('\n') + '\n';

function fixture(t, before) {
  const parent = resolve(root, 'test-results');
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, 'vm-resize-'));
  const state = join(directory, 'upstreams.txt');
  if (before !== undefined) writeFileSync(state, before);
  t.after(() => {
    const rel = relative(parent, resolve(directory));
    assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel) && rel.startsWith('vm-resize-'));
    rmSync(directory, { recursive: true, force: true });
  });
  return state;
}

// All Docker/Compose operations are shell functions. The test runs the shipped
// helper through Bash and only writes its private state in a throwaway directory.
function run(state, values = {}) {
  const input = [
    'set -euo pipefail',
    '. tools/docker/demo-resize.sh',
    'mock_started=0',
    'mock_refreshed=0',
    'docker() { echo "real Docker must never run" >&2; return 99; }',
    'compose() {',
    '  printf "CALL %s\\n" "$*" >&2',
    '  if [ "$*" = "${MOCK_FAIL-}" ]; then return 44; fi',
    '  if [ "$*" = "up --build -d --wait --wait-timeout 900" ]; then mock_started=1; return 0; fi',
    '  if [ "$1" = ps ]; then',
    '    [ "$mock_started" = 1 ] || return 45',
    '    case "$3" in',
    '      api) if [ "$mock_refreshed" = 1 ]; then printf "%s\\n" "${MOCK_CONFIRMED_CORE-${MOCK_CORE-core-1}}"; else printf "%s\\n" "${MOCK_CORE-core-1}"; fi ;;',
    '      clinic-api) printf "%s\\n" "${MOCK_CLINIC-clinic-1}" ;;',
    '      *) return 46 ;;',
    '    esac',
    '    return 0',
    '  fi',
    '  if [ "$1" = restart ] && [ "$3" = frontend ]; then mock_refreshed=1; fi',
    '  case "$1" in restart|up) return 0 ;; *) return 47 ;; esac',
    '}',
    'demo_apply_update "$RESIZE_STATE"',
  ].join('\n') + '\n';
  const result = spawnSync(bash, ['--noprofile', '--norc', '-s'], {
    cwd: root,
    input,
    encoding: 'utf8',
    env: { ...process.env, MSYS_NO_PATHCONV: '1', RESIZE_STATE: state.replaceAll('\\', '/'), ...values },
  });
  assert.ifError(result.error);
  return { ...result, calls: result.stderr.split(/\r?\n/).filter(line => line.startsWith('CALL ')).map(line => line.slice(5)) };
}

test('peak -> small waits for the new stack, Clinic gateway and frontend in order', t => {
  const state = fixture(t, fingerprint('core-1\ncore-2', 'clinic-1\nclinic-2'));
  const r = run(state);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, [fullUp, 'ps -q api', 'ps -q clinic-api', ...refresh, 'ps -q api', 'ps -q clinic-api']);
  assert.equal(readFileSync(state, 'utf8'), fingerprint('core-1', 'clinic-1'));
});

test('small -> peak refreshes both pools and records all new replicas', t => {
  const state = fixture(t, fingerprint('core-1', 'clinic-1'));
  const r = run(state, { MOCK_CORE: 'core-2\ncore-1', MOCK_CLINIC: 'clinic-2\nclinic-1' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls.slice(3, 7), refresh);
  assert.equal(readFileSync(state, 'utf8'), fingerprint('core-1\ncore-2', 'clinic-1\nclinic-2'));
});

test('recreated containers refresh even when replica counts are unchanged', t => {
  const state = fixture(t, fingerprint('old-core', 'old-clinic'));
  const r = run(state);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.calls.includes(gatewayRestart));
  assert.ok(r.calls.includes(frontendRestart));
});

test('first install or an upgrade without saved membership refreshes before recording success', t => {
  const state = fixture(t);
  const r = run(state);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls.slice(3, 7), refresh);
  assert.ok(existsSync(state));
});

test('an unchanged pool, including reordered ps output, avoids an unnecessary proxy restart', t => {
  const before = fingerprint('core-1\ncore-2', 'clinic-1\nclinic-2'), state = fixture(t, before);
  const r = run(state, { MOCK_CORE: 'core-2\ncore-1', MOCK_CLINIC: 'clinic-2\nclinic-1' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, [fullUp, 'ps -q api', 'ps -q clinic-api']);
  assert.equal(readFileSync(state, 'utf8'), before);
});

test('a failed Clinic health gate leaves frontend untouched and retries refresh on the next install', t => {
  const before = fingerprint('old-core', 'old-clinic'), state = fixture(t, before);
  const failed = run(state, { MOCK_FAIL: gatewayWait });
  assert.equal(failed.status, 44);
  assert.ok(!failed.calls.includes(frontendRestart));
  assert.equal(readFileSync(state, 'utf8'), before);
  const retry = run(state);
  assert.equal(retry.status, 0, retry.stderr);
  assert.ok(retry.calls.includes(gatewayRestart));
  assert.ok(retry.calls.includes(frontendRestart));
});

test('a failed frontend health gate cannot advance the saved membership', t => {
  const before = fingerprint('old-core', 'old-clinic'), state = fixture(t, before);
  const failed = run(state, { MOCK_FAIL: frontendWait });
  assert.equal(failed.status, 44);
  assert.equal(readFileSync(state, 'utf8'), before);
});

test('an upstream startup failure prevents all proxy refresh commands', t => {
  const before = fingerprint('old-core', 'old-clinic'), state = fixture(t, before);
  const r = run(state, { MOCK_FAIL: fullUp });
  assert.equal(r.status, 44);
  assert.deepEqual(r.calls, [fullUp]);
  assert.equal(readFileSync(state, 'utf8'), before);
});

test('a missing Core or Clinic after up --wait fails without replacing saved state', t => {
  for (const key of ['MOCK_CORE', 'MOCK_CLINIC']) {
    const before = fingerprint('old-core', 'old-clinic'), state = fixture(t, before);
    const r = run(state, { [key]: '' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no running container/);
    assert.ok(!r.calls.includes(gatewayRestart));
    assert.equal(readFileSync(state, 'utf8'), before);
  }
});

test('a pool changing during refresh is rejected instead of recorded as healthy', t => {
  const before = fingerprint('old-core', 'old-clinic'), state = fixture(t, before);
  const r = run(state, { MOCK_CONFIRMED_CORE: 'replacement-core' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /changed during proxy refresh/);
  assert.equal(readFileSync(state, 'utf8'), before);
});

test('install uses the controller before public checks; the proxy failure policy stays unchanged', () => {
  const install = readFileSync(join(root, 'deploy/vm/install.sh'), 'utf8');
  assert.match(install, /\. tools\/docker\/demo-resize\.sh/);
  const update = install.indexOf('demo_apply_update "$PWD/.vm-private/demo-upstreams-$PROJECT.txt"');
  assert.ok(update > 0 && update < install.indexOf('check 200 "$BASE/"'));
  const gateway = readFileSync(join(root, 'deploy/vm/clinic-gateway.conf'), 'utf8');
  assert.match(gateway, /server clinic-api:5101 resolve max_fails=0;/);
  assert.match(gateway, /proxy_next_upstream error timeout;/);
  assert.doesNotMatch(gateway, /proxy_next_upstream[^;]*(?:http_503|non_idempotent)/);
  for (const name of ['frontend.conf.template', 'frontend-tls.conf.template']) {
    assert.match(readFileSync(join(root, 'deploy/vm', name), 'utf8'), /proxy_next_upstream off;/);
  }
});

test('installer and the resize helper pass Bash syntax checks', () => {
  for (const file of ['deploy/vm/install.sh', 'tools/docker/demo-resize.sh']) {
    const r = spawnSync(bash, ['--noprofile', '--norc', '-n', file], { cwd: root, encoding: 'utf8' });
    assert.ifError(r.error);
    assert.equal(r.status, 0, r.stderr);
  }
});
