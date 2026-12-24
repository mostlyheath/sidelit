"""Bound one requested local snapshot. Follow no symlinks on the way in."""
import os
from pathlib import Path
import stat
import sys

LIMIT = 4 * 1024 * 1024


def read_markdown(path: Path) -> str:
    if path.suffix.lower() not in {".md", ".markdown", ".mdown", ".mkd"}:
        raise ValueError("Expected Markdown")
    path = path.absolute()
    if ".." in path.parts or path.anchor != "/":
        raise ValueError("Expected an unambiguous path")
    # macOS exposes its system temp directory through this fixed alias.
    if sys.platform == "darwin" and path.parts[1] == "tmp":
        path = Path("/private").joinpath(*path.parts[1:])
    flags = os.O_RDONLY | os.O_NOFOLLOW
    folder = os.open("/", flags | os.O_DIRECTORY)
    try:
        for part in path.parts[1:-1]:
            child = os.open(part, flags | os.O_DIRECTORY, dir_fd=folder)
            os.close(folder)
            folder = child
        with os.fdopen(os.open(path.name, flags | os.O_NONBLOCK, dir_fd=folder), "rb") as stream:
            before = os.fstat(stream.fileno())
            if not stat.S_ISREG(before.st_mode) or before.st_size > LIMIT:
                raise ValueError("Expected a small regular file")
            data = stream.read(LIMIT + 1)
            after = os.fstat(stream.fileno())
            if len(data) != before.st_size or before.st_mtime_ns != after.st_mtime_ns or b"\0" in data:
                raise ValueError("Changed or binary file")
            return data.decode("utf-8-sig")
    finally:
        os.close(folder)
