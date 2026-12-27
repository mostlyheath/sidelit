#!/usr/bin/env python3
"""Build from a clean checkout on Arthur, verify and run on Slarti."""
import argparse
import hashlib
import io
import os
from pathlib import Path
import subprocess
import tarfile

from sign import sign

os.chdir(Path(__file__).resolve().parents[2])
parser = argparse.ArgumentParser()
parser.add_argument("--upload", action="store_true")
args = parser.parse_args()
if subprocess.check_output(["git", "status", "--porcelain"]):
    raise SystemExit("Commit work before packaging.")
commit = subprocess.check_output(["git", "rev-parse", "HEAD"]).decode().strip()
if args.upload and subprocess.check_output(
    ["git", "ls-remote", "--exit-code", "origin", "refs/heads/main"]
).decode().split()[0] != commit:
    raise SystemExit("Publish the verified commit on main first.")
subprocess.run(["sh", "-c", "pnpm exec tsc -p ios/Reader"], check=True)
subprocess.run(["sh", "-c", "pnpm exec node ios/Reader/build.mjs"], check=True)
source = subprocess.check_output(["git", "archive", commit + ":ios", "Sidelit.xcodeproj",
                                  "App", "Tests", "Info.plist", "Release"])
buffer = io.BytesIO()
with tarfile.open(fileobj=io.BytesIO(source)) as files, tarfile.open(fileobj=buffer, mode="w:gz") as out:
    for item in files:
        if item.isfile():
            out.addfile(item, files.extractfile(item))
    out.add("ios/Reader/dist/index.html", arcname="Reader/dist/index.html")
archive = buffer.getvalue()
digest = hashlib.sha256(archive).hexdigest()
print(commit, digest, flush=True)
# No untracked source, corpus or device credentials belong in a build.
receive = f"""set -eu
umask 077
cd ~/Library/Caches
mkdir -p Sidelit-iOS
cd Sidelit-iOS
mkdir {digest}
cd {digest}
cat > source.tgz
echo '{digest}  source.tgz' | shasum -a 256 -c -
tar -xzf source.tgz
zsh Release/simulator.zsh
"""
subprocess.run(["ssh", "slarti", receive], input=archive, check=True)
raise SystemExit(sign(digest, args.upload))
