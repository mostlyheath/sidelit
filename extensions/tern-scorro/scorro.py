"""Hand one snapshot to the browser block beside the requesting Tern pane."""
from base64 import b64encode
from contextlib import contextmanager
from io import BytesIO
import gzip
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import threading
import time

ASSETS = Path(__file__).resolve().parent / "generated"
sys.path.insert(0, str(ASSETS))
from markdown import read_markdown, read_pdf

sys.path.insert(0, str(ASSETS.parents[1] / "scorro"))
from bridge import snapshot as fetch


def render(path, via_host=False):
    pdf = path.suffix.lower() == ".pdf"
    template = "pdf.html" if pdf else "reader.html"
    snapshot = dict(version=1, title=path.name)
    if pdf:
        data = fetch(path) if via_host else read_pdf(path)
        snapshot.update(size=len(data))
    else:
        snapshot.update(text=fetch(path).decode("utf-8-sig") if via_host else read_markdown(path))
    metadata = json.dumps(snapshot, ensure_ascii=True).replace("<", "\\u003c")
    html = (ASSETS / template).read_bytes()
    output = BytesIO()
    with gzip.GzipFile(fileobj=output, mode="wb", compresslevel=2) as stream:
        before, _, after = html.partition(b"__SCORRO_PDF__")
        stream.write(before.replace(b"__SCORRO_SNAPSHOT__", metadata.encode("ascii"), 1))
        if pdf:
            if not after:
                raise ValueError("Reader assets need rebuilding")
            for i in range(0, len(data), 196608):
                stream.write(b'<script type="application/octet-stream" data-pdf>')
                stream.write(b64encode(data[i:i + 196608]))
                stream.write(b"</script>")
            stream.write(after)
    return output.getvalue()


@contextmanager
def handoff(path, via_host=False):
    # Remote Tern forwards loopback through the pane's own host connection.
    # No path endpoint, disk copy, background service or tailnet listener.
    page = "/" + secrets.token_hex(24)
    resources = {page: render(path, via_host)}
    lock = threading.Lock()
    active = set()
    stopped = threading.Event()

    class Forwarder(ThreadingHTTPServer):
        # Browser preconnects can arrive before the actual request. Bound
        # simultaneous sockets and interrupt incomplete reads on expiry.
        def process_request(self, request, address):
            with lock:
                if stopped.is_set() or len(active) >= 4:
                    super().shutdown_request(request)
                    return
                active.add(request)
            super().process_request(request, address)

        def shutdown_request(self, request):
            super().shutdown_request(request)
            with lock:
                active.discard(request)

        def handle_error(self, request, address):
            pass  # A disconnected forwarder must not log the capability.

    class Snapshot(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass  # Request targets are private, single-use capabilities.

        def setup(self):
            self.request.settimeout(5)
            super().setup()

        def do_GET(self):
            # Consume the capability once, before sending any bytes.
            with lock:
                body = resources.pop(self.path, None)
                if body is not None:
                    stopped.set()
            if body is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.request.settimeout(30)
            self.wfile.write(body)

    with Forwarder(("127.0.0.1", 0), Snapshot) as server:
        server.timeout = 0.1

        def serve():
            try:
                while not stopped.is_set():
                    server.handle_request()
            finally:
                server.server_close()

        thread = threading.Thread(target=serve, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}{page}"
        finally:
            with lock:
                stopped.set()
                resources.clear()
                pending = list(active)
            for request in pending:
                try:
                    request.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
            thread.join()


def browser(**operation):
    result = subprocess.run(["tern", "browser", json.dumps(operation)], check=True,
                            capture_output=True, timeout=12)
    return json.loads(result.stdout)["ok"]


def show(path, owner, via_host=False):
    if owner <= 0:
        raise ValueError("Missing pane")
    with handoff(path, via_host) as url:
        block = browser(op="open", owner=owner, how="beside", url=url)["block"]
        try:
            deadline = time.monotonic() + 45
            while time.monotonic() < deadline:
                state = browser(op="state", block=block)
                if state.get("url") == url:
                    if state.get("title") == "Scorro · Ready":
                        return
                    if state.get("title") == "Scorro · Failed" or state.get("error"):
                        raise ValueError("Reader failed")
                time.sleep(0.15)
            raise TimeoutError()
        finally:
            browser(op="release", block=block)


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2 and sys.argv[2:] != ["--sidelit"]:
            raise ValueError()
        show(Path(sys.argv[1]), int(os.environ["TERN_PANE"]), len(sys.argv) == 3)
    except (OSError, KeyError, ValueError, TypeError, subprocess.SubprocessError):
        sys.exit("Check Tern's browser connection and choose saved Markdown up to 4 MiB or PDF up to 64 MiB.")
