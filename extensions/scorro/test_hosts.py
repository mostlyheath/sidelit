"""Host handoff, isolation and failure paths using generated files only."""
import json
import os
from pathlib import Path
import runpy
import stat
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import unquote, urlparse

HERE = Path(__file__).resolve().parent
command = runpy.run_path(str(HERE / "open.py"))["command"]
tern = runpy.run_path(str(HERE.parent / "tern-scorro/scorro.py"))
reader = runpy.run_path(str(HERE.parent / "rex-scorro/reader.py"))


class Hosts(unittest.TestCase):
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

    def test_tern_only_releases_its_own_block_and_removes_private_copy(self):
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
                        page = Path(unquote(urlparse(args["url"]).path))
                        self.assertEqual(stat.S_IMODE(page.stat().st_mode), 0o600)
                        self.assertEqual(stat.S_IMODE(page.parent.stat().st_mode), 0o700)
                        self.assertIn("SAMPLE_BODY", page.read_text())
                        pages.append(page)
                        return {"block": 31}
                    self.assertEqual(args, {"block": 31})
                    if op == "state":
                        if failure:
                            raise TimeoutError()
                        return {"url": pages[0].as_uri(), "title": "Scorro · Ready"}

                show = tern["show"]
                with patch.dict(show.__globals__, {"browser": browser}):
                    if failure:
                        with self.assertRaises(TimeoutError):
                            show(doc, 17)
                    else:
                        show(doc, 17)
                self.assertEqual(events, ["open", "state", "release"])
                self.assertFalse(pages[0].parent.exists())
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
