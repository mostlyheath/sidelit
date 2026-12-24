"""Run the Swift probe against generated files and private, disposable hosts."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import select
import socket
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[3]
HOST = ROOT / "host/target/debug/sidelit-host"
PROBE = ROOT / "client/target/debug/swift-probe"


def line(process):
    if not select.select([process.stdout], [], [], 45)[0]:
        raise TimeoutError("Fixture timed out")
    return process.stdout.readline()


def stop(process):
    if process.poll() is None:
        process.terminate()
        process.wait(timeout=5)
    process.stdout.close()
    if process.stdin:
        process.stdin.close()


def run(base, stack):
    pdf = subprocess.check_output(["node", "--input-type=module", "-e",
                                   'import {report,fixtures} from "./bench/pdf/fixtures.mjs";'
                                   'process.stdout.write(report(fixtures.plates))'], cwd=ROOT)
    clients = []
    for _ in range(2):
        probe = subprocess.Popen([PROBE], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0)
        stack.callback(stop, probe)
        clients.append(probe)

    def start(label, text):
        home = base / label
        docs = home / "docs"
        docs.mkdir(parents=True, exist_ok=True)
        (docs / "same.md").write_text(text)
        (docs / "plates.pdf").write_bytes(pdf)
        env = dict(os.environ, HOME=str(home), XDG_RUNTIME_DIR=str(home), XDG_STATE_HOME=str(home / "state"))
        host = subprocess.Popen([HOST, "serve", "--root", docs, "--listen", "127.0.0.1:0"],
                                stdout=subprocess.PIPE, env=env)
        stack.callback(stop, host)
        endpoint = json.loads(line(host))
        endpoint.update(root=str(docs), pdfSize=len(pdf))
        for client in clients:
            client.stdin.write(json.dumps(endpoint).encode() + b"\n")
        return host

    left = start("one", "# First")
    start("two", "# Second")
    if any(line(client) != b"watching\n" for client in clients):
        raise RuntimeError("Initial document checks failed")
    updated = base / "one/docs/new.md"
    updated.write_text("# Updated")
    updated.replace(updated.with_name("same.md"))
    if any(line(client) != b"replace\n" for client in clients):
        raise RuntimeError("Watch or refresh failed")
    left.terminate()
    left.wait(timeout=5)
    start("one", "# Replaced")
    # Complete hello, then reset exactly while the client awaits ping.
    # A clean EOF alone misses the Foundation exception on macOS.
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        listener.settimeout(10)
        for client in clients:
            endpoint = dict(port=listener.getsockname()[1], token="fixture", root="/fixture", pdfSize=0)
            client.stdin.write(json.dumps(endpoint).encode() + b"\n")
            with listener.accept()[0] as peer, peer.makefile("rb") as stream:
                peer.settimeout(10)
                hello = json.loads(stream.readline(4096))
                if hello["op"] != "hello":
                    raise RuntimeError("Expected hello")
                reply = dict(v=1, id=hello["id"], root="/fixture", protocols=[1], capabilities=["pdfFiles"])
                peer.sendall(json.dumps(reply).encode() + b"\n")
                if json.loads(stream.readline(4096))["op"] != "ping":
                    raise RuntimeError("Expected ping")
                peer.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    if any(line(client) != b"passed\n" or client.wait(timeout=5) != 0 for client in clients):
        raise RuntimeError("Replacement or isolation failed")
    print("Swift + Rust passed: two clients, two hosts, denial, conditional Markdown, multi-chunk PDFs, watch, replacement, reset isolation")


with tempfile.TemporaryDirectory(dir="/tmp") as folder, ExitStack() as stack:
    run(Path(folder).resolve(), stack)
