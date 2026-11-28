import { randomBytes } from 'node:crypto';
import { readFileSync, appendFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepareNotifications } from './prepare-notifications.mjs';

export const phase2Keys = ['CLINIC_POSTGRES_PASSWORD', 'CORE_DIRECTORY_TOKEN',
  'CORE_BILLING_EVIDENCE_TOKEN', 'CLINIC_BILLING_TOKEN',
  'RATE_LIMIT_KEY_SECRET', 'OBSERVABILITY_TOKEN'];
export function preparePhase2(path) {
  const env = parseEnv(readFileSync(path, 'utf8'));
  const present = phase2Keys.filter(name => Object.hasOwn(env, name));
  if (present.length && (present.length !== phase2Keys.length || present.some(name => !/^[a-f0-9]{64}$/.test(env[name])))) {
    throw new Error('PARTIAL_OR_INVALID_PHASE2_CONFIGURATION: review existing keys; nothing was changed.');
  }
  if (present.length && new Set(phase2Keys.map(name => env[name])).size !== phase2Keys.length) {
    throw new Error('DISTINCT_PHASE2_CREDENTIALS_REQUIRED');
  }
  // Validate the new group before the compatibility helper can append anything.
  assertCoreRuntime(env);
  const changed = prepareNotifications(path);
  const blob = prepareBlob(path);
  const core = prepareCoreRuntime(path);
  if (present.length) return changed || blob || core;
  appendFileSync(path, '\n# Strict three-service local configuration; keep private.\n' +
    phase2Keys.map(name => `${name}='${randomBytes(32).toString('hex')}'`).join('\n') + '\n');
  return true;
}
// AQ-09 medical image bucket credentials: own group, so existing configurations gain it on rerun.
export function prepareBlob(path) {
  const env = parseEnv(readFileSync(path, 'utf8')), names = ['BLOB_ACCESS_KEY', 'BLOB_SECRET_KEY'];
  const present = names.filter(name => Object.hasOwn(env, name));
  if (present.length === names.length) return false;
  if (present.length) throw new Error('PARTIAL_BLOB_CONFIGURATION: review existing keys; nothing was changed.');
  appendFileSync(path, `
# Medical image bucket (AQ-09); keep private.
BLOB_ACCESS_KEY='clinic${randomBytes(8).toString('hex')}'
BLOB_SECRET_KEY='${randomBytes(32).toString('hex')}'
`);
  return true;
}
// Least-privilege Core runtime role (core_app): own group so existing configurations gain it on rerun. The value is
// embedded in a URL and a PGOPTIONS word, so it must be URL-safe; an existing one is never rotated or rewritten.
export const coreRuntimeKey = 'CORE_RUNTIME_DB_PASSWORD';
function assertCoreRuntime(env) {
  if (!Object.hasOwn(env, coreRuntimeKey)) return false;
  if (!/^[A-Za-z0-9_-]{32,}$/.test(env[coreRuntimeKey])) throw new Error('PARTIAL_OR_INVALID_CORE_RUNTIME_CONFIGURATION: ' + coreRuntimeKey + ' must be 32+ URL-safe characters (A-Z a-z 0-9 _ -); nothing was changed.');
  return true;
}
export function prepareCoreRuntime(path) {
  if (assertCoreRuntime(parseEnv(readFileSync(path, 'utf8')))) return false;
  appendFileSync(path, `
# Least-privilege Core runtime database role (core_app); keep private.
${coreRuntimeKey}='${randomBytes(32).toString('hex')}'
`);
  return true;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length > 3) throw new Error('Usage: node tools/docker/prepare-phase2.mjs [private-env-file]');
    console.log(preparePhase2(resolve(process.argv[2] || '.env.docker'))
      ? 'Phase 2 configuration appended; existing credentials preserved.' : 'Configuration already present; nothing changed.');
  } catch (error) { console.error(error.code === 'ENOENT' ? 'Private env file missing.' : error.message); process.exitCode = 1; }
}
