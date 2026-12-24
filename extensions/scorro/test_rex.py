"""Exercise the real Lua action on an isolated local Unix socket and fixture."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest

HERE = Path(__file__).resolve().parent


def until(check):
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if check():
            return
        time.sleep(.1)
    raise AssertionError("Expected Rex state did not appear")


class Rex(unittest.TestCase):
    def test_open(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            fixture = root / "A report $1.md"
            text = "# Scorro fixture\n\n**Opening** paragraph 🙂\n\n" + "More text.\n\n" * 300 + "Unique needle\n"
            fixture.write_text(text)
            config = root / "init.lua"
            config.touch()
            socket = str(root / "rex.sock")
            env = dict(HOME=name, XDG_RUNTIME_DIR=name, PATH=os.environ["PATH"], TERM="xterm-256color", LANG="en_US.UTF-8",
                       REX_CONFIG=str(config), REX_SERVER="unix://" + socket)
            server = subprocess.Popen(["rex", "server", "run", "--listen", "unix://" + socket,
                                       "--state-dir", str(root / "state"), "--config", str(config)],
                                      cwd=root, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                until(lambda: Path(socket).exists() and server.poll() is None)

                def rex(*cmd):
                    return subprocess.check_output(["rex", "--autostart=false", "--server", socket, *cmd],
                                                   env=env, cwd=root, timeout=10, text=True).strip()

                session = rex("new", "--shell=none", "--", "sleep", "60")

                def blocks():
                    return rex("block", "list", "--session", session, "--quiet", "--short=false").splitlines()

                anchor, = blocks()
                env.update(REX_SESSION=session, REX_BLOCK=anchor)
                subprocess.run([sys.executable, "-I", str(HERE / "open.py"), str(fixture)], check=True, cwd=root, env=env)
                pane, = set(blocks()) - {anchor}

                def screen():
                    return rex("capture", "-b", pane, "--trim")

                until(lambda: "Opening paragraph" in screen())
                rex("send", "-b", pane, "/needle")
                rex("send-key", "-b", pane, "Enter")
                until(lambda: "Unique needle" in screen() and "1/1" in screen())
                rex("send", "-b", pane, "q")
                until(lambda: blocks() == [anchor])
                self.assertEqual(fixture.read_text(), text)
            finally:
                server.terminate()
                server.wait(timeout=10)


if __name__ == "__main__":
    unittest.main()
