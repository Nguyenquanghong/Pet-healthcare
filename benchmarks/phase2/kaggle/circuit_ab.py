"""Matched A/B orchestration. Each member starts a fresh owned native stack.

Healthy full-stack load and controlled component fault probes are reported apart.
No inference of production capacity or actual browser performance is made.
"""
from __future__ import annotations
import argparse
import csv
import importlib
import json
import math
from pathlib import Path
import subprocess
import sys

ORDER = ('A', 'B', 'B', 'A', 'A', 'B')


def schedule(mode):
    if mode not in ('smoke', 'full'):
        raise ValueError('mode must be smoke or full')
    cases = [dict(variant=v, stage='smoke', profile=p, rate=2, warmup=2, seconds=5, repeat=1)
             for v in ('A', 'B') for p in ('mixed', 'clinic_write')]
    if mode == 'full':
        for rate in (20, 40):
            counts = dict(A=0, B=0)
            for v in ORDER:
                counts[v] += 1
                cases.append(dict(variant=v, stage='measured', profile='mixed', rate=rate, warmup=120, seconds=450, repeat=counts[v]))
    return cases


def compare(reports):
    rows = []
    rates = sorted({r['rate'] for r in reports if r['stage'] == 'measured'})
    for rate in rates:
        runs = [r for r in reports if r['stage'] == 'measured' and r['rate'] == rate]
        operations = sorted({s['operation'] for r in runs for s in r['report']['summary']})
        for op in operations:
            groups = {v: [next((s for s in r['report']['summary'] if s['operation'] == op), None)
                          for r in runs if r['variant'] == v] for v in ('A', 'B')}
            adequate = all(len(g) == 3 and all(s and s['success'] >= 1000 and s['threshold_result'] == 'PASS_IN_SCOPE' for s in g)
                           for g in groups.values())
            a, b = groups['A'], groups['B']
            ratio = None
            if len(a) == len(b) == 3 and all(s and s['p95_success_ms'] and s['p95_success_ms'] > 0 for s in a + b):
                # Pair in forward/reverse ABBAAB order: A1/B1, A2/B2, A3/B3.
                ratio = math.exp(sum(math.log(y['p95_success_ms']/x['p95_success_ms']) for x, y in zip(a, b)) / 3)
            rows.append(dict(rate=rate, operation=op, p95_b_over_a=ratio,
                             a_success_rps=sum(s['success_rps'] for s in a if s)/len(a) if a else None,
                             b_success_rps=sum(s['success_rps'] for s in b if s)/len(b) if b else None,
                             assessment='INSUFFICIENT_OR_INVALID' if not adequate or ratio is None else
                             'REGRESSION' if ratio > 1.10 else 'NO_REGRESSION_IN_SCOPE'))
    return rows


def execute(roots, output, mode='smoke', progress=print):
    output = Path(output); output.mkdir(parents=True, exist_ok=False)
    result = dict(mode=mode, status='RUNNING', reports=[], probes={}, capacity_accepted=False,
                  limitations=['One shared host, no enforced equal CPU/RAM quotas; no production capacity claim',
                               'Healthy load is full stack via Core ingress; fault probes use a synthetic downstream and controlled clock',
                               'No real bank/payment calls, no browser rendering metrics',
                               'Expected A defect is a negative control; B must pass all component checks',
                               'Latency ratios descriptive, not a statistical confidence interval; short smoke cannot accept performance'])
    try:
        for variant in ('A', 'B'):
            target = output / f'probe-{variant}.json'
            subprocess.run(['node', 'tools/phase2/circuit-ab-probe.mjs', str(target.resolve())],
                           cwd=roots[variant], check=True, capture_output=True, text=True, timeout=30)
            probe = json.loads(target.read_text()); result['probes'][variant] = probe
        if result['probes']['B']['allPassed'] is not True:
            raise RuntimeError('B component checks failed')
        names = ('late_success_preserves_open', 'late_failure_does_not_extend_window', 'old_success_cannot_bypass_half_open_probe')
        if not all(any(r['name'] == name and not r['pass'] for r in result['probes']['A']['results']) for name in names):
            raise RuntimeError('A negative control did not reproduce the expected defect')
        for variant in ('A', 'B'):
            if not all(r['pass'] for r in result['probes'][variant]['results'] if r['name'] not in names):
                raise RuntimeError('Shared component behavior failed')
        for index, case in enumerate(schedule(mode)):
            v = case['variant']; progress(f"{index+1}: {v} {case['stage']} {case['rate']} RPS")
            # Clear import caches so A and B cannot accidentally share Python helpers from another snapshot.
            for name in ('benchmark', 'native_stack', 'workflow'):
                sys.modules.pop(name, None)
            helper = str(Path(roots[v]) / 'benchmarks/phase2/kaggle')
            sys.path.insert(0, helper)
            try:
                benchmark = importlib.import_module('benchmark')
                report = benchmark.run_case(roots[v], output / f'case-{index+1:02d}-{v}', profile=case['profile'],
                    rate=case['rate'], warmup=case['warmup'], seconds=case['seconds'], repeat=case['repeat'],
                    accounts=40 if case['stage'] == 'measured' else 8, replicas=1, gateway_topology='core-ingress')
            finally:
                sys.path.remove(helper)
            result['reports'].append(dict(**case, report=report))
            valid = report.get('generator_valid') and report.get('reconciliation', {}).get('status') == 'PASS_IN_SCOPE'
            valid = valid and report.get('telemetry', {}).get('process_errors') == 0 and report.get('telemetry', {}).get('metric_errors') == 0
            if not valid or not report.get('summary'):
                raise RuntimeError('Generator, telemetry or reconciliation failed; load stopped')
            if case['stage'] == 'smoke' and any(s['unexpected_error_ratio'] or s['success_ratio_of_scheduled'] < .99 for s in report['summary']):
                raise RuntimeError('Smoke failed; no escalation')
            (output / 'progress.json').write_text(json.dumps(result, indent=2))
        result['comparison'] = compare(result['reports'])
        result['status'] = 'COMPLETE'
    except Exception as error:
        result['status'] = 'FAILED'
        result['error_type'] = type(error).__name__
        # No exception text or command args: setup errors may contain fixture credentials.
    finally:
        (output / 'study-result.json').write_text(json.dumps(result, indent=2))
        rows = result.get('comparison', [])
        if rows:
            with (output / 'comparison.csv').open('w', newline='') as stream:
                writer = csv.DictWriter(stream, fieldnames=list(rows[0])); writer.writeheader(); writer.writerows(rows)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--a', required=True); parser.add_argument('--b', required=True)
    parser.add_argument('--output', required=True); parser.add_argument('--mode', choices=['smoke', 'full'], default='smoke')
    args = parser.parse_args()
    result = execute(dict(A=Path(args.a), B=Path(args.b)), args.output, args.mode)
    print(json.dumps({k: v for k, v in result.items() if k not in ('reports', 'probes')}))
    sys.exit(0 if result['status'] == 'COMPLETE' else 1)
