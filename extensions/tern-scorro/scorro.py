"""Hand one snapshot to the browser block beside the requesting Tern pane."""
from base64 import b64encode
from contextlib import contextmanager
from io import BytesIO
import gzip
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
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
from bridge import Documents, snapshot as fetch


CHUNK = 64 * 1024


def adaptive(data):
    # A whole gzip page is cheaper for small or highly compressible PDFs.
    if len(data) <= 8 * 1024 * 1024:
        return False
    offsets = [0, len(data) // 2, len(data) - CHUNK]
    sample = b"".join(data[i:i + CHUNK] for i in offsets)
    return len(gzip.compress(sample, compresslevel=2)) * 2 >= len(sample)


def page_blocks(data):
    # PDF.js walks page dictionaries to validate the last page. These are
    # placement hints only. A match inside a stream just moves a block earlier.
    if len(data) <= 8 * 1024 * 1024:
        return []
    blocks = []
    marker = re.compile(rb"/Type[\x00\t\n\f\r ]{0,16}/Page\b")
    start = CHUNK
    while len(blocks) < 16 and (match := marker.search(data, start)):
        block = match.start() // CHUNK * CHUNK
        blocks.append(block)
        start = block + CHUNK
    return blocks


class Ranges:
    """One immutable snapshot. Claim each aligned block at most once under the handoff lock."""
    def __init__(self, data):
        self.data = data
        self.key = secrets.token_hex(24)
        self.revision = secrets.token_hex(24)
        self.pending = set(range(CHUNK, len(data), CHUNK))

    def claim(self, header, tag):
        if tag != '"' + self.revision + '"':
            return 412
        match = re.fullmatch(r"bytes=([0-9]{1,8})-([0-9]{1,8})", header)
        if not match:
            return 416
        start, last = map(int, match.groups())
        end = last + 1
        if (start % CHUNK or not start < end <= len(self.data) or end - start > 1048576
                or (end != len(self.data) and end % CHUNK)):
            return 416
        blocks = range(start, end, CHUNK)
        if not self.pending.issuperset(blocks):
            return 409
        self.pending.difference_update(blocks)
        return start, end


class Refresh(Documents):
    """One foreground Tern session. Every successful response rotates the request key."""
    def __init__(self, path, more=()):
        super().__init__([path, *more])
        self.proof = secrets.token_hex(24)
        self.key = secrets.token_hex(24)
        self.closed = threading.Event()


def prepare(path, via_host=False, delivery="auto", session=None):
    ranges = None
    pdf = path.suffix.lower() == ".pdf"
    template = "pdf.html" if pdf else "reader.html"
    snapshot = dict(version=1, title=path.name)
    if session:
        if not via_host or session.client.path != path or pdf:
            raise ValueError()
        snapshot.update(version=3, channel="tern", proof=session.proof, key=session.key,
                        titles=[file.path.name for file in session.files], text=session.client.read())
    elif pdf:
        data = fetch(path) if via_host else read_pdf(path)
        snapshot.update(size=len(data))
        if len(data) > CHUNK and (delivery == "ranges" or (delivery == "auto" and adaptive(data))):
            ranges = Ranges(data)
            snapshot.update(version=2, key=ranges.key, revision=ranges.revision)
            blocks = page_blocks(data)
            if blocks:
                snapshot.update(version=3, blocks=blocks)
                ranges.pending.difference_update(blocks)
            data = b"".join(data[i:i + CHUNK] for i in [0, *blocks])
    else:
        snapshot.update(text=fetch(path).decode("utf-8-sig") if via_host else read_markdown(path))
    metadata = json.dumps(snapshot, ensure_ascii=True).replace("<", "\\u003c")
    html = (ASSETS / template).read_bytes()
    if ranges or session:
        # Only pages with a scoped capability may use the forwarded origin.
        html = html.replace(b"default-src 'none';", b"default-src 'none'; connect-src 'self';", 1)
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
    return output.getvalue(), ranges


@contextmanager
def handoff(path, via_host=False, delivery="auto", session=None):
    # Remote Tern forwards loopback through the pane's own host connection.
    # No path endpoint, disk copy, background service or tailnet listener.
    page = "/" + secrets.token_hex(24)
    html, ranges = prepare(path, via_host, delivery, session)
    resources = {page: html}
    del html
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

        def do_POST(self):
            action = self.headers.get("X-Scorro", "")
            match = re.fullmatch(r"select-(0|[1-9][0-9]?)", action)
            with lock:
                allowed = (session and not resources and not stopped.is_set() and session.key
                           and self.path == "/" + session.key
                           and (action in ("refresh", "close", "check")
                                or (match and int(match[1]) < len(session.files))))
                if allowed:
                    session.key = None
            if not allowed:
                self.send_error(404)
                return
            if self.headers["X-Scorro"] == "close":
                self.send_response(204)
                self.end_headers()
                stopped.set()
                session.closed.set()
                return
            try:
                if action == "check":
                    payload = {"changed": session.client.changed()}
                else:
                    payload = {"text": session.select(int(match[1]) if match else session.index)}
            except (ValueError, OSError, subprocess.SubprocessError):
                self.send_error(410)
                stopped.set()
                session.closed.set()
                return
            with lock:
                if stopped.is_set():
                    return
                session.key = secrets.token_hex(24)
                result = {"version": 1, "key": session.key, "proof": session.proof,
                          "index": session.index, **payload}
            body = json.dumps(result, ensure_ascii=False).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.headers_for_body(body)

        def do_GET(self):
            interval = None
            with lock:
                body = resources.pop(self.path, None)
                if body is not None:
                    if not ranges and not session:
                        stopped.set()
                elif (ranges and not resources and not stopped.is_set()
                      and self.path == "/" + ranges.key):
                    interval = ranges.claim(self.headers.get("Range", ""), self.headers.get("If-Match"))
                    if not ranges.pending:
                        stopped.set()
            if body is not None:
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Encoding", "gzip")
            elif isinstance(interval, tuple):
                start, end = interval
                body = memoryview(ranges.data)[start:end]
                self.send_response(206)
                self.send_header("Content-Range", f"bytes {start}-{end-1}/{len(ranges.data)}")
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("ETag", '"' + ranges.revision + '"')
            else:
                self.send_error(interval or 404)
                return
            self.headers_for_body(body)

        def headers_for_body(self, body):
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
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


def show(path, owner, via_host=False, delivery="auto", refresh=False, more=()):
    if owner <= 0:
        raise ValueError("Missing pane")
    if more and not refresh:
        raise ValueError()
    session = Refresh(path, more) if refresh else None
    with handoff(path, via_host, delivery, session) as url:
        block = browser(op="open", owner=owner, how="beside", url=url)["block"]
        try:
            deadline = time.monotonic() + (180 if path.suffix.lower() == ".pdf" else 45)
            loaded = False
            while time.monotonic() < deadline:
                state = browser(op="state", block=block)
                if loaded and state.get("url") != url:
                    raise ValueError("Reader navigated away")
                if state.get("url") == url:
                    loaded = True
                    if state.get("title") == "Scorro · Ready":
                        break
                    if state.get("title") in ("Scorro · Failed", "Scorro · Closed") or state.get("error"):
                        raise ValueError("Reader failed")
                time.sleep(0.75 if state.get("title") == "Scorro · Reading" else 0.15)
            else:
                raise TimeoutError()
        finally:
            browser(op="release", block=block)
        if session:
            # The foreground launcher owns the listener. No detached service.
            session.closed.wait(600)


if __name__ == "__main__":
    try:
        import argparse
        parser = argparse.ArgumentParser()
        parser.add_argument("path", type=Path)
        parser.add_argument("--session", action="store_true")
        parser.add_argument("--sidelit", action="store_true")
        parser.add_argument("--delivery", choices=["auto", "snapshot", "ranges"], default="auto")
        parser.add_argument("more", nargs="*", type=Path)
        args = parser.parse_intermixed_args()
        show(args.path, int(os.environ["TERN_PANE"]), args.sidelit, args.delivery, args.session, args.more)
    except (OSError, KeyError, ValueError, TypeError, subprocess.SubprocessError):
        sys.exit("Check Tern's browser connection and choose saved Markdown up to 4 MiB or PDF up to 64 MiB.")
