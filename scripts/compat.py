#!/usr/bin/env python3
"""Checks this version against the previous release, both ways (SID-25, COMPATIBILITY.md, "How the promises are checked").

    python3 scripts/compat.py [--prev TAG] [--prev-path DIR] [--scratch DIR]

The previous release is the newest v* tag reachable from HEAD, checked out into a scratch worktree that is removed at
the end. `--prev-path DIR` uses a checkout you made instead (and leaves it), which is also how to debug one.

What it checks, each way where both sides can take part:
  saved files   the real writers of one release write every saved format into a folder, the real readers of the
                other read it (src-tauri/src/compat.rs and host/src/compat.rs): this reads previous = every format
                read; previous reads this = every format read or left alone as newer, and no file changed
  appearance    window preferences in both directions, using themePreference for releases before the two pickers
  Pi link       the previous extension against the messages this app sends, this extension against the messages
                the previous app sent (tests/pi-bridge.test.ts)
  preview       the same for sidelit.js and the window's reader of it (tests/bridge-version.test.ts)
  Sidelit host  this app's tests of the real host, run against the previous release's host, and the previous app's
                against this host

A part the previous release cannot take part in is SKIPPED, with the reason; it is never shown as passed. Exit 1 when
any part fails. Standard library only; needs git, cargo, and, for the TypeScript parts, the
dependencies installed (pnpm install --frozen-lockfile).
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
APP, HOST = REPO / "src-tauri", REPO / "host"
FILES = ["tests/compat-window.test.ts", "tests/pi-bridge.test.ts", "tests/bridge-version.test.ts"]
WIRE = ["ping", "note", "status", "batch"]
parts = []  # (status, name, note)


class Broken(Exception):
    """A harness or build step that failed, which is a failure of the check and not a skip."""


def say(*words):
    print(*words, flush=True)


def part(status, name, note=""):
    parts.append((status, name, note))
    say(f"{status:5} {name}" + (f": {note}" if note else ""))


def run(cmd, cwd=REPO, env=None, quiet=True):
    """Runs a command; returns (code, output). The output is shown only when asked or on failure by the caller."""
    merged = {**os.environ, **(env or {})}
    done = subprocess.run(cmd, cwd=cwd, env=merged, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if not quiet:
        say(done.stdout)
    return done.returncode, done.stdout


def tail(text, lines=25):
    return "\n".join(text.rstrip().splitlines()[-lines:])


def git(*args, cwd=REPO):
    done = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    return done.returncode, done.stdout.strip(), done.stderr.strip()


def previous_tag():
    """The newest release tag (vMAJOR.MINOR.PATCH, as the release workflow takes) reachable from HEAD, by version.
    When HEAD is itself that tag, a version being released, the one before it."""
    head = git("rev-parse", "HEAD")[1]
    code, listed, err = git("tag", "--merged", "HEAD", "--list", "v[0-9]*", "--sort=-version:refname")
    tags = [t for t in listed.split() if re.fullmatch(r"v\d+\.\d+\.\d+", t)] if code == 0 else []
    for tag in tags:
        if git("rev-parse", f"{tag}^{{commit}}")[1] != head:
            return tag
    sys.exit(f"No release tag (vX.Y.Z) before HEAD is reachable ({err or 'none found'}). Fetch the tags: git fetch --tags (CI: fetch-depth 0).")


def cargo_test(manifest, filter_, env, target=None, extra=()):
    cmd = ["cargo", "test", "--manifest-path", str(manifest), "--locked", *(["--target-dir", str(target)] if target else []), filter_, "--", *extra]
    return run(cmd, env=env)


def ran(out):
    """How many tests a cargo run passed: a run of none is not a pass."""
    return sum(int(n) for n in re.findall(r"test result: ok\. (\d+) passed", out))


def judge(report, newer_ok, wrote):
    """The problems in a reader's report. `wrote`: the formats the writer's own reader read back, so a reader that
    finds none of one has lost it. `newer_ok`: the previous release reading this one's files, where a format
    left alone as a newer version's is allowed. Returns (problems, counts)."""
    problems, counts = [], {"read": 0, "newer": 0, "absent": 0}
    for name, said in sorted(report["formats"].items()):
        result = said["result"]
        if result == "failed":
            problems.append(f"{name}: could not be read ({said.get('why', '')})")
        elif result == "newer" and not newer_ok:
            problems.append(f"{name}: read as a newer version's, but the previous release wrote it")
        elif result == "absent" and name in wrote:
            problems.append(f"{name}: written, but the reader found nothing")
        else:
            counts[result] += 1
    for name, sha in sorted(report["before"].items()):
        after = report["after"].get(name)
        if after != sha:
            problems.append(f"{name}: " + ("removed" if after is None else "changed") + " by a read")
    for name in sorted(set(report["after"]) - set(report["before"])):
        problems.append(f"{name}: made by a read")
    if not counts["read"] and not counts["newer"]:
        problems.append("it read nothing: the harness ran but found no format")
    return problems, counts


def read_back(report):
    """The formats a reader read."""
    return {name for name, said in report["formats"].items() if said["result"] == "read"}


def has_wire(folder):
    return all((folder / f"app-{n}.json").is_file() for n in WIRE)


class Crate:
    """One crate (the app's or the host's) at one checkout: its writer and reader of the saved formats."""

    def __init__(self, label, root, name, target=None):
        self.label, self.root, self.name, self.target = label, Path(root), name, target
        self.manifest = self.root / name / "Cargo.toml" if name == "host" else self.root / "src-tauri" / "Cargo.toml"
        self.harness = (self.root / ("host/src/compat.rs" if name == "host" else "src-tauri/src/compat.rs")).is_file()

    def env(self, folder):
        return {"XDG_STATE_HOME": str(folder / "state")} if self.name == "host" else {}

    def write(self, folder, wire=None):
        folder.mkdir(parents=True, exist_ok=True)
        env = {**self.env(folder), "SIDELIT_COMPAT_WRITE": str(folder)}
        if wire:
            env["SIDELIT_COMPAT_WIRE"] = str(wire)
        code, out = cargo_test(self.manifest, "compat::", env, self.target)
        if code != 0 or not any(folder.rglob("*")):
            raise Broken(f"the {self.label} {self.name} writer failed or wrote nothing\n{tail(out)}")
        # This version's writer must write what the Pi link tests need; the previous release's may not.
        if wire and self.label == "new" and not has_wire(wire):
            raise Broken(f"the {self.label} {self.name} writer wrote no Pi link messages")

    def read(self, folder):
        report = folder.parent / f"{folder.name}.{self.label}.json"
        report.unlink(missing_ok=True)
        env = {**self.env(folder), "SIDELIT_COMPAT_READ": str(folder), "SIDELIT_COMPAT_REPORT": str(report)}
        code, out = cargo_test(self.manifest, "compat::", env, self.target)
        if code != 0 or not report.is_file():
            raise Broken(f"the {self.label} {self.name} reader failed or reported nothing\n{tail(out)}")
        return json.loads(report.read_text())


def saved_files(prev, work):
    for kind in ("app", "host"):
        label = "saved files, " + ("app" if kind == "app" else "Sidelit host")
        new, old = Crate("new", REPO, kind), prev[kind]
        try:
            # This version's writer read back by its own reader shows the harness itself works.
            mine = work / f"{kind}-new"
            new.write(mine, wire=work / "wire-new" if kind == "app" else None)
            own = new.read(mine)
            wrote = read_back(own)
            problems, _ = judge(own, False, set())
            if kind == "app" and "reading-places" not in wrote:
                problems.append("the reading places did not round-trip")
            if problems:
                part("FAIL", f"{label}, this version reads its own files", "; ".join(problems))
                continue
            if not old.harness:
                for way in ("this version reads the previous release's files", "the previous release reads this version's files"):
                    part("SKIP", f"{label}, {way}", f"{prev['tag']} has no compatibility harness: old-reads-new and new-reads-old of saved files skipped")
                continue
            theirs = work / f"{kind}-old"
            old.write(theirs, wire=work / "wire-old" if kind == "app" else None)
            problems, counts = judge(new.read(theirs), False, read_back(old.read(theirs)))
            part("FAIL" if problems else "PASS", f"{label}, this version reads the previous release's files",
                 "; ".join(problems) or f"{counts['read']} formats read, {counts['absent']} not written by {prev['tag']}")
            report = old.read(mine)
            problems, counts = judge(report, True, wrote)
            unknown = sorted(set(own["formats"]) - set(report["formats"]))
            part("FAIL" if problems else "PASS", f"{label}, the previous release reads this version's files",
                 "; ".join(problems) or f"{counts['read']} formats read, {counts['newer']} left alone as newer"
                 + (f"; not known to {prev['tag']}'s harness: {', '.join(unknown)}" if unknown else ""))
        except Broken as why:
            part("FAIL", label, str(why))


def vitest(prev, work):
    wire_new, wire_old = work / "wire-new", work / "wire-old"
    env = {}
    ext, bridge, reader = (prev["root"] / p for p in ("extensions/pi-sidelit/index.ts", "extensions/preview-bridge/sidelit.js", "src/bridge.ts"))
    wanted = {}
    appearance = prev["root"] / "src/appearance.ts"
    if appearance.is_file():
        env["SIDELIT_COMPAT_PREV_APPEARANCE"] = str(appearance)
        wanted["exchanges appearance choices with the previous release"] = "appearance preferences, both ways"
    else:
        part("SKIP", "appearance preferences, both ways", f"{prev['tag']} has no src/appearance.ts")
    if ext.is_file() and has_wire(wire_new):
        env["SIDELIT_COMPAT_PREV_EXTENSION"], env["SIDELIT_COMPAT_WIRE"] = str(ext), str(wire_new)
        wanted["runs the previous release's extension against what this app sends it"] = "Pi link, the previous extension against this app"
    elif ext.is_file():
        part("FAIL", "Pi link, the previous extension against this app", "this version wrote no Pi link messages")
    else:
        part("SKIP", "Pi link, the previous extension against this app", f"{prev['tag']} has no extension at extensions/pi-sidelit/index.ts")
    if has_wire(wire_old):
        env["SIDELIT_COMPAT_PREV_WIRE"] = str(wire_old)
        wanted["answers what the previous release's app sent"] = "Pi link, this extension against the previous app"
    else:
        part("SKIP", "Pi link, this extension against the previous app", f"{prev['tag']} has no compatibility harness: the messages its app sends were not written")
    if bridge.is_file() and reader.is_file():
        env["SIDELIT_COMPAT_PREV_BRIDGE"], env["SIDELIT_COMPAT_PREV_BRIDGE_TS"] = str(bridge), str(reader)
        wanted["reads what the previous release's bridge says, and that bridge passes over what this app sends"] = "preview bridge, the previous bridge against this app"
        wanted["has the previous release read what this bridge says"] = "preview bridge, this bridge against the previous app"
    else:
        part("SKIP", "preview bridge, both ways", f"{prev['tag']} has no extensions/preview-bridge/sidelit.js and src/bridge.ts")
    out = work / "vitest.json"
    out.unlink(missing_ok=True)
    vitest_bin = REPO / "node_modules/.bin/vitest"
    if not vitest_bin.is_file():
        part("FAIL", "TypeScript tests", "vitest is not installed: run pnpm install --frozen-lockfile")
        return
    code, text = run([str(vitest_bin), "run", *FILES, "--reporter=json", f"--outputFile.json={out}"], env=env)
    if not out.is_file():
        part("FAIL", "TypeScript tests", "vitest produced no report\n" + tail(text))
        return
    results = {}
    for file in json.loads(out.read_text())["testResults"]:
        for test in file["assertionResults"]:
            results[test["title"]] = test["status"]
    for title, name in wanted.items():
        status = results.get(title)
        if status == "passed":
            part("PASS", name)
        else:
            # Failed, or asked for and did not run: never a pass.
            part("FAIL", name, "the test failed" if status == "failed" else f"the test did not run ({status or 'not found'})")
    other = sorted(t for t, s in results.items() if s == "failed" and t not in wanted)
    if other or (code != 0 and not any(s == "FAIL" for s, _, _ in parts)):
        part("FAIL", "TypeScript tests", ("failed: " + "; ".join(other)) if other else tail(text))


def host_tests(who, against, manifest, host_bin, target, marked):
    """Runs an app's tests of the real host against `host_bin`. A run that never asked for that host is not a pass:
    where the tests can say so (`marked`), they leave a file when they take the host."""
    used = Path(tempfile.mkdtemp(prefix="host-used-")) / "used"
    env = {"SIDELIT_COMPAT_HOST_BIN": str(host_bin), "SIDELIT_COMPAT_HOST_USED": str(used)}
    code, out = cargo_test(manifest, "remote::", env, target)
    count = ran(out)
    ok = code == 0 and count > 0 and (used.is_file() or not marked)
    shutil.rmtree(used.parent, ignore_errors=True)
    note = f"{count} tests" if ok else (tail(out, 40) if code != 0 else "no test took the other host")
    return "PASS" if ok else "FAIL", f"Sidelit host, {who} against {against}", note


def hosts(prev):
    host_new = HOST / "target/debug/sidelit-host"
    code, out = run(["cargo", "build", "--manifest-path", str(HOST / "Cargo.toml"), "--locked", "--target-dir", str(HOST / "target")], env={"CARGO_TARGET_DIR": ""})
    if code != 0:
        part("FAIL", "Sidelit host, build of this version", tail(out))
        return
    # This app's tests of the real host, against the previous release's host.
    old_bin = prev["target_root"] / "prev-host/debug/sidelit-host"
    code, out = run(["cargo", "build", "--manifest-path", str(prev["root"] / "host/Cargo.toml"), "--locked", "--target-dir", str(prev["target_root"] / "prev-host")])
    if code != 0:
        part("FAIL", f"Sidelit host, build of {prev['tag']}", tail(out))
    else:
        part(*host_tests("this app's tests", f"the {prev['tag']} host", APP / "Cargo.toml", old_bin, None, True))
    # The previous app's tests of the real host, against this host: only a release whose tests can take another host.
    support = prev["root"] / "src-tauri/src/remote/support.rs"
    if "SIDELIT_COMPAT_HOST_BIN" not in (support.read_text() if support.is_file() else ""):
        part("SKIP", "Sidelit host, the previous app's tests against this host", f"{prev['tag']} cannot run its tests against another host: reverse direction skipped")
    else:
        part(*host_tests(f"the {prev['tag']} app's tests", "this host", prev["root"] / "src-tauri/Cargo.toml", host_new, prev["target_root"] / "prev-app", "SIDELIT_COMPAT_HOST_USED" in support.read_text()))


def summary():
    say("\nCompatibility with the previous release")
    for status, name, note in parts:
        say(f"  {status:5} {name}" + (f": {note.splitlines()[0]}" if note else ""))
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a") as out:
            out.write("### Compatibility with the previous release\n\n| | Part | Note |\n| --- | --- | --- |\n")
            for status, name, note in parts:
                out.write(f"| {status} | {name} | {note.splitlines()[0].replace('|', '/') if note else ''} |\n")
            if any(s == "SKIP" for s, _, _ in parts):
                out.write("\nA SKIP did not run. It is not a pass.\n")


def main():
    ask = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ask.add_argument("--prev", metavar="TAG", help="the release to compare with (default: the newest v* tag before HEAD)")
    ask.add_argument("--prev-path", metavar="DIR", help="a checkout to use as the previous release; it is left in place")
    ask.add_argument("--scratch", metavar="DIR", help="where the worktree and the previous release's build go (default: .compat in the repository)")
    args = ask.parse_args()
    tag = args.prev or (None if args.prev_path else previous_tag())
    scratch = Path(args.scratch or REPO / ".compat").resolve()
    scratch.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="work-", dir=scratch))
    checkout = Path(args.prev_path).resolve() if args.prev_path else work / "prev"
    added = False
    try:
        if args.prev_path:
            # Named by what it is, since nothing says it is a release.
            tag = tag or git("describe", "--tags", "--always", cwd=checkout)[1] or str(checkout)
        else:
            code, _, err = git("worktree", "add", "--detach", str(checkout), tag)
            if code != 0:
                sys.exit(f"Cannot check out {tag}: {err}")
            added = True
        say(f"Previous release: {tag}" + (f" (from {checkout})" if args.prev_path else ""))
        target_root = scratch / "target"
        prev = {"tag": tag, "root": checkout, "target_root": target_root}
        prev["app"] = Crate("old", checkout, "app", target_root / "prev-app")
        prev["host"] = Crate("old", checkout, "host", target_root / "prev-host")
        saved_files(prev, work)
        vitest(prev, work)
        hosts(prev)
    finally:
        # The checkout is inside `work`, so it goes first, through git.
        if added:
            git("worktree", "remove", "--force", str(checkout))
        shutil.rmtree(work, ignore_errors=True)
        git("worktree", "prune")
    summary()
    return 1 if any(s == "FAIL" for s, _, _ in parts) else 0


if __name__ == "__main__":
    sys.exit(main())
