"""Obsidian Reading View on Linux. Run inside the disposable benchmark sandbox only."""
import json
import os
from pathlib import Path
import time
import urllib.request

import websocket


def connect():
    for _ in range(100):
        targets = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/list", timeout=3))
        for target in targets:
            if target["type"] == "page" and "Obsidian 1.15.1" in target["title"]:
                return websocket.create_connection(target["webSocketDebuggerUrl"], suppress_origin=True, timeout=60)
        time.sleep(.1)
    raise TimeoutError("Obsidian workspace")


def rpc(method, **params):
    ws.send(json.dumps(dict(id=1, method=method, params=params)))
    while True:
        reply = json.loads(ws.recv())
        if "id" in reply:
            return reply["result"]


def evaluate(expression):
    result = rpc("Runtime.evaluate", expression=expression, awaitPromise=True, returnByValue=True)
    if "exceptionDetails" in result:
        raise RuntimeError(result["exceptionDetails"])
    return result["result"].get("value")


def memory():
    peaks = []
    for process in Path("/proc").glob("[0-9]*"):
        try:
            if b"--type=renderer" in (process / "cmdline").read_bytes():
                for line in (process / "status").read_text().splitlines():
                    if line.startswith("VmHWM:"):
                        peaks.append(int(line.split()[1]) / 1024)
        except FileNotFoundError:
            pass
    return max(peaks)


# The original report exists on disk before Obsidian starts. Its metadata may already be indexed.
ws = connect()
size = os.environ["SIZE"]
assert size in ("small", "medium", "large")
time.sleep(.5)
evaluate("""
window.bench = {
    view: () => document.querySelector(".markdown-preview-view"),
    visible(text) {
        const view = this.view();
        if (!view) return false;
        const bounds = view.getBoundingClientRect();
        return [...view.querySelectorAll("p")].some(p => {
            if (!p.textContent.includes(text)) return false;
            const rect = p.getBoundingClientRect();
            return rect.width > 0 && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
        });
    },
    async open(name, phrase) {
        const leaf = app.workspace.getLeaf();
        const file = app.vault.getAbstractFileByPath(name + ".md");
        if (!file) throw Error("Report unavailable");
        const start = performance.now();
        let last = start, gap = 0;
        const opened = leaf.openFile(file);
        do {
            await new Promise(requestAnimationFrame);
            const now = performance.now();
            gap = Math.max(gap, now-last);
            last = now;
            if (now-start > 30000) throw Error("First paragraph unavailable");
        } while (!this.visible(phrase));
        const first = performance.now() - start;
        await opened;
        return {first, gap};
    }
}; true
""")
for turn in range(3):
    evaluate("bench.open('start', 'Benchmark landing page')")
    time.sleep(.3)
    data = dict(size=size, turn=turn, baselineMiB=memory(), viewport=evaluate("[innerWidth,innerHeight]"),
                load=os.getloadavg()[0], round=int(os.environ["ROUND"]))
    data.update(evaluate("bench.open('" + size + "', 'The observatory logged each exposure')"))
    time.sleep(.5)
    data["openPeakMiB"] = memory()
    data["scroll"] = evaluate("""
        (async () => {
            const view = bench.view();
            let last = performance.now(), worst = 0, gaps = 0;
            for (let i=0; i<48; ++i) {
                view.scrollTop += 180;
                await new Promise(requestAnimationFrame);
                const now = performance.now();
                worst = Math.max(worst, now-last);
                if (now-last >= 50) gaps++;
                last = now;
            }
            if (!view.scrollTop) throw Error("Reading view did not scroll");
            const pixels = view.scrollTop;
            view.scrollTop = 0;
            return {worst, gaps, pixels, paragraphs:view.querySelectorAll("p").length};
        })()
    """)
    time.sleep(.3)
    if not evaluate('app.commands.executeCommandById("editor:open-search")'):
        raise RuntimeError("Missing find action")
    time.sleep(.1)
    evaluate("""
        var field = document.activeElement;
        if (field.placeholder !== 'Find...') throw Error("Missing search field");
        field.select();
        field.addEventListener("input", () => { bench.findStart = performance.now() }, {once:true});
        true
    """)
    rpc("Input.insertText", text="Hawthorn observatory archive, leaf 938")
    # Reproduce the observation deadlines used in the original runs.
    deadline = 15000 if data["round"] == 0 and size in ("small", "medium") else 3000
    data["find"] = evaluate("""
        (async () => {
            if (!bench.findStart) throw Error("No search event");
            do {
                await new Promise(requestAnimationFrame);
                if (performance.now() - bench.findStart > DEADLINE) return null;
            } while (!bench.visible("Hawthorn observatory archive, leaf 938"));
            return performance.now() - bench.findStart;
        })()
    """.replace("DEADLINE", str(deadline)))
    if data["find"] is None and deadline == 3000:
        data["diagnostic"] = evaluate("""[
            document.activeElement.closest('.document-search-container')?.innerText,
            bench.view().scrollTop, bench.view().scrollHeight,
            bench.view().innerText.slice(-150),
            bench.view().innerText.includes('Hawthorn observatory archive, leaf 938')
        ]""")
    data["peakMiB"] = memory()
    # Check the cause of a miss after the final timed observation.
    if data["round"] == 2 and turn == 2 and data["find"] is None:
        for kind in ("keyDown", "keyUp"):
            rpc("Input.dispatchKeyEvent", type=kind, key="Enter", code="Enter", windowsVirtualKeyCode=13)
        time.sleep(.8)
        data["afterEnter"] = evaluate("""[
            document.activeElement.value,
            document.activeElement.closest('.document-search-container')?.innerText,
            bench.visible("Hawthorn observatory archive, leaf 938")
        ]""")
        evaluate("bench.view().scrollTop = bench.view().scrollHeight")
        time.sleep(.5)
        data["atEnd"] = evaluate('bench.view().innerText.includes("Hawthorn observatory archive, leaf 938")')
        if size == "medium":
            data["endProbe"] = evaluate("""
                (async () => {
                    for (let i=0; i<3; i++) {
                        bench.view().scrollTop = bench.view().scrollHeight;
                        await new Promise(r => setTimeout(r, 180));
                    }
                    return [bench.view().scrollTop, bench.view().scrollHeight, bench.view().innerText.slice(-280)];
                })()
            """)
    print(json.dumps(data), flush=True)
    for kind in ("keyDown", "keyUp"):
        rpc("Input.dispatchKeyEvent", type=kind, key="Escape", code="Escape", windowsVirtualKeyCode=27)
    time.sleep(.1)
    evaluate("bench.view().scrollTop = 0")
    time.sleep(.15)
