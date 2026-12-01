"""Setup helpers embedded in the Kaggle notebook, outside the A/B snapshots."""
import json
import re
import socket
import time

assert os.geteuid() == 0, 'Cell cài apt cần quyền root của phiên Kaggle'
SETUP = Path('/tmp') / ('pet-phase2-setup-' + str(uuid.uuid4()))
SETUP.mkdir(mode=0o700)
SETUP_REPORT = Path('/kaggle/working/setup-diagnostic.json')


def setup_failure(stage, *, returncode=None, timed_out=False, error_type=None, error=None):
    # Export categories only: package/build logs can contain credentials.
    log_path = SETUP / 'setup.log'
    tail = ''
    if log_path.exists():
        with log_path.open('rb') as stream:
            stream.seek(max(0, log_path.stat().st_size - 131072))
            tail = stream.read().decode('utf-8', errors='replace').lower()
    patterns = {
        'dns': r'temporary failure resolving|could not resolve|name or service not known',
        'network': r'failed to fetch|could not connect|network is unreachable|connection timed out',
        'package-index': r'unable to locate package|has no installation candidate',
        'dependency-conflict': r'unmet dependencies|held broken packages',
        'dpkg': r'dpkg: error|sub-process /usr/bin/dpkg returned',
        'disk-space': r'no space left on device|not enough free space',
    }
    reason = getattr(error, 'reason', error)
    errno = getattr(reason, 'errno', None)
    http_status = getattr(error, 'code', None)
    categories = [name for name, pattern in patterns.items() if re.search(pattern, tail)]
    if isinstance(reason, socket.gaierror) and 'dns' not in categories:
        categories.append('dns')
    report = dict(status='FAILED', stage=stage, returncode=returncode,
                  timed_out=timed_out, error_type=error_type,
                  categories=categories)
    if error is not None:
        report.update(error_type=type(error).__name__, reason_type=type(reason).__name__,
                      errno=errno if isinstance(errno, int) else None,
                      http_status=http_status if isinstance(http_status, int) else None)
    SETUP_REPORT.write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(report, flush=True)
    raise RuntimeError(f'Setup failed at {stage}; see setup-diagnostic.json. Detailed logs stay private in /tmp.') from None


def setup_command(args, *, stage, timeout=600, **kwargs):
    print({'setup': stage, 'status': 'START'}, flush=True)
    started = time.monotonic()
    kwargs.setdefault('env', {**os.environ, 'DEBIAN_FRONTEND': 'noninteractive'})
    try:
        with (SETUP / 'setup.log').open('a', encoding='utf-8') as log:
            result = subprocess.run(args, stdout=log, stderr=subprocess.STDOUT,
                                    timeout=timeout, **kwargs)
    except subprocess.TimeoutExpired:
        setup_failure(stage, timed_out=True, error_type='TimeoutExpired')
    except OSError as error:
        setup_failure(stage, error=error)
    if result.returncode:
        setup_failure(stage, returncode=result.returncode)
    print({'setup': stage, 'status': 'COMPLETE',
           'seconds': round(time.monotonic() - started, 1)}, flush=True)


print({'setup': 'network', 'status': 'START'}, flush=True)
try:
    with urllib.request.urlopen('https://nodejs.org/dist/v24.16.0/SHASUMS256.txt', timeout=20) as response:
        node_sums = response.read().decode()
except Exception as error:
    setup_failure('network', error=error)
print({'setup': 'network', 'status': 'COMPLETE'}, flush=True)
