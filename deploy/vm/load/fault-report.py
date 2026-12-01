"""Fault window report of a deploy/vm/load steps run with --fault (stdlib only): python3 fault-report.py RESULT_DIR

Criteria: phase2-plan/arch-compare-prereg-20261201.md (fixed before the runs). Reads requests*.csv (one row per request:
t = seconds from start.txt when the request ENDED, ms = its duration), start.txt (wall clock of t=0) and fault.json
(the window of the fault as it actually happened, written by run.sh).

Every request is placed by the moment it STARTED (t - ms/1000), so a request sent during the fault that times out 10 s
later still counts in the fault window. Windows: before = the 60 s before the fault, during = the fault, after = the
60 s after it. For each operation and window: requests started, throughput, share failed (an error status or no
answer within 10 s), p50/p95/p99 of the answered ones.

Verdict for every operation outside the clinical part (each one on its own, not pooled): ISOLATED when, during the
fault, it has at least MIN_SAMPLES requests, at most 1 % failed, p95 <= max(2 x p95 before, p95 before + 30 ms) and
throughput >= 80 % of before. The run is INVALID when the fault was not confirmed (fault.json detail != "ok"), when
an operation lacks samples, or, for clinic-lock, when the clinical part was not hit (failed <= 5 % and p95 < 3 x
before): a lock that changed nothing proves nothing. Exit code: 0 isolated, 1 not isolated, 2 invalid.
Writes fault-report.json and prints a table.
"""
import csv
import json
import math
import sys
from pathlib import Path

CLINICAL = ('GET appointments', 'GET medical by pet', 'POST appointment')
OTHER = ('GET pets', 'GET hotel', 'GET invoices', 'GET notifications', 'POST rescue report')
SIDE = 60
MIN_SAMPLES = 30


def pct(values, q):
    if not values:
        return None
    values = sorted(values)
    return round(values[min(len(values) - 1, max(0, math.ceil(q * len(values)) - 1))], 1)


def main(out):
    out = Path(out)
    t0 = float((out / 'start.txt').read_text().strip())
    fault = json.loads((out / 'fault.json').read_text())
    invalid = []
    if fault.get('detail') != 'ok' or not fault.get('start') or not fault.get('end'):
        invalid.append(f"fault not confirmed: {fault.get('detail')}")
    fs, fe = fault['start'] - t0, fault['end'] - t0
    if not invalid and fe - fs < 1:
        invalid.append(f'fault window too short ({fe - fs:.1f} s)')
    windows = {'before': (fs - SIDE, fs), 'during': (fs, fe), 'after': (fe, fe + SIDE)}
    names = CLINICAL + OTHER + ('clinical (all)', 'other (all)')
    cells = {(w, n): {'n': 0, 'failed': 0, 'ms': [], 'status': {}} for w in windows for n in names}
    for path in sorted(out.glob('requests*.csv')):
        with open(path, newline='', encoding='utf-8') as f:
            for row in csv.DictReader(f):
                name = row['name']
                if name not in CLINICAL and name not in OTHER:
                    continue
                started = float(row['t']) - float(row['ms']) / 1000
                group = 'clinical (all)' if name in CLINICAL else 'other (all)'
                for w, (a, b) in windows.items():
                    if a <= started < b:
                        for key in (name, group):
                            c = cells[(w, key)]
                            c['n'] += 1
                            c['status'][row['status']] = c['status'].get(row['status'], 0) + 1
                            if row['ok'] == '1':
                                c['ms'].append(float(row['ms']))
                            else:
                                c['failed'] += 1

    def stats(w, n):
        c = cells[(w, n)]
        a, b = windows[w]
        return {'requests': c['n'], 'rps': round(c['n'] / (b - a), 2) if b > a else None,
                'failed_pct': round(100 * c['failed'] / c['n'], 2) if c['n'] else None,
                'p50_ms': pct(c['ms'], .5), 'p95_ms': pct(c['ms'], .95), 'p99_ms': pct(c['ms'], .99), 'status': c['status']}

    table = {f'{w}/{n}': stats(w, n) for w in windows for n in names}
    print(f"fault {fault['fault']} ({fault['arch']}): {fe - fs:.1f} s from t={fs:.0f} s, {fault['detail']}")
    print(f"{'window':7} {'operation':20} {'req':>6} {'rps':>7} {'failed%':>8} {'p50':>7} {'p95':>7} {'p99':>7}  status")
    for n in names:
        for w in windows:
            s = table[f'{w}/{n}']
            print(f"{w:7} {n:20} {s['requests']:6d} {str(s['rps']):>7} {str(s['failed_pct']):>8} {str(s['p50_ms']):>7} "
                  f"{str(s['p95_ms']):>7} {str(s['p99_ms']):>7}  {s['status']}")

    if not invalid and fault['fault'] == 'clinic-lock':
        b, d = table['before/clinical (all)'], table['during/clinical (all)']
        hit = (d['failed_pct'] or 0) > 5 or (d['p95_ms'] is not None and b['p95_ms'] and d['p95_ms'] >= 3 * b['p95_ms'])
        if not hit:
            invalid.append(f"clinical part not hit by the lock (failed {d['failed_pct']} %, p95 {b['p95_ms']} -> {d['p95_ms']} ms)")
    verdicts = {}
    for n in OTHER:
        b, d = table[f'before/{n}'], table[f'during/{n}']
        if d['requests'] < MIN_SAMPLES or b['requests'] < MIN_SAMPLES:
            invalid.append(f"{n}: too few samples (before {b['requests']}, during {d['requests']}, need {MIN_SAMPLES})")
            continue
        answered = d['p95_ms'] is not None and b['p95_ms'] is not None
        limit = max(2 * b['p95_ms'], b['p95_ms'] + 30) if answered else None
        checks = {'failed <= 1 %': d['failed_pct'] <= 1,
                  f'p95 <= {limit} ms': answered and d['p95_ms'] <= limit,
                  'throughput >= 80 %': d['rps'] >= 0.8 * b['rps']}
        verdicts[n] = {'isolated': all(checks.values()), 'checks': checks}
        print(f"{'PASS' if verdicts[n]['isolated'] else 'FAIL'} isolation {n}: failed {d['failed_pct']} %, "
              f"p95 {b['p95_ms']} -> {d['p95_ms']} ms (limit {limit}), rps {b['rps']} -> {d['rps']}")
    if invalid:
        overall, code = 'INVALID', 2
        for reason in invalid:
            print(f'INVALID {reason}')
    else:
        overall = 'ISOLATED' if all(v['isolated'] for v in verdicts.values()) else 'NOT ISOLATED'
        code = 0 if overall == 'ISOLATED' else 1
    print(f'RESULT {overall}')
    (out / 'fault-report.json').write_text(json.dumps(
        {'fault': fault, 'result': overall, 'invalid': invalid, 'verdicts': verdicts,
         'windows': {w: [round(a, 1), round(b, 1)] for w, (a, b) in windows.items()}, 'table': table}, indent=1))
    return code


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
