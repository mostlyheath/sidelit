"""Run with the freshly built host. Never attach to a user's running host."""
from contextlib import contextmanager
import gzip
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
BINARY = HERE.parents[1] / "host/target/debug/sidelit-host"

bridge = runpy.run_path(str(HERE / "bridge.py"))


@contextmanager
def isolated():
    with tempfile.TemporaryDirectory() as folder:
        base = Path(folder).resolve()
        root = base / "docs"
        root.mkdir()
        env = {"HOME": str(base), "XDG_RUNTIME_DIR": str(base), "XDG_STATE_HOME": str(base / "state"),
               "PATH": str(BINARY.parent) + os.pathsep + os.environ["PATH"]}
        with patch.dict(os.environ, env):
            host = subprocess.Popen([str(BINARY), "serve", "--root", str(root), "--listen", "127.0.0.1:0"],
                                    stdout=subprocess.PIPE)
            try:
                assert json.loads(host.stdout.readline())["port"] > 0
                yield root
            finally:
                host.terminate()
                host.wait(timeout=5)
                host.stdout.close()


@unittest.skipUnless(BINARY.exists(), "Build sidelit-host first")
class Bridge(unittest.TestCase):
    def test_bridge_does_not_retry_denied_paths(self):
        with isolated() as root:
            outside = root.parent / "outside.md"
            outside.write_text("do not read")
            with self.assertRaises(subprocess.CalledProcessError):
                bridge["snapshot"](outside)

    @unittest.skipUnless((HERE.parent / "tern-scorro/generated/reader.html").exists(), "Build Tern assets first")
    def test_tern_host_is_authoritative(self):
        tern = runpy.run_path(str(HERE.parent / "tern-scorro/scorro.py"))
        with isolated() as root:
            doc = root / "report.md"
            doc.write_text("inside the root")
            outside = root.parent / "outside.md"
            outside.write_text("do not read")
            self.assertIn(b"inside the root", gzip.decompress(tern["prepare"](doc, True)[0]))
            with self.assertRaises(subprocess.CalledProcessError):
                tern["prepare"](outside, True)
            pdf = root / "report.pdf"
            pdf.write_bytes(b"%PDF-1.7\n" + b"\xff" * 1048576)
            self.assertEqual(bridge["snapshot"](pdf), pdf.read_bytes())

    @unittest.skipUnless(sys.platform == "linux" and os.access("/dev/shm", os.W_OK), "Linux tmpfs")
    def test_bb_handoff_is_private_and_removed_on_success_and_failure(self):
        with isolated() as root:
            doc = root / "report.md"
            doc.write_text("# Reading")
            real = subprocess.run
            seen = []

            def run(args, **options):
                if args[0] != "bb":
                    return real(args, **options)
                self.assertEqual(args[1:4], ["thread", "open", "thr_test"])
                staged = Path(args[4])
                seen.append(staged)
                self.assertEqual(staged.parent.stat().st_mode & 0o777, 0o700)
                self.assertEqual(staged.stat().st_mode & 0o777, 0o600)
                if len(seen) > 1:
                    raise subprocess.CalledProcessError(1, "bb")
                self.assertEqual(staged.read_bytes(), doc.read_bytes())

            with patch.object(subprocess, "run", run):
                bridge["bb_snapshot"](doc, "thr_test")
                with self.assertRaises(subprocess.CalledProcessError):
                    bridge["bb_snapshot"](doc, "thr_test")
            with patch.object(subprocess, "run", lambda args, **kw: real(args, **kw) if args[0] != "bb"
                              else seen.append(Path(args[4]))), patch("select.select", return_value=([], [], [])):
                with self.assertRaises(TimeoutError):
                    bridge["bb_snapshot"](doc, "thr_test")
            self.assertEqual(len(seen), 3)
            self.assertTrue(all(not f.parent.exists() for f in seen))
