"""Compare page placement on generated plates through the real Tern launcher."""
import json
import os
import runpy
import subprocess
import time
from unittest.mock import patch

api = runpy.run_path("extensions/tern-scorro/scorro.py")
isolated = runpy.run_path("extensions/scorro/test_bridge.py")["isolated"]
owner = int(os.environ["TERN_PANE"])
environment = dict(os.environ)
run = subprocess.run


def connected(args, **options):
    # Only the browser controller needs the actual pane environment.
    if args[0] == "tern":
        options["env"] = environment
    return run(args, **options)


def measure(path, hints, pair):
    browser = api["browser"]
    block = url = first = None
    requests = 0
    claim = api["Ranges"].claim

    def count(self, header, tag):
        nonlocal requests
        result = claim(self, header, tag)
        if isinstance(result, tuple):
            requests += 1
        return result

    def observe(op, **args):
        nonlocal block, url, first
        reply = browser(op=op, **args)
        if op == "open":
            block, url = reply["block"], args["url"]
        if op == "state" and reply.get("url") == url and first is None:
            if reply.get("title") in ("Scorro · Reading", "Scorro · Ready"):
                first = time.monotonic()
        return reply

    overrides = {"browser": observe}
    if not hints:
        overrides["page_blocks"] = lambda data: []
    try:
        with patch.dict(api["show"].__globals__, overrides), patch.object(api["Ranges"], "claim", count):
            start = time.monotonic()
            api["show"](path, owner, via_host=True)
            finish = time.monotonic()
        if not requests or first is None:
            raise RuntimeError("Expected an adaptive PDF transfer")
        print(json.dumps(dict(pair=pair, hints=hints, requests=requests,
                              firstMs=round((first - start) * 1000),
                              returnMs=round((finish - start) * 1000))), flush=True)
    finally:
        if block and browser(op="state", block=block).get("url") == url:
            browser(op="close", block=block)


rounds = int(os.environ.get("ROUNDS", "3"))
if not 1 <= rounds <= 6:
    raise ValueError("Choose 1 to 6 pairs")
pdf = subprocess.check_output(["node", "--input-type=module", "-e",
                               'import {report,fixtures} from "./bench/pdf/fixtures.mjs";'
                               'process.stdout.write(report(fixtures.plates))'])
with isolated() as root, patch.object(subprocess, "run", connected):
    path = root / "plates.pdf"
    path.write_bytes(pdf)
    for pair in range(rounds):
        for hints in (True, False) if pair % 2 == 0 else (False, True):
            measure(path, hints, pair)
