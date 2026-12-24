"""Measure local snapshot transport with generated data and an isolated debug host."""
import argparse
import json
from pathlib import Path
import runpy
from statistics import median
from time import perf_counter

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--runs", type=int, default=3, choices=range(1, 21))
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
test = runpy.run_path(str(root / "extensions/scorro/test_bridge.py"))
if not test["BINARY"].is_file():
    parser.error("Build the debug host first.")
with test["isolated"]() as folder:
    for mib in [1, 17, 64]:
        path = folder / "transfer.pdf"
        # Exercise the transfer protocol only. A PDF header and padding are enough.
        with path.open("wb") as stream:
            stream.write(b"%PDF-1.7\n")
            stream.truncate(mib * 1024 * 1024)
        expected = path.read_bytes()
        samples = []
        for _ in range(args.runs):
            start = perf_counter()
            data = test["bridge"]["snapshot"](path)
            samples.append(round(1000 * (perf_counter() - start), 1))
            if data != expected:
                raise ValueError("Snapshot mismatch")
            del data
        print(json.dumps(dict(bytes=len(expected), medianMs=median(samples), samplesMs=samples)), flush=True)
