"""Read through the installed Rust client and the existing same-user Sidelit Host."""
import ctypes
import json
import re
import os
import select
from pathlib import Path
import subprocess
import sys
import tempfile


def snapshot(path: Path):
    if not path.is_absolute() or ".." in path.parts or path.suffix.lower() not in {".md", ".markdown", ".pdf"}:
        raise ValueError()
    pdf = path.suffix.lower() == ".pdf"
    limit = (64 if pdf else 4) * 1024 * 1024
    result = subprocess.run(["sidelit-host", "snapshot", "--", str(path)],
                            capture_output=True, check=True, timeout=30)
    data = result.stdout
    if len(data) > limit or (pdf and not data.startswith(b"%PDF-")) or (not pdf and b"\0" in data):
        raise ValueError()
    return data


class TextSession:
    """The adapter holds one fixed target and a host-issued conditional read state."""
    def __init__(self, path):
        if not path.is_absolute() or ".." in path.parts or path.suffix.lower() not in {".md", ".markdown"}:
            raise ValueError()
        self.path = path
        self.state = {"v": 1}

    def _request(self, state):
        result = subprocess.run(["sidelit-host", "snapshot", "--session", "--", str(self.path)],
                                input=json.dumps(state, ensure_ascii=False).encode(),
                                capture_output=True, check=True, timeout=12)
        reply = json.loads(result.stdout)
        if not isinstance(reply, dict) or reply.get("v") != 1:
            raise ValueError()
        return reply

    def changed(self):
        reply = self._request({**self.state, "checkOnly": True})
        if reply.get("instance") != self.state["instance"] or type(reply.get("changed")) is not bool:
            raise ValueError()
        return reply["changed"]

    def read(self):
        reply = self._request(self.state)
        instance, revision = reply.get("instance"), reply.get("hash")
        if (not isinstance(instance, str) or not re.fullmatch(r"[A-Za-z0-9+/]{32}", instance)
                or not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{64}", revision)
                or instance != self.state.get("instance", instance)):
            raise ValueError()
        if reply.get("unchanged") is True:
            if revision != self.state.get("hash") or "text" in reply:
                raise ValueError()
            return None
        text = reply.get("text")
        if not isinstance(text, str) or "\0" in text or len(text.encode()) > 4194304:
            raise ValueError()
        self.state = {"v": 1, "path": str(self.path), "instance": instance, "hash": revision}
        return text.removeprefix("\ufeff")


class Documents:
    """A bounded launcher-selected set. Requests contain indices, never file paths."""
    def __init__(self, paths):
        if not 1 <= len(paths) <= 16 or len(set(paths)) != len(paths):
            raise ValueError()
        self.files = [TextSession(path) for path in paths]
        self.index = 0

    @property
    def client(self):
        return self.files[self.index]

    def select(self, index):
        if type(index) is not int or not 0 <= index < len(self.files):
            raise ValueError()
        if index == self.index:
            return self.client.read()
        # Revisit by reading fresh bytes. Keep no second document in the adapter.
        candidate = TextSession(self.files[index].path)
        candidate.state.update(instance=self.client.state["instance"], path=str(candidate.path))
        text = candidate.read()
        if text is None:
            raise ValueError()
        self.files[index] = candidate
        self.index = index
        return text


def bb_snapshot(path, thread, session=False):
    """bb's file opener needs a path. Use a private, temporary Linux memory file."""
    root = Path("/dev/shm")
    if sys.platform != "linux" or root.is_symlink() or not any(
        line.split()[1:3] == [str(root), "tmpfs"]
        for line in Path("/proc/self/mounts").read_text().splitlines()
    ):
        raise ValueError()
    if session:
        TextSession(path)  # Validate the same restricted Markdown path syntax.
        result = subprocess.run(["sidelit-host", "snapshot", "--issue", "--", str(path)],
                                capture_output=True, check=True, timeout=12)
        ticket = json.loads(result.stdout)
        if (not isinstance(ticket, dict) or ticket.get("v") != 1
                or not re.fullmatch(r"[0-9a-f]{48}", str(ticket.get("ticket")))):
            raise ValueError()
        data = json.dumps({"v": 1, "ticket": ticket["ticket"]}).encode()
    else:
        data = snapshot(path)
    space = os.statvfs(root)
    if len(data) > space.f_bavail * space.f_frsize:
        raise OSError()
    with tempfile.TemporaryDirectory(prefix="scorro-session-" if session else "scorro-", dir=root) as folder:
        staged = Path(folder) / path.name
        with os.fdopen(os.open(staged, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as stream:
            stream.write(data)
        del data
        # CLI completion only acknowledges the tab. A read event lets us
        # unlink the name while bb still owns an open descriptor.
        libc = ctypes.CDLL(None)
        watcher = libc.inotify_init1(os.O_CLOEXEC | os.O_NONBLOCK)
        if watcher < 0:
            raise OSError()
        try:
            if libc.inotify_add_watch(watcher, os.fsencode(staged), 1) < 0:  # IN_ACCESS
                raise OSError()
            subprocess.run(["bb", "thread", "open", thread, str(staged), "--split", "right"],
                           capture_output=True, check=True, timeout=15)
            if not select.select([watcher], [], [], 20)[0]:
                raise TimeoutError()
        finally:
            os.close(watcher)
