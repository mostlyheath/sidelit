"""Run a verified build from Slarti's logged-in signing session."""
import json
import re
import secrets
import signal
import subprocess
import sys
import time


def rex(*args):
    return subprocess.check_output(["rex", "--autostart=false", *args], text=True).strip()


def inventory(session):
    windows = json.loads(rex("window", "ls", "-s", session, "--json"))
    blocks = json.loads(rex("block", "ls", "-s", session, "--json"))
    return (windows["label"], [w["window_id"] for w in windows["windows"]],
            [(b["block_id"], b.get("owner")) for b in blocks["blocks"]])


def stop(*_):
    raise KeyboardInterrupt


def sign(directory, upload):
    if not re.fullmatch(r"[0-9a-f]{64}|dev", directory) or (directory == "dev" and upload):
        sys.exit("Supply a verified snapshot directory")
    label = "sidelit-ios-" + secrets.token_hex(6)
    command = "cd ~/Library/Caches/Sidelit-iOS/" + directory + " && zsh Release/archive.zsh"
    command += " --upload" if upload else ""
    command += '; rc=$?; echo SIDELIT_EXIT_$rc; sleep 10; exit "$rc"'
    session = created = None
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGHUP, stop)
    try:
        session = rex("new", label, "--host", "slarti", "--", "/bin/zsh", "-lc", command)
        created = inventory(session)
        print(session, created, flush=True)
        end = time.monotonic() + 1800
        seen = set()
        while time.monotonic() < end:
            for line in rex("capture", "-s", session, "--trim", "--unwrap").splitlines():
                if re.fullmatch(r"SIDELIT_EXIT_\d+", line):
                    return int(line.split("_")[-1])
                if line and line not in seen:
                    seen.add(line)
                    print(line, flush=True)
            time.sleep(3)
        sys.exit("Signing timeout")
    finally:
        if session and created and created[0] == label and len(created[1]) == len(created[2]) == 1 and created == inventory(session):
            rex("session", "kill", session)
            print("Closed", session)
        elif session:
            print("Verify ownership before cleanup", session, created)


if __name__ == "__main__":
    sys.exit(sign(sys.argv[1], "--upload" in sys.argv))
