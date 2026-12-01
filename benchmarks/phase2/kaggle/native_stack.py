"""Own a fresh native Linux stack. No Docker, external DB URL, or reused data path.

Secrets/data/logs live under /tmp, NOT Kaggle's automatically exported working dir.
The notebook exports only allowlisted aggregate artifacts.
"""
from __future__ import annotations
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import socket
import subprocess
import time
import uuid

# Bridge VM study: the worker layouts of the trees it runs (stack.mjs CORE_LAYOUTS), the Prisma pool sizes (DB_POOL_LIMIT) and the most owners per profile.
CORE_LAYOUTS = ('workers', 'phase2')
DB_POOL_LIMITS = (4, 8)
# Bridge VM study (K9): Notification workers on the one queue, and how the gateway reaches the services (stack.mjs gatewayTopology).
NOTIFICATION_WORKERS = (1, 2)
GATEWAY_TOPOLOGIES = ('direct', 'core-ingress')
MAX_ACCOUNTS = {'deep': 40, 'pcn': 800, 'query-heavy': 100}


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def wait_port(port, process, seconds=90):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if process is not None and process.poll() is not None:
            raise RuntimeError('Owned infrastructure exited before ready; private logs retained')
        try:
            with socket.create_connection(('127.0.0.1', port), timeout=.3):
                return
        except OSError:
            time.sleep(.25)
    raise RuntimeError('Owned infrastructure readiness timeout')


class PgSampler:
    """pg_stat_activity of an owned cluster every 0.2 s through `psql ... \\watch 0.2` (bridge VM study: Part 2 and the pool block only).

    One row per application_name (p8-<process>, m-api for the monolith) and sample: its client connections that are not idle (running a statement or
    inside a transaction: a busy Prisma pool slot) and all of its client connections. psql keeps the CPU affinity of the controller (the generator
    CPU); each query still runs in a postgres backend on the server CPUs, so the sampler costs the servers a little and is not free.
    """
    INTERVAL = 0.2
    QUERY = ("WITH a AS (SELECT application_name AS name, count(*) FILTER (WHERE state <> 'idle') AS busy, count(*) AS total FROM pg_stat_activity "
             "WHERE backend_type = 'client backend' AND application_name ~ '^(p8-|m-api$)' GROUP BY application_name) "
             "SELECT extract(epoch FROM now())::numeric(16,3), name, busy, total FROM a "
             "UNION ALL SELECT extract(epoch FROM now())::numeric(16,3), '*', 0, 0")  # the '*' row keeps a sample with no connection visible

    def __init__(self, socket_dir, port, output, *, database='postgres'):
        self.command = ['psql', '-X', '-q', '-A', '-t', '-F', '|', '-h', str(socket_dir), '-p', str(port), '-U', 'postgres', '-d', database,
                        '-v', 'ON_ERROR_STOP=1']
        self.output, self.process, self.sink = Path(output), None, None

    def start(self):
        self.sink = self.output.open('wb')
        try:
            self.process = subprocess.Popen(self.command, stdin=subprocess.PIPE, stdout=self.sink, stderr=subprocess.STDOUT)
            # A query followed by the watch command repeats until psql ends; stdin stays open so that psql does not end by itself.
            self.process.stdin.write(f'{self.QUERY} \\watch {self.INTERVAL:g}\n'.encode())
            self.process.stdin.flush()
        except BaseException:
            self.sink.close()
            self.process = None
            raise
        return self

    def stop(self, pool_limit=None, since=None, until=None):
        """Ends psql and returns read_activity of what it wrote, with a status: COMPLETE, NO_SAMPLES (psql ran but wrote none: a failed query) or
        EXITED_EARLY (psql ended before this stop)."""
        process, self.process = self.process, None
        if process is None:
            raise RuntimeError('pg sampler is not running')
        early = process.poll()
        try:
            if early is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
        finally:
            for stream in (process.stdin, self.sink):
                try:
                    stream.close()
                except OSError:
                    pass  # psql is already gone: the pipe is broken
        summary = read_activity(self.output, pool_limit, since, until)
        status = 'EXITED_EARLY' if early is not None else 'COMPLETE' if summary['samples'] else 'NO_SAMPLES'
        return {'status': status, **({'psql_exit_code': early} if early is not None else {}), **summary}


def read_activity(path, pool_limit=None, since=None, until=None):
    """Summary of a PgSampler output file. Lines that are not `epoch|name|busy|total` (a line cut off when psql stopped) are skipped, and so is the
    last sample, which the stop can have cut short. since/until (epoch seconds) keep the samples of the steady part of a member; pool_limit is the
    Prisma pool of the process, which gives the share of samples with every connection of a process busy (None for the monolith: its pool is the Prisma default)."""
    samples = {}
    for line in Path(path).read_text(encoding='utf-8', errors='replace').splitlines():
        parts = line.strip().split('|')
        try:
            moment, busy, total = float(parts[0]), int(parts[2]), int(parts[3])
        except (ValueError, IndexError):
            continue
        if len(parts) != 4:
            continue
        samples.setdefault(moment, {})
        if parts[1] != '*':
            samples[moment][parts[1]] = (busy, total)
    moments = [m for m in sorted(samples)[:-1] if (since is None or m >= since) and (until is None or m <= until)]
    applications = {}
    for name in sorted({name for m in moments for name in samples[m]}):
        busy = [samples[m].get(name, (0, 0))[0] for m in moments]
        entry = {'busy_max': max(busy), 'busy_mean': sum(busy) / len(busy), 'total_max': max(samples[m].get(name, (0, 0))[1] for m in moments)}
        if pool_limit is not None:
            entry['at_pool_limit_share'] = sum(value >= pool_limit for value in busy) / len(busy)
        applications[name] = entry
    return {'samples': len(moments), 'first_s': moments[0] if moments else None, 'last_s': moments[-1] if moments else None,
            'interval_s': PgSampler.INTERVAL, 'pool_limit': pool_limit, 'applications': applications}


def stop_pg_sampler(sampler, *arguments):
    """sampler.stop(...) that cannot fail the member: a sampler that cannot be stopped is written into the manifest instead (status STOP_FAILED) and the member goes on."""
    try:
        return sampler.stop(*arguments)
    except Exception as error:
        return {'status': 'STOP_FAILED', 'error_type': type(error).__name__}


def start_pg_sampler(sampler, manifest):
    """Starts a sampler for a member. One that cannot start is written into the member's manifest and the load runs on: the pool reading is then
    unknown, the load result is unaffected."""
    try:
        return sampler.start()
    except OSError as error:
        manifest['pg_activity'] = {'status': 'NOT_STARTED', 'error_type': type(error).__name__}
        return None


POOL_TIMEOUT = re.compile(rb'P2024|Timed out fetching a new connection from the connection pool')


def count_pool_timeouts(private):
    """Prisma pool timeouts (P2024) in the private logs of an owned stack, per log file (files without one are left out).
    A lower bound: the services answer a pool timeout with a 503 and Retry-After and log nothing (packages/runtime failures.ts), so this finds only
    what a process happens to print. The 503 count of the load is the signal that does not depend on that."""
    found = {}
    for path in sorted(Path(private).glob('*.log')):
        with path.open('rb') as handle:
            lines = sum(bool(POOL_TIMEOUT.search(line)) for line in handle)
        if lines:
            found[path.name] = lines
    return {'p2024_log_lines': sum(found.values()), 'by_log': found}


class NativeStack:
    def __init__(self, repo, accounts=40, replicas=1, dataset_profile='deep', *, cqrs_configuration=None, service_env=None, core_replicas=1, core_proxy=False, server_cpus=None,
                 core_layout='workers', db_pool_limit=4, notification_workers=1, gateway_topology='direct'):
        if platform.system() != 'Linux':
            raise RuntimeError('Native stack requires Linux (Kaggle CPU notebook)')
        maximum = MAX_ACCOUNTS.get(dataset_profile, 40)
        if dataset_profile not in MAX_ACCOUNTS or not isinstance(accounts, int) or not 2 <= accounts <= maximum or replicas not in (1, 2):
            raise ValueError('deep accounts 2..40 / pcn accounts 2..800 / query-heavy accounts 100; Clinic replicas 1 or 2')
        # Bridge VM study: Clinic and Notification reach Core through an nginx upstream (core_proxy), with one or two
        # instances behind it; the CQRS and query-heavy studies keep the plain single Core.
        if core_replicas not in (1, 2) or (core_replicas != 1 or core_proxy) and (cqrs_configuration is not None or dataset_profile != 'pcn'):
            raise ValueError('Core replicas 1 or 2 and core_proxy only for the pcn profile without a CQRS configuration')
        if not isinstance(core_proxy, bool) or server_cpus is not None and (not server_cpus or not all(isinstance(c, int) and c >= 0 for c in server_cpus)):
            raise ValueError('core_proxy is a boolean; server_cpus a non-empty list of CPU numbers')
        # Bridge VM study: the worker layout of the tree (stack.mjs CORE_LAYOUTS: H1 phase2, H3 workers) and the Prisma pool of every service; the others keep the defaults.
        if core_layout not in CORE_LAYOUTS or type(db_pool_limit) is not int or not DB_POOL_LIMITS[0] <= db_pool_limit <= DB_POOL_LIMITS[1]:
            raise ValueError('core_layout workers or phase2; db_pool_limit an integer from 4 to 8')
        if (core_layout, db_pool_limit) != ('workers', 4) and (cqrs_configuration is not None or dataset_profile != 'pcn'):
            raise ValueError('core_layout phase2 and db_pool_limit above 4 only for the pcn profile without a CQRS configuration')
        # Every instance holds its own pool: with a pool above 4 only one Core, one Clinic and one Notification worker, or the connections come close to the 100 of Postgres (about 97 for two of each at 8).
        if db_pool_limit > DB_POOL_LIMITS[0] and (core_replicas, replicas, notification_workers) != (1, 1, 1):
            raise ValueError('db_pool_limit above 4 only with one Core, one Clinic and one Notification worker')
        # Bridge VM study (K9): one or two Notification workers on the notification queue, and the gateway topology (stack.mjs: the CQRS studies run the direct one only).
        if type(notification_workers) is not int or notification_workers not in NOTIFICATION_WORKERS or gateway_topology not in GATEWAY_TOPOLOGIES:
            raise ValueError('notification_workers 1 or 2; gateway_topology direct or core-ingress')
        if notification_workers != 1 and (cqrs_configuration is not None or dataset_profile != 'pcn'):
            raise ValueError('two notification workers only for the pcn profile without a CQRS configuration')
        if gateway_topology != 'direct' and (cqrs_configuration is not None or dataset_profile not in ('pcn', 'deep')):
            raise ValueError('core-ingress only for deep or pcn without a CQRS configuration')
        if dataset_profile == 'query-heavy' and (accounts != 100 or replicas != 1):
            raise ValueError('query-heavy requires 100 accounts and exactly one Clinic')
        if cqrs_configuration is not None and (cqrs_configuration not in ('O', 'A', 'B', 'F')
                or dataset_profile not in ('query-heavy', 'pcn') or replicas != 1):
            raise ValueError('Q6 requires O/A/B/F, a benchmark fixture and one Clinic')
        # Limiter thresholds only (stack.mjs refuses any other key); the limiter still runs.
        service_env = dict(service_env or {})
        if any(not k.endswith('_LIMIT') or not str(v).isdigit() for k, v in service_env.items()):
            raise ValueError('service_env accepts numeric *_LIMIT values only')
        self.service_env = service_env
        self.cqrs_configuration = cqrs_configuration
        self.dataset_profile = dataset_profile
        self.repo = Path(repo).resolve(strict=True)
        self.run = str(uuid.uuid4())
        self.private = Path('/tmp') / ('pet-phase2-kaggle-' + self.run)
        self.private.mkdir(mode=0o700)
        self.processes, self.logs = [], []
        self.pg_started = False
        self.accounts, self.replicas, self.core_replicas, self.core_proxy = accounts, replicas, core_replicas, core_proxy
        self.core_layout, self.db_pool_limit = core_layout, db_pool_limit
        self.notification_workers, self.gateway_topology = notification_workers, gateway_topology
        # Every process the stack starts (databases, broker, services) runs on these CPUs when given; the controller is elsewhere.
        self.server_prefix = ['taskset', '-c', ','.join(str(c) for c in server_cpus)] if server_cpus else []
        self.application = None

    def command(self, args, **kwargs):
        log = (self.private / 'setup.log').open('a')
        try:
            return subprocess.run([*self.server_prefix, *args], check=True, stdout=log, stderr=subprocess.STDOUT,
                                  timeout=180, **kwargs)
        except subprocess.CalledProcessError as error:
            # Command arguments can contain a synthetic credential; never print them.
            raise RuntimeError('Native setup command failed; inspect private setup.log') from None
        finally:
            log.close()

    def start_process(self, name, args, **kwargs):
        log = (self.private / (name + '.log')).open('w')
        self.logs.append(log)
        child = subprocess.Popen([*self.server_prefix, *args], stdout=log, stderr=subprocess.STDOUT,
                                 start_new_session=True, **kwargs)
        self.processes.append((name, child))
        return child

    def start(self):
        import pwd
        for name in ('node', 'psql', 'pg_config', 'redis-server', 'rabbitmq-server', 'nginx'):
            if not shutil.which(name):
                raise RuntimeError('Missing native program: ' + name)
        self.pg_bin = Path(subprocess.check_output(['pg_config', '--bindir'], text=True).strip())
        self.pg_prefix = []
        if os.geteuid() == 0:
            user = pwd.getpwnam('postgres')
            os.chown(self.private, user.pw_uid, user.pw_gid)
            self.pg_prefix = ['runuser', '-u', 'postgres', '--']
        ports = set()
        while len(ports) < 5:
            ports.add(free_port())
        pg, redis, rabbit, dist, epmd = sorted(ports)
        self.pg_port = pg
        data = self.private / 'pgdata'
        self.command(self.pg_prefix + [str(self.pg_bin / 'initdb'), '-D', str(data), '-U', 'postgres',
                                      '--auth-local=trust', '--auth-host=scram-sha-256', '--no-instructions'])
        # Admin only uses the private Unix socket; TCP service roles use SCRAM.
        self.command(self.pg_prefix + [str(self.pg_bin / 'pg_ctl'), '-D', str(data), '-l', str(self.private / 'postgres.log'),
                     '-o', f'-h 127.0.0.1 -p {pg} -k {self.private}', '-w', 'start'])
        self.pg_started = True
        urls = {}
        for name in ('core', 'clinic', 'notification'):
            role, database, password = 'p8_' + name, 'p8_' + name, secrets.token_hex(24)
            sql = (f'CREATE ROLE {role} LOGIN PASSWORD \'{password}\';\n'
                   f'CREATE DATABASE {database} OWNER {role};\n'
                   f'REVOKE CONNECT ON DATABASE {database} FROM PUBLIC;\n')
            self.command(['psql', '-h', str(self.private), '-p', str(pg), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True)
            # Keep public empty until Prisma's first migrate deploy (P3005).
            marker = f'CREATE SCHEMA p8_control; CREATE TABLE p8_control.marker (run text PRIMARY KEY); INSERT INTO p8_control.marker VALUES (\'{self.run}\'); GRANT USAGE ON SCHEMA p8_control TO {role}; GRANT SELECT ON p8_control.marker TO {role};'
            self.command(['psql', '-h', str(self.private), '-p', str(pg), '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1'], input=marker, text=True)
            urls[name] = f'postgresql://{role}:{password}@127.0.0.1:{pg}/{database}?schema=public&connection_limit=4'
        self.command(['psql', '-h', str(self.private), '-p', str(pg), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
                     input='REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;', text=True)
        redis_config = self.private / 'redis.conf'
        redis_config.write_text(f'bind 127.0.0.1\nport {redis}\ndir {self.private}\nsave ""\nappendonly no\n')
        self.redis = self.start_process('redis', ['redis-server', str(redis_config)])
        wait_port(redis, self.redis)
        rabbit_password = secrets.token_hex(24)
        config = self.private / 'rabbitmq.conf'
        config.write_text(f'listeners.tcp.1 = 127.0.0.1:{rabbit}\ndefault_user = p8\ndefault_pass = {rabbit_password}\nloopback_users = none\n')
        config.chmod(0o600)
        self.rabbit_env = {**os.environ, 'RABBITMQ_NODENAME': 'p8_' + self.run.replace('-', '') + '@localhost',
            'RABBITMQ_CONFIG_FILE': str(config.with_suffix('')), 'RABBITMQ_MNESIA_BASE': str(self.private / 'mnesia'),
            'RABBITMQ_LOG_BASE': str(self.private / 'rabbit-logs'), 'RABBITMQ_PID_FILE': str(self.private / 'rabbit.pid'),
            'RABBITMQ_DIST_PORT': str(dist), 'ERL_EPMD_PORT': str(epmd), 'ERL_EPMD_ADDRESS': '127.0.0.1',
            'RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS': '+S 2:2 +A 4 -kernel inet_dist_use_interface {127,0,0,1} -setcookie ' + secrets.token_hex(32),
            'ERL_CRASH_DUMP': str(self.private / 'erl_crash.dump')}
        rabbit_binary = '/usr/lib/rabbitmq/bin/rabbitmq-server'
        self.rabbit = self.start_process('rabbitmq', [rabbit_binary if Path(rabbit_binary).exists() else 'rabbitmq-server'], env=self.rabbit_env)
        wait_port(rabbit, self.rabbit)
        context = {'kind': 'phase2-kaggle-native-v1', 'run': self.run, 'directory': str(self.private),
            'urls': urls, 'pgData': str(data), 'pgPort': pg, 'accounts': self.accounts, 'replicas': self.replicas,
            'coreReplicas': self.core_replicas, 'coreProxy': self.core_proxy, 'coreLayout': self.core_layout, 'dbPoolLimit': self.db_pool_limit,
            'notificationWorkers': self.notification_workers, 'gatewayTopology': self.gateway_topology,
            'datasetProfile': self.dataset_profile,
            'cqrsConfiguration': self.cqrs_configuration, 'serviceEnv': self.service_env,
            'broker': f'amqp://p8:{rabbit_password}@127.0.0.1:{rabbit}', 'redis': f'redis://127.0.0.1:{redis}'}
        path = self.private / 'context.json'
        path.write_text(json.dumps(context)); path.chmod(0o600)
        env = {key: value for key, value in os.environ.items() if key in ('PATH', 'HOME', 'LANG', 'TMPDIR', 'SystemRoot')}
        self.application = self.start_process('application', ['node', str(self.repo / 'benchmarks/phase2/kaggle/stack.mjs'), str(path)], cwd=self.repo, env=env, stdin=subprocess.PIPE, text=True)
        end = time.monotonic() + (900 if self.cqrs_configuration in ('A', 'B') else 240)
        while time.monotonic() < end:
            if self.application.poll() is not None:
                raise RuntimeError('Three-service startup failed; private application.log retained')
            if (self.private / 'ready.json').exists():
                self.fixture = json.loads((self.private / 'ready.json').read_text())
                if self.fixture['run'] != self.run:
                    raise RuntimeError('Fixture run mismatch')
                return self
            time.sleep(.5)
        raise RuntimeError('Three-service startup timed out')

    def pg_sampler(self, output):
        return PgSampler(self.private, self.pg_port, output)

    def control(self, action, **extra):
        request = str(uuid.uuid4())
        self.application.stdin.write(json.dumps({'id': request, 'action': action, **extra}) + '\n')
        self.application.stdin.flush()
        path = self.private / (request + '.json')
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            if self.application.poll() is not None:
                raise RuntimeError('Owned application exited')
            if path.exists():
                result = json.loads(path.read_text())
                if result.get('error'):
                    raise RuntimeError('Stack control failed: ' + result['error'])
                return result
            time.sleep(.1)
        raise RuntimeError('Stack control timeout')

    def close(self):
        import signal
        failures = []
        if self.application and self.application.poll() is None:
            try:
                self.application.stdin.write('{"action":"stop"}\n'); self.application.stdin.flush()
                self.application.stdin.close()
                self.application.wait(timeout=35)
            except Exception:
                failures.append('application graceful stop failed')
        # Every owned process group is drained even after one failure; never kill by name.
        for name, child in reversed(self.processes):
            if child.poll() is None:
                try:
                    os.killpg(child.pid, signal.SIGTERM); child.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    os.killpg(child.pid, signal.SIGKILL); child.wait(timeout=10)
                    failures.append(name + ' forced stop')
                except ProcessLookupError:
                    pass
            if name == 'application' and child.returncode != 0:
                failures.append('application exit was nonzero')
        if self.pg_started:
            try:
                self.command(self.pg_prefix + [str(self.pg_bin / 'pg_ctl'), '-D', str(self.private / 'pgdata'), '-m', 'fast', '-w', 'stop'])
            except Exception:
                failures.append('postgres stop failed')
            self.pg_started = False
        if hasattr(self, 'rabbit_env') and shutil.which('epmd'):
            subprocess.run(['epmd', '-kill'], env=self.rabbit_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
        for log in self.logs:
            log.close()
        if failures:
            raise RuntimeError('; '.join(failures))

    def __enter__(self):
        try:
            return self.start()
        except BaseException:
            self.close()
            raise

    def __exit__(self, *unused):
        self.close()
