#!/usr/bin/env python3
"""Ask the current host to display a saved document in place."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

EXTENSIONS = Path(__file__).resolve().parents[1]


def command(host, path, env, via="native", delivery="auto"):
    if delivery != "auto" and (host != "tern" or path.suffix.lower() != ".pdf"):
        raise ValueError()
    allowed = {".md", ".markdown", ".mdown", ".mkd"}
    if host in {"bb", "tern"}:
        allowed.add(".pdf")
    if path.suffix.lower() not in allowed or ".." in path.parts:
        raise ValueError()
    if via == "sidelit" and host != "tern":
        raise ValueError()
    if host == "bb" and env.get("BB_THREAD_ID"):
        return ["bb", "thread", "open", env["BB_THREAD_ID"], str(path), "--split", "right"]
    if host == "tern" and env.get("TERN_PANE"):
        args = [sys.executable, "-I", str(EXTENSIONS / "tern-scorro/scorro.py"), str(path)]
        if delivery != "auto":
            args.extend(["--delivery", delivery])
        if via == "sidelit":
            args.append("--sidelit")
        return args
    if host == "rex" and env.get("REX_SESSION") and env.get("REX_BLOCK"):
        plugin = EXTENSIONS / "rex-scorro"
        args = {"anchor": env["REX_BLOCK"], "reader": str(plugin / "reader.py"), "path": str(path)}
        return ["rex", "--autostart=false", "do", str(plugin / "open.lua"), "--action", "scorro",
                "--session", env["REX_SESSION"], "--block", env["REX_BLOCK"], "--args", json.dumps(args)]
    raise ValueError()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", choices=["bb", "tern", "rex"])
    parser.add_argument("--session", action="store_true", help="Keep bb or Tern Markdown refresh available for up to ten minutes")
    parser.add_argument("--via", choices=["native", "sidelit"], default="native")
    parser.add_argument("--delivery", choices=["auto", "snapshot", "ranges"], default="auto")
    parser.add_argument("file", type=Path)
    parser.add_argument("more", nargs="*", type=Path, help="Additional Markdown files for this session")
    args = parser.parse_args()
    if args.more and not args.session:
        parser.error("Additional documents require --session.")
    hosts = [name for name, key in [("bb", "BB_THREAD_ID"), ("tern", "TERN_PANE"), ("rex", "REX_BLOCK")]
             if os.environ.get(key)]
    if not args.host and len(hosts) != 1:
        parser.error("Choose --host bb, tern or rex inside the target application.")
    try:
        host = args.host or hosts[0]
        if args.session and host == "bb":
            if (args.more or args.via != "sidelit" or args.delivery != "auto" or not os.environ.get("BB_THREAD_ID")
                    or args.file.suffix.lower() not in {".md", ".markdown"}):
                parser.error("bb sessions require --via sidelit and one Markdown file in a bb thread.")
        elif args.session:
            if host != "tern" or args.via != "sidelit" or args.file.suffix.lower() not in {".md", ".markdown"}:
                parser.error("--session requires --host tern --via sidelit and a Markdown document.")
            cmd = command(host, args.file.absolute(), os.environ, args.via, args.delivery)
            os.execv(cmd[0], [*cmd, "--session", *(str(file.absolute()) for file in args.more)])
        if args.delivery != "auto" and (host != "tern" or args.file.suffix.lower() != ".pdf"):
            parser.error("--delivery applies to Tern PDFs only.")
        if host == "bb" and args.via == "sidelit" and os.environ.get("BB_THREAD_ID"):
            sys.path.insert(0, str(EXTENSIONS / "scorro"))
            from bridge import bb_snapshot
            bb_snapshot(args.file.absolute(), os.environ["BB_THREAD_ID"], session=args.session)
        else:
            cmd = command(host, args.file.absolute(), os.environ, args.via, args.delivery)
            subprocess.run(cmd, check=True, capture_output=True, timeout=250 if host == "tern" else 90)
    except (ValueError, OSError, subprocess.SubprocessError):
        if args.via == "sidelit":
            sys.exit("Scorro couldn’t confirm this handoff. Check the reader and running Sidelit Host before retrying.")
        sys.exit("Scorro couldn’t request this file. Check the host, document path and plugin setup.")
    print("Requested a Scorro reader pane.")
