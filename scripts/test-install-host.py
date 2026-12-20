#!/usr/bin/env python3
"""Runs scripts/install-host.sh under dash and bash against stand-in releases served from a
temporary folder, each in an empty home folder with a PATH made for the case.

    python3 scripts/test-install-host.py [--binary PATH/TO/sidelit-host]

Without --binary the releases hold a small stand-in program. With it, one more case installs that
real binary and checks that its setup installed the skill.
"""
import argparse
import hashlib
import http.server
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCRIPT = REPO / "scripts" / "install-host.sh"
# dash is sh on Debian and Ubuntu; busybox sh, where present, stands in for Alpine's.
SHELLS = {name: [shutil.which(cmd[0]), *cmd[1:]] for name, cmd in
          {"dash": ["dash"], "bash": ["bash"], "busybox sh": ["busybox", "sh"]}.items() if shutil.which(cmd[0])}
# macOS has shasum but no sha256sum.
TOOLS = ["sh", "dash", "bash", "uname", "curl", "wget", "sha256sum", "shasum", "tar", "gzip", "mktemp", "ln",
         "mv", "cmp", "readlink", "cut", "grep", "mkdir", "rm", "chmod", "cat", "touch", "printf"]
SYSTEM = {"Linux": "linux", "Darwin": "macos"}[os.uname().sysname]
ARCH = {"x86_64": "x86_64", "aarch64": "arm64", "arm64": "arm64"}[os.uname().machine]
# Every host archive a release lists; the script must pick only this machine's.
PLATFORMS = ["linux-x86_64", "linux-arm64", "macos-arm64"]

FAKE = """#!/bin/sh
case "$1" in
--version) echo "Sidelit {version} host" ;;
setup) echo "stand-in setup {version}"; : > "$HOME/.setup-{version}" ;;
*) exit 2 ;;
esac
"""

failures = []


def check(condition, what):
    if not condition:
        failures.append(what)
        print(f"  FAIL {what}")


class Server:
    def __init__(self, root):
        self.requests = []
        log = self.requests

        class Handler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a, **k):
                super().__init__(*a, directory=str(root), **k)

            def log_message(self, *a):
                log.append(self.path)

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}"


def archive_bytes(binary: bytes) -> bytes:
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as tar:
        info = tarfile.TarInfo("sidelit-host")
        info.size = len(binary)
        info.mode = 0o755
        tar.addfile(info, io.BytesIO(binary))
    return out.getvalue()


def release(root: Path, version: str, binary: bytes | None = None, latest=False, bad_sum=False,
            platform=f"{SYSTEM}-{ARCH}"):
    name = f"sidelit-host-{version}-{platform}.tar.gz"
    data = archive_bytes(binary if binary is not None else FAKE.format(version=version).encode())
    digest = hashlib.sha256(data).hexdigest()
    if bad_sum:
        digest = "0" * 64
    sums = f"{'1' * 64}  Sidelit_{version}_aarch64.dmg\n"
    for n, platform in enumerate(PLATFORMS, 2):
        listed = f"sidelit-host-{version}-{platform}.tar.gz"
        sums += f"{digest}  {name}\n" if listed == name else f"{str(n) * 64}  {listed}\n"
    dirs = [root / "download" / f"v{version}"] + ([root / "latest" / "download"] if latest else [])
    for d in dirs:
        d.mkdir(parents=True, exist_ok=True)
        (d / name).write_bytes(data)
        (d / "SHA256SUMS.txt").write_text(sums)


def toolbox(place: Path, leave_out=(), uname=None, translated=False) -> str:
    tools = place / "tools"
    tools.mkdir()
    for tool in TOOLS:
        found = shutil.which(tool)
        if found and tool not in leave_out and not (uname and tool == "uname"):
            (tools / tool).symlink_to(found)
    if uname:
        (tools / "uname").write_text(f"#!/bin/sh\ncase \"$1\" in -s) echo {uname[0]} ;; -m) echo {uname[1]} ;; esac\n")
        (tools / "uname").chmod(0o755)
    if translated:
        # sysctl as macOS answers it for a process under Rosetta.
        (tools / "sysctl").write_text('#!/bin/sh\n[ "$*" = "-in sysctl.proc_translated" ] && echo 1\n')
        (tools / "sysctl").chmod(0o755)
    return str(tools)


def run(shell, home, server, path, args=(), script=None):
    env = {"HOME": str(home), "PATH": path, "SIDELIT_HOST_BASE_URL": server.url + "/"}
    text = script if script is not None else SCRIPT.read_text()
    return subprocess.run([*SHELLS[shell], "-s", "--", *args], input=text, env=env,
                          capture_output=True, text=True, timeout=60)


def files(home: Path):
    return sorted(str(p.relative_to(home)) for p in home.rglob("*"))


def case(title):
    print(f"- {title}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path)
    options = parser.parse_args()
    case("the script downloads from the repository the updater uses")
    feed = json.loads((REPO / "src-tauri/tauri.conf.json").read_text())["plugins"]["updater"]["endpoints"][0]
    releases = feed.removesuffix("/latest/download/latest.json")
    check(f"base=${{SIDELIT_HOST_BASE_URL:-{releases}}}" in SCRIPT.read_text(), f"default base is {releases}")
    check(SCRIPT.read_text().endswith('\nsidelit_install_host "$@" end\n'), "the last line calls the body")
    if "dash" not in SHELLS or "bash" not in SHELLS:
        sys.exit("dash and bash are both needed")
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        root = tmp / "releases"
        release(root, "0.12.0", latest=True)
        server = Server(root)
        for shell in SHELLS:
            print(f"{shell}:")
            place = tmp / shell.replace(" ", "-")
            place.mkdir()
            home = place / "home"
            home.mkdir()
            path = toolbox(place)
            bin_ = home / ".local/bin"
            versions = home / ".local/share/sidelit/host"

            case("a good install")
            result = run(shell, home, server, path)
            check(result.returncode == 0, f"{shell} install exit {result.returncode}: {result.stderr}")
            for name in ("sidelit", "sidelit-host"):
                check(os.readlink(bin_ / name) == str(versions / "0.12.0/sidelit-host"), f"{shell} {name} link")
            check((home / ".setup-0.12.0").exists(), f"{shell} setup ran")
            check("Checked the SHA-256" in result.stdout, f"{shell} says it checked")
            check(f"{bin_} is not on your PATH" in result.stdout, f"{shell} PATH advice")
            check(not list(versions.glob(".install.*")), f"{shell} cleaned up")
            check(subprocess.run([bin_ / "sidelit", "--version"], capture_output=True, text=True).stdout
                  == "Sidelit 0.12.0 host\n", f"{shell} runs through the link")
            on_path = run(shell, home, server, f"{bin_}:{path}")
            check(on_path.returncode == 0 and "not on your PATH" not in on_path.stdout, f"{shell} on PATH")
            check("already points to version 0.12.0" in on_path.stdout, f"{shell} second run of same version")
            # Nothing was replaced, so there is no older host to speak of.
            for first in (result, on_path):
                check("sidelit-host stop" not in first.stdout, f"{shell} no stop note without an update")
            print("  " + result.stdout.strip().replace("\n", "\n  "))

            case("a second version switches the links and keeps the first")
            release(root, "0.13.0", latest=True)
            result = run(shell, home, server, path)
            check(result.returncode == 0, f"{shell} update exit {result.returncode}: {result.stderr}")
            for name in ("sidelit", "sidelit-host"):
                check(os.readlink(bin_ / name) == str(versions / "0.13.0/sidelit-host"), f"{shell} {name} switched")
            check((versions / "0.12.0/sidelit-host").exists(), f"{shell} old version kept")
            # The script stops nothing; it says which command does, by its full path.
            check("keeps its old version until it is stopped. This script stops nothing." in result.stdout, f"{shell} restart note")
            check(f"run {bin_}/sidelit-host stop. The Sidelit app starts the new one when it next connects." in result.stdout,
                  f"{shell} stop command")

            case("a version given as an argument")
            result = run(shell, home, server, path, ["v0.12.0"])
            check(result.returncode == 0, f"{shell} pinned exit {result.returncode}: {result.stderr}")
            check(os.readlink(bin_ / "sidelit") == str(versions / "0.12.0/sidelit-host"), f"{shell} pinned link")
            result = run(shell, home, server, path, ["0.12.0; rm -rf ~"])
            check(result.returncode == 1 and "looks like" in result.stderr, f"{shell} odd version refused")
            result = run(shell, home, server, path, ["9.9.9"])
            check(result.returncode == 1 and "could not download" in result.stderr, f"{shell} missing version")
            # Put the latest back for the cases below.
            release(root, "0.12.0", latest=True)

            case("nightly is explicit and still checks the version and checksum before setup")
            rolling = root / "download" / "nightly"

            def publish_nightly(version, bad_sum=False):
                release(root, version, bad_sum=bad_sum)
                if rolling.exists():
                    shutil.rmtree(rolling)
                (root / "download" / f"v{version}").rename(rolling)

            for nightly in ("1.0.5-nightly.20261220", "1.0.5-nightly.20261220.2"):
                publish_nightly(nightly)
                result = run(shell, home, server, path, ["nightly"])
                check(result.returncode == 0, f"{shell} nightly: {result.stderr}")
                check((home / f".setup-{nightly}").exists(), f"{shell} nightly setup ran")
                check(os.readlink(bin_ / "sidelit") == str(versions / nightly / "sidelit-host"), f"{shell} nightly link")
            pinned = os.readlink(bin_ / "sidelit")
            for invalid in ("1.1.0", "1.0.5-nightly.20261220.extra", "1.0.5-nightly.20261221"):
                publish_nightly(invalid, bad_sum=invalid.endswith("21"))
                result = run(shell, home, server, path, ["nightly"])
                check(result.returncode == 1, f"{shell} refused invalid nightly {invalid}")
                check(os.readlink(bin_ / "sidelit") == pinned, f"{shell} invalid nightly kept link")
                check(not (home / f".setup-{invalid}").exists(), f"{shell} invalid nightly skipped setup")
            result = run(shell, home, server, path)
            check(result.returncode == 0 and os.readlink(bin_ / "sidelit") == str(versions / "0.12.0/sidelit-host"),
                  f"{shell} no arguments still installs Stable")

            case("a bad checksum installs nothing")
            fresh = place / "fresh"
            fresh.mkdir()
            release(root, "0.14.0", bad_sum=True)
            result = run(shell, fresh, server, path, ["0.14.0"])
            check(result.returncode == 1 and "Nothing was installed" in result.stderr, f"{shell} bad sum: {result.stderr}")
            check(files(fresh) == [".local", ".local/share", ".local/share/sidelit", ".local/share/sidelit/host"],
                  f"{shell} bad sum left {files(fresh)}")
            print("  " + result.stderr.strip())

            # busybox sh runs its own uname and wget before anything on PATH, so a stand-in cannot
            # replace them there.
            standalone = shell.startswith("busybox")
            case("an unsupported system changes nothing")
            for system in () if standalone else (("Darwin", "x86_64"), ("Linux", "armv7l"), ("FreeBSD", "amd64")):
                other = place / f"other-{system[0]}-{system[1]}"
                other.mkdir()
                (other / "home").mkdir()
                count = len(server.requests)
                result = run(shell, other / "home", server, toolbox(other, uname=system))
                check(result.returncode == 1 and "Linux on x86_64 and arm64, and for macOS on Apple Silicon" in result.stderr, f"{shell} {system}")
                check(files(other / "home") == [] and len(server.requests) == count, f"{shell} {system} touched something")
            print("  skipped under busybox sh" if standalone else "  " + result.stderr.strip())

            case("a Mac installs the macOS archive")
            if standalone or SYSTEM == "macos":
                print("  skipped under busybox sh" if standalone else "  the good install above was one")
            else:
                mac_root = place / "mac-releases"
                release(mac_root, "0.12.0", latest=True, platform="macos-arm64")
                mac_server = Server(mac_root)
                # Natively, and from a shell under Rosetta, which says x86_64.
                for label, machine, translated in (("mac", "arm64", False), ("rosetta", "x86_64", True)):
                    mac = place / label
                    (mac / "home").mkdir(parents=True)
                    mac_server.requests.clear()
                    result = run(shell, mac / "home", mac_server,
                                 toolbox(mac, uname=("Darwin", machine), translated=translated))
                    check(result.returncode == 0, f"{shell} {label} install exit {result.returncode}: {result.stderr}")
                    check(mac_server.requests == ["/latest/download/SHA256SUMS.txt",
                                                  "/download/v0.12.0/sidelit-host-0.12.0-macos-arm64.tar.gz"],
                          f"{shell} {label} downloads {mac_server.requests}")
                    check(os.readlink(mac / "home/.local/bin/sidelit").endswith("/0.12.0/sidelit-host"),
                          f"{shell} {label} link")

            case("an existing sidelit that is not ours stops it")
            for kind in ("file", "link"):
                foreign = place / f"foreign-{kind}"
                (foreign / ".local/bin").mkdir(parents=True)
                mine = foreign / ".local/bin/sidelit"
                if kind == "file":
                    mine.write_text("#!/bin/sh\necho mine\n")
                else:
                    mine.symlink_to("/Applications/Sidelit.app/Contents/MacOS/sidelit")
                count = len(server.requests)
                result = run(shell, foreign, server, path)
                check(result.returncode == 1 and "Nothing was changed" in result.stderr, f"{shell} foreign {kind}")
                check(files(foreign) == [".local", ".local/bin", ".local/bin/sidelit"], f"{shell} foreign {kind} left {files(foreign)}")
                check(len(server.requests) == count, f"{shell} foreign {kind} downloaded")
                check(mine.is_symlink() == (kind == "link"), f"{shell} foreign {kind} kept")
                check(("app's" in result.stderr) == (SYSTEM == "macos"), f"{shell} foreign {kind} app note")
                print("  " + result.stderr.strip())
                if not standalone and SYSTEM != "macos":
                    mac = place / f"foreign-{kind}-mac"
                    (mac / "home").mkdir(parents=True)
                    shutil.copytree(foreign / ".local", mac / "home/.local", symlinks=True)
                    result = run(shell, mac / "home", server, toolbox(mac, uname=("Darwin", "arm64")))
                    check(result.returncode == 1 and "probably the app's own sidelit command" in result.stderr,
                          f"{shell} foreign {kind} app note on a Mac")
                    check(len(server.requests) == count, f"{shell} foreign {kind} on a Mac downloaded")

            case("wget when there is no curl")
            # A Mac has no wget unless someone installed one; busybox brings its own.
            if standalone or shutil.which("wget"):
                plain = place / "wget"
                plain.mkdir()
                (plain / "home").mkdir()
                result = run(shell, plain / "home", server, toolbox(plain, leave_out=("curl",)))
                check(result.returncode == 0, f"{shell} wget exit {result.returncode}: {result.stderr}")
                check(os.readlink(plain / "home/.local/bin/sidelit").endswith("/0.12.0/sidelit-host"), f"{shell} wget link")
            else:
                print("  no wget here")
            if not standalone:
                neither = place / "neither"
                neither.mkdir()
                (neither / "home").mkdir()
                result = run(shell, neither / "home", server, toolbox(neither, leave_out=("curl", "wget")))
                check(result.returncode == 1 and "neither curl nor wget" in result.stderr, f"{shell} no downloader")

            case("a script cut short runs nothing")
            text = SCRIPT.read_text()
            # Every line end, every 97th byte, and every byte of the last two lines.
            tail = text.rstrip("\n").rfind("\n", 0, text.rstrip("\n").rfind("\n"))
            cuts = sorted({i + 1 for i, c in enumerate(text) if c == "\n"} | set(range(0, len(text), 97))
                          | set(range(tail, len(text))))
            cut_home = place / "cut"
            cut_home.mkdir()
            count = len(server.requests)
            for cut in cuts[:-1]:
                if text[:cut].rstrip().endswith('sidelit_install_host "$@" end'):
                    continue
                # With a version given, as `sh -s -- 0.12.0` does.
                run(shell, cut_home, server, path, ["0.12.0"], script=text[:cut])
                if files(cut_home) or len(server.requests) != count:
                    check(False, f"{shell} cut at {cut} ran: {files(cut_home)}")
                    break
            else:
                print(f"  {len(cuts) - 1} cuts, nothing ran")

        if options.binary:
            print("real binary:")
            version = subprocess.run([options.binary, "--version"], capture_output=True, text=True).stdout.split()[1]
            real_root = tmp / "real-releases"
            release(real_root, version, binary=options.binary.read_bytes(), latest=True)
            real_server = Server(real_root)
            home = tmp / "real-home"
            home.mkdir()
            # As on a machine where Claude Code is set up: setup links the skill there too.
            (home / ".claude").mkdir()
            (tmp / "real").mkdir()
            result = run("dash", home, real_server, toolbox(tmp / "real"))
            check(result.returncode == 0, f"real install exit {result.returncode}: {result.stderr}")
            skill = home / ".agents/skills/sidelit/SKILL.md"
            check(skill.exists() and skill.read_text() == (REPO / "skills/sidelit/SKILL.md").read_text(),
                  "real setup installed the skill")
            check(os.readlink(home / ".claude/skills/sidelit") == os.readlink(home / ".agents/skills/sidelit"),
                  "real setup linked the skill for Claude Code to the same package")
            for name in ("sidelit", "sidelit-host"):
                out = subprocess.run([home / ".local/bin" / name, "--version"], capture_output=True, text=True).stdout
                check(out == f"Sidelit {version} host\n", f"real {name} --version: {out!r}")
            print("  " + result.stdout.strip().replace("\n", "\n  "))

    if failures:
        print(f"{len(failures)} failed")
        sys.exit(1)
    print("All install-host.sh cases passed.")


if __name__ == "__main__":
    main()
