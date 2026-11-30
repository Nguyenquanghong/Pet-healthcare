import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderRolesSql, roleFiles } from './db-roles.mjs';
import { runtimeGrantStatements } from '../phase2/p7-cutover.mjs';

const lf = text => text.replaceAll('\r\n', '\n');
const committed = kind => lf(readFileSync(resolve(roleFiles[kind].file), 'utf8'));

test('the committed Core role script is exactly what the generator renders (regenerate with node tools/docker/db-roles.mjs)', () => {
  assert.equal(committed('core'), renderRolesSql('core'));
});

test('the table grants are the P7 runtime grants, unchanged', () => {
  const sql = renderRolesSql('core');
  for (const statement of runtimeGrantStatements('core', '"core_app"', true, 'public')) assert.ok(sql.includes(statement + ';\n'), statement);
  assert.ok(sql.includes('GRANT USAGE,SELECT ON SEQUENCE public.invoice_transfer_code_seq TO "core_app"'));
});

// M1 multi-branch: Core reads and writes branches (an admin adds one with its room capacities), while the legacy
// clinical tables stay out of every grant, so core_app still gets 42501 on public.appointments.
test('core_app reads and writes branches but gets no grant on the legacy clinical tables', () => {
  const grants = renderRolesSql('core').split('\n').filter(line => line.startsWith('GRANT ') && line.includes('"core_app"'));
  const on = verb => grants.filter(line => line.startsWith('GRANT ' + verb + ' ON ')).join('\n');
  assert.ok(on('SELECT').includes('public."branches"'), 'SELECT on branches');
  assert.ok(on('INSERT,UPDATE,DELETE').includes('public."branches"'), 'write on branches');
  for (const table of ['appointments', 'medical_records', 'medical_images', 'notifications'])
    assert.ok(!grants.some(line => line.includes('public."' + table + '"')), 'no grant on legacy ' + table);
});

test('the legacy guard precedes every change, uses the same error codes, and the script stays psql-meta-command free', () => {
  const sql = renderRolesSql('core'), at = text => { const i = sql.indexOf(text); assert.ok(i >= 0, text); return i; };
  assert.ok(at('LOCAL_NOTIFICATION_MIGRATION_REQUIRED') < at('LOCAL_CLINIC_MIGRATION_REQUIRED'));
  assert.ok(at('LOCAL_CLINIC_MIGRATION_REQUIRED') < at('CREATE ROLE'));
  assert.ok(at('CREATE ROLE') < at('REVOKE ALL ON ALL TABLES'));
  for (const table of ['notifications', 'appointments', 'medical_records', 'medical_images', 'booking_status_events']) assert.ok(sql.slice(0, at('CREATE ROLE')).includes('public."' + table + '"'), table);
  assert.doesNotMatch(sql, /^\s*[\\]/m);
});

test('the password only ever comes from the session setting, never from the file', () => {
  const sql = renderRolesSql('core');
  assert.match(sql, /current_setting\('app\.pw', true\)/);
  assert.match(sql, /PASSWORD %L', pw\)/);
  assert.doesNotMatch(sql, /PASSWORD\s+'/);
  assert.match(sql, /NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT/);
});

test('only the Core role is defined here', () => {
  assert.deepEqual(Object.keys(roleFiles), ['core']);
  for (const kind of ['clinic', 'notification', 'legacy']) assert.throws(() => renderRolesSql(kind), /DB_ROLES_UNSUPPORTED_KIND/);
});
