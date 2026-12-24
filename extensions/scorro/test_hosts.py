"""Host handoff, isolation and failure paths using generated files only."""
import json
import os
from pathlib import Path
import runpy
import socket
from concurrent.futures import ThreadPoolExecutor
import gzip
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlparse
from urllib.error import HTTPError
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
command = runpy.run_path(str(HERE / "open.py"))["command"]
tern = runpy.run_path(str(HERE.parent / "tern-scorro/scorro.py"))
reader = runpy.run_path(str(HERE.parent / "rex-scorro/reader.py"))


class Hosts(unittest.TestCase):
    def test_partial_tern_request_cannot_block_or_replay_the_page(self):
        with tempfile.TemporaryDirectory() as folder:
            doc = Path(folder).resolve() / "note.md"
            doc.write_text("Only once")
            with tern["handoff"](doc) as url:
                target = urlparse(url)
                with socket.create_connection((target.hostname, target.port), timeout=2) as idle:
                    idle.sendall(f"GET {target.path} HTTP/1.0\r\n".encode())

                    def fetch():
                        try:
                            with urlopen(url, timeout=2) as response:
                                return b"Only once" in gzip.decompress(response.read())
                        except HTTPError as error:
                            error.close()
                            return False
                        except OSError:
                            return False

                    with ThreadPoolExecutor(2) as pool:
                        results = [pool.submit(fetch) for _ in range(2)]
                        self.assertEqual(sum(result.result() for result in results), 1)

    def test_address_initiating_pane(self):
        path = Path("/tmp/a file $(echo test).md")
        self.assertEqual(command("bb", path, {"BB_THREAD_ID": "thr_test"}),
                         ["bb", "thread", "open", "thr_test", str(path), "--split", "right"])
        args = command("rex", path, {"REX_BLOCK": "block", "REX_SESSION": "session"})
        self.assertEqual(json.loads(args[-1])["anchor"], "block")
        self.assertEqual(json.loads(args[-1])["path"], str(path))
        for host in ["bb", "rex", "tern"]:
            with self.assertRaises(ValueError):
                command(host, path, {})

        pdf = Path("/tmp/Remote document.PDF")
        self.assertEqual(command("tern", pdf, {"TERN_PANE": "19"})[-1], str(pdf))
        self.assertEqual(command("tern", pdf, {"TERN_PANE": "19"}, "sidelit")[-1], "--sidelit")
        with self.assertRaises(ValueError):
            command("rex", path, {"REX_SESSION":"one","REX_BLOCK":"two"}, "sidelit")
        self.assertIn(str(pdf), command("bb", pdf, {"BB_THREAD_ID": "thread"}))
        with self.assertRaises(ValueError):
            command("rex", pdf, {"REX_SESSION": "session", "REX_BLOCK": "block"})

    def test_tern_only_releases_its_own_block_and_expires_the_url(self):
        for failure in [False, True]:
            with tempfile.TemporaryDirectory() as folder:
                doc = Path(folder) / "note.md"
                doc.write_text("SAMPLE_BODY")
                events = []
                pages = []

                def browser(op, **args):
                    events.append(op)
                    self.assertNotIn("SAMPLE_BODY", str(args))
                    if op == "open":
                        self.assertEqual((args["owner"], args["how"]), (17, "beside"))
                        url = args["url"]
                        pages.append(url)
                        self.assertEqual(urlparse(url).hostname, "127.0.0.1")
                        self.assertNotIn("note.md", url)
                        with self.assertRaises(HTTPError) as error:
                            urlopen(url + "/another", timeout=2)
                        self.assertEqual(error.exception.code, 404)
                        error.exception.close()
                        if not failure:
                            with urlopen(url, timeout=2) as response:
                                self.assertEqual(response.headers["Cache-Control"], "no-store")
                                self.assertIn(b"SAMPLE_BODY", gzip.decompress(response.read()))
                        return {"block": 31}
                    self.assertEqual(args, {"block": 31})
                    if op == "state":
                        if failure:
                            raise TimeoutError()
                        return {"url": pages[0], "title": "Scorro · Ready"}

                show = tern["show"]
                with patch.dict(show.__globals__, {"browser": browser}):
                    if failure:
                        with self.assertRaises(TimeoutError):
                            show(doc, 17)
                    else:
                        show(doc, 17)
                self.assertEqual(events, ["open", "state", "release"])
                with self.assertRaises(OSError):
                    urlopen(pages[0], timeout=2)
                self.assertEqual(doc.read_text(), "SAMPLE_BODY")

    def test_snapshot_guards(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            source = root / "doc.md"
            source.write_text("original")
            (root / "link.md").symlink_to(source)
            (root / "dir").symlink_to(root)
            (root / "large.md").write_bytes(b"x" * (4194304 + 1))
            (root / "invalid.md").write_bytes(b"\xff")
            (root / "binary.md").write_bytes(b"x\0y")
            os.mkfifo(root / "pipe.md")
            for path in ["link.md", "dir/doc.md", "large.md", "invalid.md", "binary.md", "pipe.md", "doc.html"]:
                with self.assertRaises((OSError, ValueError)):
                    tern["read_markdown"](root / path)

    def test_pdf_snapshot_guards(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder).resolve() / "new.pdf"
            path.write_bytes(b"%PDF-1.7\n\xff\0")
            self.assertEqual(tern["read_pdf"](path), path.read_bytes())
            alias = path.with_name("alias.pdf")
            alias.symlink_to(path)
            with self.assertRaises(OSError):
                tern["read_pdf"](alias)
            with path.open("ab") as stream:
                stream.truncate(64 * 1024 * 1024 + 1)
            with self.assertRaises(ValueError):
                tern["read_pdf"](path)
            path.write_bytes(b"not a PDF")
            with self.assertRaises(ValueError):
                tern["read_pdf"](path)

    def test_terminal_control_filter_and_unicode_coordinates(self):
        self.assertNotIn("\x1b", reader["safe"]("\x1b[2J"))
        self.assertNotIn("\u202e", reader["safe"]("\u202e"))
        text = "Tiny 🙂 wide example " * 100
        parts = list(reader["wrap"](text, 18))
        self.assertEqual("".join(parts), text)
        engine = reader["Engine"]()
        try:
            self.assertEqual(engine.call("open", "🙂 **Hello**")[0], ["paragraph", "🙂 Hello"])
            self.assertEqual(engine.call("find", "hello")["matches"], [{"block": 0, "start": 3, "end": 8}])
        finally:
            engine.close()
