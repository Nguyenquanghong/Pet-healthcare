import contextlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import psutil
from benchmark import read_process_resources, sample_resources


def process(pid, cpu=3, rss=100):
    item = Mock(pid=pid)
    item.oneshot.side_effect = contextlib.nullcontext
    item.cpu_times.return_value = SimpleNamespace(user=cpu, system=1)
    item.memory_info.return_value = SimpleNamespace(rss=rss)
    item.children.return_value = []
    item.is_running.return_value = True
    item.status.return_value = psutil.STATUS_RUNNING
    return item


class ResourceSamplingTests(unittest.TestCase):
    def test_live_children_are_included(self):
        root = process(100)
        root.children.return_value = [process(101, cpu=7, rss=200)]
        self.assertEqual(read_process_resources(root, include_children=True), (12, 300, 0))
        root.children.assert_called_once_with(recursive=True)
        root.cpu_times.assert_called_once()

    def test_child_exit_at_either_counter_does_not_discard_root_or_add_partial_cpu(self):
        for method in ('cpu_times', 'memory_info'):
            with self.subTest(method=method):
                root, child = process(100), process(101, cpu=1000)
                getattr(child, method).side_effect = psutil.NoSuchProcess(101)
                root.children.return_value = [child, process(102, cpu=7, rss=200)]
                self.assertEqual(read_process_resources(root, include_children=True), (12, 300, 1))

    def test_access_denied_on_root_or_child_remains_an_error(self):
        for denied_pid in (100, 101):
            with self.subTest(pid=denied_pid):
                root, child = process(100), process(101)
                (root if denied_pid == 100 else child).memory_info.side_effect = psutil.AccessDenied(denied_pid)
                root.children.return_value = [child]
                with self.assertRaises(psutil.AccessDenied):
                    read_process_resources(root, include_children=True)

    def test_root_missing_dead_zombie_or_reused_remains_an_error(self):
        for state in ('missing', 'dead', 'zombie', 'reused'):
            with self.subTest(state=state):
                root = process(100)
                if state == 'missing': root.cpu_times.side_effect = psutil.NoSuchProcess(100)
                if state == 'dead': root.status.return_value = psutil.STATUS_DEAD
                if state == 'zombie': root.status.return_value = psutil.STATUS_ZOMBIE
                if state == 'reused': root.is_running.return_value = False
                with self.assertRaises(psutil.NoSuchProcess): read_process_resources(root, include_children=True)

    def test_single_process_sample_does_not_enumerate_children(self):
        root = process(100)
        self.assertEqual(read_process_resources(root), (4, 100, 0))
        root.children.assert_not_called()

    def test_collector_preserves_root_identity_and_records_fatal_errors(self):
        for failure in (psutil.NoSuchProcess(100), psutil.AccessDenied(100), psutil.AccessDenied(101)):
            with self.subTest(error=type(failure).__name__, pid=failure.pid), tempfile.TemporaryDirectory() as directory:
                private = Path(directory); (private/'pgdata').mkdir()
                (private/'pgdata/postmaster.pid').write_text('100\n')
                stack = SimpleNamespace(private=private, processes=[], fixture={'processes':[], 'metrics':[]})
                root, generator = process(100), process(os.getpid())
                root.memory_info.side_effect = [SimpleNamespace(rss=100), failure]
                factory = Mock(side_effect=lambda pid: root if pid == 100 else generator)
                stop = Mock(); stop.is_set.side_effect = [False, False, True]
                rows = []
                with patch('psutil.Process', factory): sample_resources(stack, stop, rows, [])
                self.assertEqual(sum(call.args == (100,) for call in factory.call_args_list), 1)
                pg = [r for r in rows if r['component'] == 'postgres']
                self.assertNotIn('error', pg[0])
                self.assertEqual(pg[1]['error'], 'process_unavailable')
                self.assertEqual(pg[1]['failed_pid'], failure.pid)
                self.assertEqual(pg[1]['error_reason'], 'access_denied' if isinstance(failure, psutil.AccessDenied) else 'root_unavailable')

    def test_real_exited_child_does_not_mask_healthy_parent(self):
        child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            descendant = psutil.Process(child.pid)
            child.terminate(); child.wait(timeout=10)
            root = psutil.Process(os.getpid())
            with patch.object(root, 'children', return_value=[descendant]):
                cpu, rss, exits = read_process_resources(root, include_children=True)
            self.assertGreaterEqual(cpu, 0)
            self.assertGreater(rss, 0)
            self.assertEqual(exits, 1)
        finally:
            if child.poll() is None: child.kill(); child.wait(timeout=10)


if __name__ == '__main__': unittest.main()
