"""Sample just the temporary simulator. RSS includes shared mappings."""
import subprocess
import sys
import time

while True:
    table = subprocess.check_output(["xcrun", "simctl", "spawn", sys.argv[1], "launchctl", "list"], text=True)
    pids = {}
    for line in table.splitlines():
        parts = line.split()
        if len(parts) != 3 or not parts[0].isdigit():
            continue
        if "com.mostlyheath.sidelit.ios" in parts[2]:
            pids[parts[0]] = "app"
        elif "com.apple.WebKit." in parts[2]:
            pids[parts[0]] = "webkit"
    rss = {"app": 0, "webkit": 0}
    rows = [line.split(maxsplit=3) for line in subprocess.check_output(["ps", "-axo", "pid=,ppid=,rss=,comm="], text=True).splitlines()]
    parents = {ppid for pid, ppid, _, _ in rows if pids.get(pid) == "app"}
    for pid, ppid, size, exe in rows:
        if ppid in parents and "/com.apple.WebKit." in exe:
            pids[pid] = "webkit"
        if pid in pids:
            rss[pids[pid]] += int(size)
    print(round(time.time(), 2), rss["app"], rss["webkit"], flush=True)
    time.sleep(.35)
