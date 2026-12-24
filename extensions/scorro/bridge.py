"""Read through the installed Rust client and the existing same-user Sidelit Host."""
import ctypes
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


def bb_snapshot(path, thread):
    """bb's file opener needs a path. Use a private, temporary Linux memory file."""
    root = Path("/dev/shm")
    if sys.platform != "linux" or root.is_symlink() or not any(
        line.split()[1:3] == [str(root), "tmpfs"]
        for line in Path("/proc/self/mounts").read_text().splitlines()
    ):
        raise ValueError()
    data = snapshot(path)
    space = os.statvfs(root)
    if len(data) > space.f_bavail * space.f_frsize:
        raise OSError()
    with tempfile.TemporaryDirectory(prefix="scorro-", dir=root) as folder:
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
