"""Open a saved document in an adjacent Tern browser block."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

ASSETS = Path(__file__).resolve().parent / "generated"
sys.path.insert(0, str(ASSETS))
from markdown import read_markdown


def render(path):
    snapshot = dict(version=1, title=path.name, text=read_markdown(path))
    data = json.dumps(snapshot, ensure_ascii=True).replace("<", "\\u003c")
    return (ASSETS / "reader.html").read_text("utf-8").replace("__SCORRO_SNAPSHOT__", data, 1)


def browser(**operation):
    result = subprocess.run(["tern", "browser", json.dumps(operation)], check=True,
                            capture_output=True, timeout=12)
    return json.loads(result.stdout)["ok"]


def show(path, owner):
    if owner <= 0:
        raise ValueError("Missing pane")
    html = render(path)
    # Keep document content out of process arguments, history and the address bar.
    # The browser has all assets in memory once the reader reports ready.
    with tempfile.TemporaryDirectory(prefix="scorro-") as folder:
        page = Path(folder).resolve() / "reader.html"
        with os.fdopen(os.open(page, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as stream:
            stream.write(html.encode("utf-8"))
        url = page.as_uri()
        block = browser(op="open", owner=owner, how="beside", url=url)["block"]
        try:
            deadline = time.monotonic() + 20
            while time.monotonic() < deadline:
                state = browser(op="state", block=block)
                if state.get("url") == url and state.get("title") == "Scorro · Ready":
                    return
                time.sleep(0.15)
            raise TimeoutError()
        finally:
            browser(op="release", block=block)


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError()
        show(Path(sys.argv[1]), int(os.environ["TERN_PANE"]))
    except (OSError, KeyError, ValueError, TypeError, subprocess.SubprocessError):
        sys.exit("Scorro needs a local Tern pane and a saved UTF-8 Markdown file up to 4 MiB.")
