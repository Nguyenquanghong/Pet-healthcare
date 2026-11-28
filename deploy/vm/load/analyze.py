"""Per-stage summary of a deploy/vm/load run (stdlib only): python3 analyze.py RESULT_DIR

Reads requests.csv (one row per request), start.txt (wall clock of t=0), resources.jsonl (docker stats and
/proc/stat every few seconds) and manifest.json (stages, stage length, CPU split). Each stage drops its first
SETTLE seconds (spawning and warm-up) and reports the rest. Writes report.json and prints a table.
"""
import csv
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

SETTLE = 30


def pct(values, q):
    if not values:
        return None
    values = sorted(values)
    return values[min(len(values) - 1, max(0, math.ceil(q * len(values)) - 1))]


def cpus(spec):
    out = set()
    for part in spec.split(','):
        a, _, b = part.partition('-')
        out.update(range(int(a), int(b or a) + 1))
    return out


def main(root):
    root = Path(root)
    manifest = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
    stages, length = manifest['stages'], manifest['stage_seconds']
    start = float((root / 'start.txt').read_text())
    windows = [(i * length + SETTLE, (i + 1) * length) for i in range(len(stages))]

    req = [dict(n=0, ok=0, ms=[], status=defaultdict(int), ops=defaultdict(list), errors_by_op=defaultdict(int)) for _ in stages]
    for row in (r for path in sorted(root.glob('requests*.csv')) for r in csv.DictReader(open(path, encoding='utf-8'))):
        if True:
            t = float(row['t'])
            for i, (a, b) in enumerate(windows):
                if a <= t < b:
                    s = req[i]
                    ms = float(row['ms'])
                    s['n'] += 1
                    s['ok'] += int(row['ok'])
                    s['ms'].append(ms)
                    s['status'][row['status']] += 1
                    s['ops'][row['name']].append(ms)
                    if row['ok'] != '1':
                        s['errors_by_op'][row['name']] += 1
                    break

    # resources: per container mean CPU (cores) and max memory; host busy share per CPU group
    server, generator = cpus(manifest['server_cpus']), cpus(manifest['generator_cpus'])
    res = [dict(cpu=defaultdict(list), mem=defaultdict(float), host=[]) for _ in stages]
    prev = None
    for line in open(root / 'resources.jsonl', encoding='utf-8'):
        sample = json.loads(line)
        t = sample['epoch'] - start
        idx = next((i for i, (a, b) in enumerate(windows) if a <= t < b), None)
        jiffies = {int(k): v for k, v in sample['proc_stat'].items()}
        if prev is not None and idx is not None:
            def busy(group):
                tot = idle = 0
                for c in group:
                    d = [x - y for x, y in zip(jiffies[c], prev[c])]
                    tot += sum(d)
                    idle += d[3] + d[4]
                return 1 - idle / tot if tot else 0.0
            res[idx]['host'].append((busy(server), busy(generator)))
        prev = jiffies
        if idx is None:
            continue
        for c in sample['containers']:
            name = c['Name']
            res[idx]['cpu'][name].append(float(c['CPUPerc'].rstrip('%')) / 100)
            used = c['MemUsage'].split('/')[0].strip()
            unit = {'GiB': 1024, 'MiB': 1, 'KiB': 1 / 1024, 'B': 1 / 1048576}
            for u, k in unit.items():
                if used.endswith(u):
                    res[idx]['mem'][name] = max(res[idx]['mem'][name], float(used[:-len(u)]) * k)
                    break

    report = []
    for i, users in enumerate(stages):
        s, r = req[i], res[i]
        secs = windows[i][1] - windows[i][0]
        cpu = {k: round(sum(v) / len(v), 2) for k, v in r['cpu'].items() if v}
        top = sorted(cpu.items(), key=lambda kv: -kv[1])[:6]
        host = r['host']
        report.append({
            'users': users,
            'seconds_measured': secs,
            'requests': s['n'],
            'rps': round(s['n'] / secs, 1),
            'error_pct': round(100 * (s['n'] - s['ok']) / s['n'], 3) if s['n'] else None,
            'status': dict(sorted(s['status'].items())),
            'p50_ms': pct(s['ms'], .50), 'p95_ms': pct(s['ms'], .95), 'p99_ms': pct(s['ms'], .99),
            'ops_p95_ms': {k: pct(v, .95) for k, v in sorted(s['ops'].items())},
            'errors_by_op': dict(s['errors_by_op']),
            'server_cpu_busy_pct': round(100 * sum(h[0] for h in host) / len(host), 1) if host else None,
            'generator_cpu_busy_pct': round(100 * sum(h[1] for h in host) / len(host), 1) if host else None,
            'container_cpu_cores_top': top,
            'container_mem_mib_max': {k: round(v) for k, v in sorted(r['mem'].items(), key=lambda kv: -kv[1])[:6]},
        })
    (root / 'report.json').write_text(json.dumps({'manifest': manifest, 'settle_seconds': SETTLE, 'stages': report}, indent=1, ensure_ascii=False), encoding='utf-8')
    print(f"{'users':>6} {'rps':>7} {'p50':>6} {'p95':>6} {'p99':>6} {'err%':>6} {'srvCPU%':>8} {'genCPU%':>8}  top containers (cores)")
    for x in report:
        tops = ', '.join(f"{k.replace('pet-load-', '').rsplit('-', 1)[0]} {v}" for k, v in x['container_cpu_cores_top'][:4])
        ms = lambda v: f"{v:>6.0f}" if v is not None else f"{'-':>6}"   # a stage with no measured request
        print(f"{x['users']:>6} {x['rps']:>7} {ms(x['p50_ms'])} {ms(x['p95_ms'])} {ms(x['p99_ms'])} {str(x['error_pct']):>6} {str(x['server_cpu_busy_pct']):>8} {str(x['generator_cpu_busy_pct']):>8}  {tops}")
        if x['errors_by_op']:
            print(f"{'':>6} errors: {x['errors_by_op']} status: {x['status']}")


if __name__ == '__main__':
    main(sys.argv[1])
