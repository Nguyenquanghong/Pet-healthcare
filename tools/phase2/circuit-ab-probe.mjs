// Controlled component experiments. Real product breaker/proxy; fake downstream,
// fake clock, scaled timeout. These are correctness probes, NOT web latency results.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import express from 'express';
import { CircuitBreaker } from '../../packages/runtime/dist/index.js';
import { serviceProxy } from '../../backend/dist/src/gateway/serviceProxy.js';

const results = [];
const record = (name, pass, details = {}) => results.push({ name, pass, ...details });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
let now = 0;
const make = name => new CircuitBreaker(name, 1, 500, () => now, () => {});
const fail = async () => { throw new Error('dependency-down'); };
const ok = async () => 'ok';
const old = deferred(), b = make('late-success');
const pending = b.run(() => old.promise);
await b.run(fail).catch(() => {});
old.resolve('old-result'); await pending;
record('late_success_preserves_open', b.state === 'open', { observed: b.state });

now = 0;
const c = make('late-timeout'), late = deferred();
const pendingFailure = c.run(() => late.promise).catch(() => {});
await c.run(fail).catch(() => {});
now = 250; late.reject(new Error('old-timeout')); await pendingFailure;
now = 500;
const recovered = await c.run(ok).catch(() => 'rejected');
record('late_failure_does_not_extend_window', recovered === 'ok', { observed: recovered });

now = 0;
const d = make('half-open-owner'), delayed = deferred();
const delayedResult = d.run(() => delayed.promise);
await d.run(fail).catch(() => {});
now = 500;
const trial = deferred(), probe = d.run(() => trial.promise);
delayed.resolve('old'); await delayedResult;
let extra = 0;
await d.run(async () => { extra++; }).catch(() => {});
record('old_success_cannot_bypass_half_open_probe', extra === 0, { extraCalls: extra });
trial.resolve('healthy'); await probe;

const listen = async server => {
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return new URL('http://127.0.0.1:' + server.address().port);
};
const close = async server => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
let status = 200, downstreamCalls = 0, hang = false;
const downstream = createServer((_req, res) => {
  downstreamCalls++;
  if (hang) return;
  res.writeHead(status, { 'content-type': 'application/json' }); res.end('{"ok":true}');
});
const origin = await listen(downstream), app = express();
const clinic = new CircuitBreaker('clinic-gateway', 5, 500, () => now, () => {});
const notification = new CircuitBreaker('notification-gateway', 5, 500, () => now, () => {});
for (const [name, prefix, breaker] of [['clinic', '/api/appointments', clinic], ['notification', '/api/notifications', notification]]) {
  app.use(prefix, serviceProxy({ name, origin, prefixes: [prefix], timeoutMs: 100,
    forwardRequestHeaders: [], forwardResponseHeaders: [], unavailableMessage: 'Unavailable', notFoundMessage: 'Not found' }, breaker));
}
const gateway = createServer(app), address = await listen(gateway);
const request = async path => {
  const start = performance.now();
  const response = await fetch(new URL(path, address), { signal: AbortSignal.timeout(2000) });
  await response.text();
  return { status: response.status, ms: performance.now() - start };
};
try {
  now = 0; status = 403;
  for (let i = 0; i < 8; i++) await request('/api/appointments');
  record('business_403_keeps_circuit_closed', clinic.state === 'closed');
  status = 503;
  for (let i = 0; i < 5; i++) await request('/api/appointments');
  const calls = downstreamCalls, rejected = await request('/api/appointments');
  record('open_rejects_without_downstream_call', rejected.status === 503 && calls === downstreamCalls,
    { rejectedLatencyMs: rejected.ms });
  status = 200;
  const independent = await request('/api/notifications');
  record('notification_is_independent_of_clinic_breaker', independent.status === 200 && notification.state === 'closed');
  now = 500;
  const recovery = await request('/api/appointments');
  record('successful_probe_recovers_gateway', recovery.status === 200 && clinic.state === 'closed');
  hang = true;
  const timeout = await request('/api/appointments');
  record('hung_dependency_returns_503', timeout.status === 503, { timeoutLatencyMs: timeout.ms, configuredTimeoutMs: 100 });
} finally { await close(gateway); await close(downstream); }
const report = { scope: 'Controlled component correctness, product gateway/breaker with synthetic downstream; no DB or payment',
  results, allPassed: results.every(r => r.pass), clock: 'controlled', openMs: 500 };
const output = process.argv[2];
if (output) writeFileSync(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
