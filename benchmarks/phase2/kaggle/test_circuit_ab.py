import ast
import contextlib
import io
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock
from urllib.error import URLError
import threading
from benchmark import Client
from circuit_ab import schedule, compare


class CircuitABTests(unittest.TestCase):
    def setup_helpers(self, directory, runner):
        path = Path(__file__).with_name('circuit_ab_setup.py')
        tree = ast.parse(path.read_text(encoding='utf-8'))
        functions = ast.Module(body=[n for n in tree.body if isinstance(n, ast.FunctionDef)], type_ignores=[])
        scope = dict(SETUP=Path(directory), SETUP_REPORT=Path(directory)/'setup-diagnostic.json',
                     os=os, time=time, re=re, json=json, socket=socket,
                     subprocess=SimpleNamespace(run=runner, STDOUT=subprocess.STDOUT,
                                                TimeoutExpired=subprocess.TimeoutExpired))
        exec(compile(functions, str(path), 'exec'), scope)
        return scope

    def test_setup_failure_exports_categories_without_private_logs(self):
        secret = 'fixture-password-never-export'
        def fail_command(args, **kwargs):
            kwargs['stdout'].write(f'postgresql://owner:{secret}@localhost/db\nTemporary failure resolving mirror\n')
            self.assertEqual(kwargs['env']['DEBIAN_FRONTEND'], 'noninteractive')
            return SimpleNamespace(returncode=100)
        with tempfile.TemporaryDirectory() as directory:
            scope = self.setup_helpers(directory, fail_command)
            output = io.StringIO()
            with contextlib.redirect_stdout(output), self.assertRaises(RuntimeError) as error:
                scope['setup_command'](['apt-get', 'install', secret], stage='apt-install')
            report = scope['SETUP_REPORT'].read_text(encoding='utf-8')
            self.assertNotIn(secret, output.getvalue()+report+str(error.exception))
            self.assertIn(secret, (Path(directory)/'setup.log').read_text(encoding='utf-8'))
            self.assertEqual(json.loads(report)['categories'], ['dns'])
            self.assertEqual(json.loads(report)['returncode'], 100)

    def test_setup_timeout_is_reported_without_command_arguments(self):
        secret = 'private-argument-never-export'
        runner = Mock(side_effect=subprocess.TimeoutExpired(['npm', secret], 3))
        with tempfile.TemporaryDirectory() as directory:
            scope = self.setup_helpers(directory, runner)
            output = io.StringIO()
            with contextlib.redirect_stdout(output), self.assertRaises(RuntimeError) as error:
                scope['setup_command'](['npm', secret], stage='npm-ci-A', timeout=3)
            report = scope['SETUP_REPORT'].read_text(encoding='utf-8')
            self.assertNotIn(secret, output.getvalue()+report+str(error.exception))
            self.assertTrue(json.loads(report)['timed_out'])
            self.assertEqual(runner.call_args.kwargs['timeout'], 3)

    def test_network_failure_preserves_dns_code_without_exception_text(self):
        secret = 'private-error-message-never-export'
        with tempfile.TemporaryDirectory() as directory:
            scope = self.setup_helpers(directory, Mock())
            output = io.StringIO()
            with contextlib.redirect_stdout(output), self.assertRaises(RuntimeError) as error:
                scope['setup_failure']('network', error=URLError(socket.gaierror(socket.EAI_AGAIN, secret)))
            report = scope['SETUP_REPORT'].read_text(encoding='utf-8')
            self.assertNotIn(secret, output.getvalue()+report+str(error.exception))
            data = json.loads(report)
            self.assertEqual(data['errno'], socket.EAI_AGAIN)
            self.assertEqual(data['reason_type'], 'gaierror')
            self.assertEqual(data['categories'], ['dns'])

    def test_schedule_is_balanced_and_smoke_first(self):
        full = schedule('full')
        self.assertEqual([c['variant'] for c in full[:4]], ['A', 'A', 'B', 'B'])
        self.assertEqual([c['profile'] for c in full[:2]], ['mixed', 'clinic_write'])
        for rate in (20, 40):
            members = [c for c in full if c['stage'] == 'measured' and c['rate'] == rate]
            self.assertEqual([c['variant'] for c in members], list('ABBAAB'))
            self.assertTrue(all(c['seconds'] == 450 and c['warmup'] == 120 for c in members))
        self.assertEqual(len(schedule('smoke')), 4)
        with self.assertRaises(ValueError): schedule('stress')

    def test_low_samples_and_regression_cannot_pass(self):
        reports = []
        for v in 'ABBAAB':
            reports.append(dict(variant=v, stage='measured', rate=20, report={'summary':[
                dict(operation='read', success=1200, success_rps=3,
                     p95_success_ms=100 if v == 'A' else 115, threshold_result='PASS_IN_SCOPE')]}))
        self.assertEqual(compare(reports)[0]['assessment'], 'REGRESSION')
        reports[0]['report']['summary'][0]['success'] = 999
        self.assertEqual(compare(reports)[0]['assessment'], 'INSUFFICIENT_OR_INVALID')
        self.assertEqual(compare(reports[:2])[0]['assessment'], 'INSUFFICIENT_OR_INVALID')

    def test_notebook_code_compiles_without_executing_setup(self):
        notebook = Path(__file__).parents[1] / 'circuit-breaker-ab-kaggle.ipynb'
        data = json.loads(notebook.read_text(encoding='utf8'))
        for cell in data['cells']:
            if cell['cell_type'] == 'code':
                self.assertEqual(cell['outputs'], [])
                compile(''.join(cell['source']), str(notebook), 'exec')

    def test_write_load_uses_fixed_spa_slots_without_warmup_collisions(self):
        client = Client.__new__(Client)
        client.actors = [dict(id='owner', token='fixture', pets=[dict(id=str(i)) for i in range(21)])]
        client.lock = threading.Lock(); client.offset = 0; client.cooldowns = {}
        client.created = []; client.write_attempts = []
        seen = set()
        def request(method, path, body, token, key):
            self.assertEqual(method, 'POST')
            self.assertIn(body['time'], ('09:00','10:30','13:30','15:00','16:30'))
            slot = (body['date'], body['time'])
            self.assertNotIn(slot, seen); seen.add(slot)
            return 201, {'appointment': {'id': str(len(seen))}}, {}
        client.request = request
        for _ in range(2):
            call = client.workload('clinic_write')
            for i in range(1000): self.assertEqual(call(i)['outcome'], 'success')


if __name__ == '__main__': unittest.main()
