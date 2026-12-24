#!/usr/bin/env python3
"""Ask the current host to display a saved document in place."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

EXTENSIONS = Path(__file__).resolve().parents[1]


def command(host, path, env):
    allowed = {".md", ".markdown", ".mdown", ".mkd"}
    if host in {"bb", "tern"}:
        allowed.add(".pdf")
    if path.suffix.lower() not in allowed or ".." in path.parts:
        raise ValueError()
    if host == "bb" and env.get("BB_THREAD_ID"):
        return ["bb", "thread", "open", env["BB_THREAD_ID"], str(path), "--split", "right"]
    if host == "tern" and env.get("TERN_PANE"):
        return [sys.executable, "-I", str(EXTENSIONS / "tern-scorro/scorro.py"), str(path)]
    if host == "rex" and env.get("REX_SESSION") and env.get("REX_BLOCK"):
        plugin = EXTENSIONS / "rex-scorro"
        args = {"anchor": env["REX_BLOCK"], "reader": str(plugin / "reader.py"), "path": str(path)}
        return ["rex", "--autostart=false", "do", str(plugin / "open.lua"), "--action", "scorro",
                "--session", env["REX_SESSION"], "--block", env["REX_BLOCK"], "--args", json.dumps(args)]
    raise ValueError()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", choices=["bb", "tern", "rex"])
    parser.add_argument("file", type=Path)
    args = parser.parse_args()
    hosts = [name for name, key in [("bb", "BB_THREAD_ID"), ("tern", "TERN_PANE"), ("rex", "REX_BLOCK")]
             if os.environ.get(key)]
    if not args.host and len(hosts) != 1:
        parser.error("Choose --host bb, tern or rex inside the target application.")
    try:
        cmd = command(args.host or hosts[0], args.file.absolute(), os.environ)
        subprocess.run(cmd, check=True, capture_output=True, timeout=90)
    except (ValueError, OSError, subprocess.SubprocessError):
        sys.exit("Scorro couldn’t request this file. Check the host, document path and plugin setup.")
    print("Requested a Scorro reader pane.")
