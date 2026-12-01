"""Stepped load against the deployed stack (deploy/vm), for the load project only.

Workload: the phase-1 PCN mix (benchmarks/kaggle/pcn_locustfile.py) with the bridge study's two changes
(benchmarks/phase2/kaggle/bridge_locust.py): each booking takes its own 30-minute slot on a 2099+ grid, and each
rescue report has its own finder phone. Same task weights, same think time (0.5-1.5 s), same 10 s timeout.

Load shape: LOAD_STAGES users (default 50,100,200,400,800), LOAD_STAGE_SECONDS each (default 180), spawned at
LOAD_SPAWN_RATE users/s. Every request goes to LOAD_REQUESTS as one CSV row; analyze.py reads it.

Branch scaling: LOAD_BRANCHES=N (default 1) spreads the same users over the branches main, cn2..cnN (run.sh creates
them): user k books at branch k mod N, with branchId in the body. With 1 the body is exactly the one-branch body
(no branchId), so the default run stays comparable with every earlier run.
"""
import csv
import itertools
import json
import os
import time
import uuid
from datetime import date, timedelta

from locust import FastHttpUser, LoadTestShape, between, events, task

USERS = json.load(open(os.environ['LOAD_FIXTURE'], encoding='utf-8'))['users']
STAGES = [int(x) for x in os.environ.get('LOAD_STAGES', '50,100,200,400,800').split(',')]
STAGE_SECONDS = int(os.environ.get('LOAD_STAGE_SECONDS', '180'))
SPAWN_RATE = float(os.environ.get('LOAD_SPAWN_RATE', '20'))
if max(STAGES) > len(USERS):
    raise SystemExit(f'fixture has {len(USERS)} owners, the top stage needs {max(STAGES)}')

INDEX = itertools.count()
SLOTS = itertools.count()
PHONES = itertools.count(1)
START = None
ENV = None
# With --processes N every worker counts from 0: owners and booking slots are interleaved by worker index so no two
# workers drive the same owner or book the same slot.
PROCS = int(os.environ.get('LOAD_GEN_PROCS', '1'))
BRANCH_COUNT = int(os.environ.get('LOAD_BRANCHES', '1'))
if not 1 <= BRANCH_COUNT <= 16:
    raise SystemExit('LOAD_BRANCHES must be 1..16')
BRANCHES = ['main'] + [f'cn{k}' for k in range(2, BRANCH_COUNT + 1)]
USER_GROUPS = os.environ.get('LOAD_USER_GROUPS', '0') == '1'


def worker():
    return (getattr(ENV.runner, 'worker_index', 0) or 0) if ENV is not None and ENV.runner is not None else 0
# One file per process, opened on first use: with --processes N, Locust forks workers after importing this file,
# and a file opened here would be shared by all of them. analyze.py reads every requests*.csv.
OUT = None
ROWS = None


def rows():
    global OUT, ROWS
    if ROWS is None:
        base, ext = os.path.splitext(os.environ['LOAD_REQUESTS'])
        OUT = open(f'{base}.{os.getpid()}{ext}', 'w', newline='', encoding='utf-8')
        ROWS = csv.writer(OUT)
        ROWS.writerow(['t', 'users', 'name', 'status', 'ms', 'ok'])
    return ROWS


def booking_slot():
    n = next(SLOTS) * PROCS + worker()
    day = date(2099, 1, 1) + timedelta(days=n // 19)
    minutes = 8 * 60 + 30 * (n % 19)
    return day.isoformat(), f'{minutes // 60:02d}:{minutes % 60:02d}'


@events.init.add_listener
def on_init(environment, **kwargs):
    global ENV
    ENV = environment


@events.test_start.add_listener
def on_start(environment, **kwargs):
    global START
    START = time.monotonic()
    # Wall clock of t=0, so analyze.py can line up the resource samples (docker stats, /proc/stat) with the stages.
    with open(os.environ['LOAD_START_FILE'], 'w', encoding='utf-8') as f:
        f.write(f'{time.time():.3f}')


@events.request.add_listener
def on_request(request_type, name, response_time, response_length, response=None, exception=None, **kwargs):
    status = getattr(response, 'status_code', 0) if response is not None else 0
    rows().writerow([f'{time.monotonic() - START:.3f}', ENV.runner.user_count if ENV and ENV.runner else 0,
                   name, status, f'{response_time:.1f}', 0 if exception else 1])


@events.quitting.add_listener
def on_quit(environment, **kwargs):
    if OUT is not None:
        OUT.close()


class Steps(LoadTestShape):
    def tick(self):
        stage = int(self.get_run_time() // STAGE_SECONDS)
        return None if stage >= len(STAGES) else (STAGES[stage], SPAWN_RATE)


class Owner(FastHttpUser):
    wait_time = between(0.5, 1.5)
    network_timeout = 10.0
    connection_timeout = 10.0

    def on_start(self):
        k = next(INDEX) * PROCS + worker()
        self.fixture = USERS[k % len(USERS)]
        self.auth = {'Authorization': 'Bearer ' + self.fixture['token']}
        self.branch = {'branchId': BRANCHES[k % BRANCH_COUNT]} if BRANCH_COUNT > 1 else {}

    def call(self, method, path, name, expected=200, json_body=None, auth=True):
        headers = dict(self.auth) if auth else {}
        if method == 'POST':
            headers['Idempotency-Key'] = str(uuid.uuid4())
        with self.client.request(method, path, name=name, headers=headers, json=json_body, catch_response=True) as r:
            if r.status_code != expected:
                r.failure(f'HTTP {r.status_code}')

    @task(4)
    def pets(self): self.call('GET', '/api/pets', 'GET pets')

    @task(2)
    def appointments(self): self.call('GET', '/api/appointments', 'GET appointments')

    @task(2)
    def medical(self): self.call('GET', f"/api/medical-records?petId={self.fixture['petId']}", 'GET medical by pet')

    @task(1)
    def hotel(self): self.call('GET', '/api/hotel-bookings', 'GET hotel')

    @task(1)
    def invoices(self): self.call('GET', '/api/invoices', 'GET invoices')

    @task(1)
    def notifications(self): self.call('GET', '/api/notifications', 'GET notifications')

    @task(2)
    def book(self):
        day, slot = booking_slot()
        self.call('POST', '/api/appointments', 'POST appointment', 201,
                  {'petId': self.fixture['petId'], 'type': 'general_checkup', 'serviceName': 'Khám định kỳ', 'date': day, 'time': slot,
                   **self.branch})

    @task(1)
    def rescue(self):
        self.call('POST', f"/api/public/pets/{self.fixture['qrToken']}/rescue-reports", 'POST rescue report', 201,
                  {'finderPhone': f'0{next(PHONES):09d}', 'location': 'Công viên gần nhà'}, auth=False)


# Fault runs (run.sh --fault): LOAD_USER_GROUPS=1 splits the same mix into two independent groups of users, so a user
# waiting on a stalled clinical request never stops sending the other requests (with one mixed user it would, and the
# other routes would look protected partly because they got less load). Same task weights inside each group; the group
# sizes follow the mix (clinical tasks 6 of 14, the others 8 of 14).
Owner.abstract = USER_GROUPS
if USER_GROUPS:
    class ClinicalOwner(Owner):
        weight = 6
        tasks = {Owner.appointments: 2, Owner.medical: 2, Owner.book: 2}

    class OtherOwner(Owner):
        weight = 8
        tasks = {Owner.pets: 4, Owner.hotel: 1, Owner.invoices: 1, Owner.notifications: 1, Owner.rescue: 1}
