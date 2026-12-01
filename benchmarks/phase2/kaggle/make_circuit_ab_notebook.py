"""Generate an uploadable A/B notebook using the existing native setup cell."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
cells = []
def md(s): cells.append(dict(cell_type='markdown', metadata={}, source=s.strip().splitlines(True)))
def code(s): cells.append(dict(cell_type='code', metadata={}, source=s.strip().splitlines(True), outputs=[], execution_count=None))

md('''# Pet Healthcare Circuit Breaker A/B

Upload `circuit-breaker-ab-input.zip` as a **private Kaggle Dataset**, add it to this notebook.
Select **CPU / Internet On**. Default `MODE='smoke'`; change to `full` after smoke passes.
No Docker, live database, bank account or payment required. Input contains source A/B and a hash manifest.

A is the captured pre-fix implementation; B differs only in `circuitBreaker.ts`.
Both have the same current application, harness and tests. Dirty source is identified, not claimed to be a clean Git commit.
Healthy requests run through Nginx -> Core -> Clinic/Notification with three fresh databases.
Fault experiments use real product breaker/proxy with synthetic HTTP downstream and a controlled clock; they are not full-stack outage/capacity measurements.
Full: 20/40 mixed RPS, 120s warmup + 450s steady, ABBAAB per rate (3 runs each). At least 114 minutes of timed load plus setup/startup.
Each operation needs 1000 successful samples per run for a performance verdict. Low sample count stays inconclusive.
''')
code('''from pathlib import Path
import os, sys, json, hashlib, subprocess, platform, uuid, shutil, urllib.request, zipfile

MODE = 'smoke'  # 'full' after a successful smoke
assert MODE in ('smoke', 'full')
assert platform.system() == 'Linux' and Path('/kaggle/working').is_dir(), 'Use Kaggle CPU'
INPUT_ROOT = Path('/kaggle/input')
candidates = list(INPUT_ROOT.rglob('study.json'))
# Kaggle normally expands the Dataset ZIP. Also support a ZIP retained as a file.
if not candidates:
    archives = list(INPUT_ROOT.rglob('circuit-breaker-ab-input.zip'))
    assert len(archives) == 1, 'Add exactly one A/B Dataset'
    expanded = Path('/tmp') / ('circuit-ab-input-' + str(uuid.uuid4())); expanded.mkdir(mode=0o700)
    with zipfile.ZipFile(archives[0]) as z:
        assert sum(i.file_size for i in z.infolist()) < 200_000_000
        seen=set()
        for i in z.infolist():
            p=Path(i.filename)
            assert not p.is_absolute() and '..' not in p.parts and chr(92) not in i.filename and ':' not in i.filename
            assert i.filename not in seen; seen.add(i.filename)
            assert ((i.external_attr >> 16) & 0o170000) != 0o120000, 'No symlinks'
        z.extractall(expanded)
    candidates=list(expanded.rglob('study.json'))
assert len(candidates) == 1, 'Need exactly one study.json; remove old A/B Datasets'
study_path=candidates[0]; study=json.loads(study_path.read_text())
assert study['study']=='circuit-breaker-generation-ab-v1' and study['changed']==['packages/runtime/src/circuitBreaker.ts']
WORK = Path('/tmp') / ('circuit-ab-work-' + str(uuid.uuid4())); WORK.mkdir(mode=0o700)
roots={}
for variant in ('A','B'):
    source=study_path.parent/variant
    manifest=json.loads((source/'phase2-handoff-manifest.json').read_text())
    assert manifest['sourceHash']==study['sourceHashes'][variant] and manifest['manifestHash']==study['manifestHashes'][variant]
    dest=WORK/variant; dest.mkdir(mode=0o700)
    for f in manifest['files']:
        p=Path(f['path'])
        assert not p.is_absolute() and '..' not in p.parts and chr(92) not in f['path'] and ':' not in f['path']
        item=source/p
        assert not item.is_symlink() and item.resolve().is_relative_to(source.resolve())
        data=item.read_bytes()
        assert len(data)==f['bytes'] and hashlib.sha256(data).hexdigest()==f['sha256']
        target=dest/p; target.parent.mkdir(parents=True,exist_ok=True); target.write_bytes(data)
    shutil.copyfile(source/'phase2-handoff-manifest.json',dest/'phase2-handoff-manifest.json')
    roots[variant]=dest
assert {f['path']:f['sha256'] for f in json.loads((roots['A']/'phase2-handoff-manifest.json').read_text())['files'] if f['path'] not in study['changed']} == {f['path']:f['sha256'] for f in json.loads((roots['B']/'phase2-handoff-manifest.json').read_text())['files'] if f['path'] not in study['changed']}
print({'sourceHashes':study['sourceHashes'],'changed':study['changed'],'mode':MODE})
''')

md('''## Install native dependencies and build both variants
Private setup/runtime logs stay under `/tmp`; output exports only benchmark artifacts.
Node is pinned and its download checksum verified. PostgreSQL/Redis/RabbitMQ/Nginx versions are recorded.
Internet must be enabled for the saved version as well as the editor session.
Setup prints each stage, uses bounded waits and exports only safe error categories to `setup-diagnostic.json` on failure.
''')
base = json.loads((ROOT/'benchmarks/phase2/phase2-kaggle.ipynb').read_text(encoding='utf8'))
setup = next(''.join(c['source']) for c in base['cells'] if c['cell_type']=='code' and ''.join(c['source']).startswith('assert os.geteuid()'))
setup = setup[setup.index('# Chặn auto-start'):setup.index("if SOURCE_MODE == 'archive':")]
# Check Internet before the expensive reads from the mounted input Dataset.
helpers = (ROOT/'benchmarks/phase2/kaggle/circuit_ab_setup.py').read_text(encoding='utf8')
loader = ''.join(cells[1]['source'])
loader = loader.replace("INPUT_ROOT = Path('/kaggle/input')", helpers + "\nINPUT_ROOT = Path('/kaggle/input')", 1)
cells[1]['source'] = loader.splitlines(True)
setup = setup.replace("setup_command(['apt-get', 'update', '-qq'])", "setup_command(['apt-get', 'update', '-qq'], stage='apt-update', timeout=180)")
setup = setup.replace("'redis-server', 'nginx', 'ca-certificates', 'xz-utils'])", "'redis-server', 'nginx', 'ca-certificates', 'xz-utils'], stage='apt-install', timeout=900)")
setup = setup.replace("sums = urllib.request.urlopen(origin+'SHASUMS256.txt', timeout=30).read().decode()", "sums = node_sums")
setup = setup.replace("urllib.request.urlretrieve(origin+name, node_archive)", """print({'setup': 'node-download', 'status': 'START'}, flush=True)
try:
    with urllib.request.urlopen(origin+name, timeout=60) as response, node_archive.open('wb') as stream:
        shutil.copyfileobj(response, stream)
except Exception as error:
    setup_failure('node-download', error=error)
print({'setup': 'node-download', 'status': 'COMPLETE'}, flush=True)""")
setup = setup.replace("setup_command(['tar','-xJf',str(node_archive),'-C',str(SETUP)])", "setup_command(['tar','-xJf',str(node_archive),'-C',str(SETUP)], stage='node-extract', timeout=120)")
setup += '''for variant in ('A','B'):
    ROOT=roots[variant]
    setup_command(['node','tools/phase2/check-handoff.mjs','.',study['sourceHashes'][variant]], stage='manifest-'+variant, timeout=120, cwd=ROOT)
    setup_command(['npm','ci'], stage='npm-ci-'+variant, timeout=600, cwd=ROOT)
    setup_command(['npm','run','phase2:build'], stage='build-'+variant, timeout=600, cwd=ROOT)
setup_command([sys.executable,'-m','pip','install','-q','psutil==7.0.0'], stage='psutil', timeout=180)
for variant in ('A','B'):
    setup_command([sys.executable,'-m','unittest','discover','-s','benchmarks/phase2/kaggle','-p','test_resource_sampling.py','-v'],
                  stage='sampler-tests-'+variant, timeout=120, cwd=roots[variant])
VERSIONS={p:subprocess.check_output([p,*args],stderr=subprocess.STDOUT,text=True).strip() for p,args in {'node':['--version'],'psql':['--version'],'redis-server':['--version'],'nginx':['-v']}.items()}
VERSIONS['packages']=subprocess.check_output(['dpkg-query','-W','postgresql','rabbitmq-server','redis-server','nginx'],text=True).splitlines()
print({'versions':VERSIONS,'nodeArchiveSha256':expected})
'''
code(setup)
md('''## Run controlled probes then healthy load
Expected defect in A is a negative control. All shared checks and every B check must pass before healthy load.
Smoke failure, process/telemetry errors or reconciliation failures stop escalation. Results are retained.
Do not interpret fast 503 responses as improved successful-request latency.
''')
code('''sys.path.insert(0,str(roots['B']/'benchmarks/phase2/kaggle'))
from circuit_ab import execute
OUTPUT=Path('/kaggle/working')/('circuit-ab-results-'+str(uuid.uuid4()))
result=execute(roots,OUTPUT,MODE)
(OUTPUT/'environment.json').write_text(json.dumps({'study':study,'versions':VERSIONS,'nodeArchiveSha256':expected,'machine':platform.machine(),'cpus':os.cpu_count()},indent=2))
print({'status':result['status'],'mode':MODE,'cases':len(result['reports']),'capacityAccepted':False})
print(json.dumps(result.get('comparison',[]),indent=2))
''')
md('''## Download reports
Always export even on failure. COMPLETE means the experiment finished; smoke does not accept performance.
Only JSON/CSV/PNG from this run are exported. Private logs, fixture credentials, source and DB files stay out.
''')
code('''archive=OUTPUT.with_suffix('.zip')
with zipfile.ZipFile(archive,'x',zipfile.ZIP_DEFLATED) as z:
    for p in sorted(OUTPUT.rglob('*')):
        if p.is_file() and p.suffix in ('.json','.csv','.png'): z.write(p,p.relative_to(OUTPUT))
from IPython.display import FileLink, display
display(FileLink(str(archive)))
if result['status']!='COMPLETE': print('FAILED: inspect study-result.json; preserve reports, do not claim PASS')
''')
target=ROOT/'benchmarks/phase2/circuit-breaker-ab-kaggle.ipynb'
target.write_text(json.dumps(dict(cells=cells,metadata={'kernelspec':{'display_name':'Python 3','language':'python','name':'python3'},'language_info':{'name':'python'}},nbformat=4,nbformat_minor=5),ensure_ascii=False,indent=1)+'\n',encoding='utf8')
print(target)
