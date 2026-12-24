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
    def test_refresh_pins_instance_path_and_revision_across_two_hosts(self):
        with isolated() as root:
            doc = root / "same.md"
            doc.write_text("one")
            first = bridge["TextSession"](doc)
            self.assertEqual(first.read(), "one")
            self.assertIsNone(first.read())
            previous = dict(first.state)
            other = root / "other.md"
            other.write_text("one")
            changed = bridge["TextSession"](other)
            changed.state = previous
            with self.assertRaises(subprocess.CalledProcessError):
                changed.read()
            with isolated() as second:
                file = second / "same.md"
                file.write_text("two")
                reader = bridge["TextSession"](file)
                self.assertEqual(reader.read(), "two")
                # Same target and hash but a different running host.
                reader.state["instance"] = previous["instance"]
                with self.assertRaises(subprocess.CalledProcessError):
                    reader.read()
            doc.write_text("new 🙂")
            self.assertEqual(first.read(), "new 🙂")
            doc.unlink()
            doc.symlink_to(other)
            with self.assertRaises(subprocess.CalledProcessError):
                first.read()
            self.assertEqual(first.state["path"], str(doc))
            with self.assertRaises(ValueError):
                bridge["TextSession"](root / "report.pdf")

    def test_session_scopes_checks_and_revisits_to_the_selected_host(self):
        with isolated() as root:
            a, b = root / "one.md", root / "two.md"
            a.write_text("one")
            docs = bridge["Documents"]([a, b])
            self.assertEqual(docs.select(0), "one")
            for target in (-1, True, 2, "1"):
                with self.assertRaises(ValueError):
                    docs.select(target)
            with self.assertRaises(subprocess.CalledProcessError):
                docs.select(1)
            self.assertEqual(docs.index, 0)
            b.write_text("two")
            self.assertEqual(docs.select(1), "two")
            a.write_text("updated one")
            self.assertFalse(docs.client.changed())
            b.write_text("updated two")
            self.assertTrue(docs.client.changed())
            self.assertTrue(docs.client.changed())
            self.assertEqual(docs.select(1), "updated two")
            self.assertFalse(docs.client.changed())
            self.assertEqual(docs.select(0), "updated one")
            with isolated() as second:
                replacement = second / "two.md"
                replacement.write_text("replacement")
                docs.files[1] = bridge["TextSession"](replacement)
                with self.assertRaises(subprocess.CalledProcessError):
                    docs.select(1)
                self.assertEqual(docs.index, 0)
            for paths in ([], [a, a], [root / f"{n}.md" for n in range(17)], [a, root / "b.pdf"]):
                with self.assertRaises(ValueError):
                    bridge["Documents"](paths)

    @unittest.skipUnless((HERE.parent / "tern-scorro/generated/reader.html").exists(), "Build Tern assets first")
    def test_session_keys_rotate_and_denial_ends_refresh(self):
        from urllib.request import urlopen, Request
        from urllib.error import HTTPError
        tern = runpy.run_path(str(HERE.parent / "tern-scorro/scorro.py"))
        with isolated() as root:
            doc = root / "review.md"
            doc.write_text("first")
            session = tern["Refresh"](doc)
            with tern["handoff"](doc, True, session=session) as url:
                origin = url.rsplit("/", 1)[0]
                def request(key):
                    return Request(origin + "/" + key, method="POST", headers={"X-Scorro": "refresh"})

                def denied(req, code):
                    with self.assertRaises(HTTPError) as error:
                        urlopen(req, timeout=3)
                    self.assertEqual(error.exception.code, code)
                    error.exception.close()

                old = request(session.key)
                denied(old, 404)
                with urlopen(url, timeout=3) as response:
                    page = gzip.decompress(response.read())
                    for private in [str(doc), session.client.state["instance"], session.client.state["hash"]]:
                        self.assertNotIn(private.encode(), page)
                denied(url, 404)
                denied(old.full_url, 404)
                with urlopen(old, timeout=3) as response:
                    self.assertIsNone(json.load(response)["text"])
                denied(old, 404)
                doc.write_text("second")
                with urlopen(request(session.key), timeout=3) as response:
                    reply = json.load(response)
                    self.assertEqual(reply["text"], "second")
                    self.assertEqual(reply["proof"], session.proof)
                doc.unlink()
                denied(request(reply["key"]), 410)
                self.assertTrue(session.closed.wait(1))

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

    @unittest.skipUnless(sys.platform == "linux" and os.access("/dev/shm", os.W_OK)
                         and (HERE.parent / "bb-plugin-scorro/dist/host.js").exists(), "Build bb on Linux")
    def test_bb_worker_rotates_tickets_and_cannot_choose_a_path(self):
        with isolated() as root:
            doc = root / "hosted.md"
            doc.write_text("# Initial")
            real = subprocess.run
            descriptors = []

            def opened(args, **kwargs):
                if args[0] != "bb":
                    return real(args, **kwargs)
                staged = Path(args[4])
                self.assertTrue(staged.parent.name.startswith("scorro-session-"))
                self.assertEqual(staged.stat().st_mode & 0o777, 0o600)
                descriptors.append(json.loads(staged.read_bytes()))

            with patch.object(subprocess, "run", opened):
                bridge["bb_snapshot"](doc, "thr_test", session=True)
            first, = descriptors
            self.assertEqual(set(first), {"v", "ticket"})

            def redeem(ticket, ok=False):
                result = real(["sidelit-host", "snapshot", "--redeem"], input=ticket.encode(),
                              capture_output=True, timeout=10)
                if ok:
                    self.assertEqual(result.returncode, 0)
                    return json.loads(result.stdout)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, b"")

            with isolated():
                redeem(first["ticket"])
            worker = """
import entry from "./dist/host.js";
import server from "./dist/server.js";
import { readFileSync } from "node:fs";
const ticket = readFileSync(0, "utf8");
const signal = new AbortController().signal;
let handlers;
server({
  hosts: { experimental_client: () => ({ call(method, input, options) {
    if (options.hostId !== "test") throw Error();
    return entry.handlers[method](entry.contract[method].input.parse(input), { signal });
  } }) },
  rpc: { register(contract, implementation) {
    if (contract.redeem.input.safeParse({ ticket, hostId: "test", path: "/other" }).success) throw Error();
    handlers = implementation;
  } },
});
const result = await handlers.redeem({ hostId: "test", ticket },
  { experimental_signal: signal, experimental_caller: { kind: "client" } });
process.stdout.write(JSON.stringify(result));
"""
            result = real(["node", "--input-type=module", "-e", worker], cwd=HERE.parent / "bb-plugin-scorro",
                          input=first["ticket"].encode(), capture_output=True, check=True, timeout=15)
            second = json.loads(result.stdout)
            self.assertEqual(set(second), {"v", "ticket", "text"})
            self.assertEqual(second["text"], "# Initial")
            redeem(first["ticket"])
            doc.write_text("# Revised")
            third = redeem(second["ticket"], True)
            self.assertEqual(third["text"], "# Revised")
            doc.unlink()
            redeem(third["ticket"])
            doc.write_text("returned")
            redeem(third["ticket"])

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
