# Recovery traffic during native Find on macOS

On 22 December 2026 we compared Sidelit at `d4afe0e` with the recovery change in `d77c23d` on the [physical Mac](README.md#physical-mac-on-22-december-2026). The machine had a 12-core M2 Pro, 16 GiB of RAM, macOS 27.2.1 and a WKWebView measuring 1180 × 800 at scale 2. Runs were serial, on AC power, with disposable background desktop-test bundles. B was the control (build ID ending in `2306`). A was built from the same checkout with the application patch applied (`2477`). Both IDs start with `d4afe0e`.

**We reverted the prototype in `084310c`.** In the six-visit native workload, the first large report followed four smaller visits. Its median peak fell by 59.6 MiB in the independent sampler. The next visit to that same report used 7.4 MiB more at the median. Native Find itself still took about 217 ms. Across the three [20-visit comparisons](#repeated-native-find-and-close), the median session peak rose from 670.8 to 789.8 MiB. The current app keeps its original recovery command.

## Where the peak occurs

The [previous comparison](mac-navigation.md) showed that how quickly we return from Find changes memory use. One other large operation overlaps that interval. The default 500 ms recovery writer includes both the draft and its disk snapshot, even for a newly opened document. The two copies can travel through the webview and native JSON bridge while the app is scrolling back from Find.

The [pilot](results/mac-lifetime/pilot.json) used periodic process discovery. The first large peaks were 704 and 697 MiB with recovery, 642 and 608 MiB without. The longest sample interval was 147 ms. For the [repeat](results/mac-lifetime/recovery.json) we identified the app, WebContent, GPU and Networking at Home and required the same process family at the end. This brought the longest interval down to 96 ms. The public build ran four times with recovery on, off, off, on. The first large peaks were 681.5 and 685.8 MiB with recovery, 637.9 and 625.7 MiB without. On reopen the direction reversed. Opt-out was a diagnostic in an empty test profile only.

For identical draft and baseline strings the prototype sent one copy with a reference within the same command. Rust reconstructed both strings before the existing checks. Every changed draft still travelled in full. The checkpoint schedule, private file format, recovery settings, document validation and reader behavior stayed the same. This optimization is in Sidelit. An embedded Scorro page has no recovery bridge.

## Memory with recovery enabled on both builds

Each peak is the highest sampled **sum** of physical footprints from just before the CLI handoff until the next open. The last visit in the timeline includes three seconds after returning Home. Cells show control / candidate in MiB.

| Diagnostic | Sessions per build | First large peak | Reopen peak | Whole session peak |
| --- | ---: | ---: | ---: | ---: |
| [Timeline](results/mac-lifetime/timeline.json) | 2 | 675.7 / 622.5 | 627.1 / 613.4 | 675.7 / 622.5 |
| [Independent rapid sampler](results/mac-lifetime/rapid.json) | 4 | 684.8 / 625.2 | 599.1 / 606.5 | 684.8 / 627.1 |

The timeline ran B A A B. At the first large peaks, WebContent accounted for 561.2 / 522.4 MiB and the app for 76.0 / 60.6 MiB on average. The native result was visible 225–230 ms from search start. The first observation of each corresponding 5,543,418-byte checkpoint came 303–331 ms from search start. Peaks came 362–750 ms after search began. Observing the file gives an upper bound on when it was replaced. It does not reveal when serialization started.

The rapid sampler ran B A A B A B B A and checked ownership on each reading. The largest interval between complete readings within a visit was 93 ms for both methods. Either sampler can miss brief peaks. The reported values include caches and allocator retention. They cannot distinguish live documents from reusable storage.

## Checkpoint cost

We measured 40 consecutive calls per fresh process on the generated 2.75 MB report. The [first control](results/mac-lifetime/save-before.json) and [last control](results/mac-lifetime/save-after.json) both took 53 ms at the median. The [two intervening runs](results/mac-lifetime/save-reference.json) both took 42 ms. Each call includes the JSON bridge, checks, write, sync and reply. The worst calls were 59 / 46 ms. After each batch the driver read the actual version 1 record and verified the document path, both strings against the original bytes and the disk hash. This check ran outside the timer.

After 40 writes the app alone still occupied 170.2 and 169.7 MiB on B, 167.8 and 165.3 MiB on A. Sending one string removes traffic through the bridge. It leaves both strings in the native recovery record and does little for that longer-term footprint.

## Reader timings

The [first](results/mac-lifetime/pair.json) and [second](results/mac-lifetime/repeat.json) standard comparisons had no memory sampler. The 96 visits give four observations per build, search mode, size and visit type. Each cell gives median milliseconds before / after except for the two maximum frame gaps. Opening and scrolling combine both search modes. Indexed includes opening the toolbar. Native includes the original `window.find()` call, centering, two frames and visible range verification. The small first visit also pays for the first use of the reader in that app process.

| Report | Visit | First prose | Ready | Indexed | Native | Opening gap | Scroll gap |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | First | 349 / 349 | 418 / 417 | 37.5 / 44 | 28.5 / 32 | 46 / 48 | 20 / 19 |
| 172 KB | Reopen | 83 / 84.5 | 119.5 / 126.5 | 50 / 50 | 33 / 33 | 27 / 26 | 20 / 19 |
| 901 KB | First | 89.5 / 90 | 179.5 / 181.5 | 30 / 23 | 79 / 82.5 | 36 / 40 | 27 / 23 |
| 901 KB | Reopen | 85 / 90 | 175.5 / 179.5 | 14 / 30.5 | 81 / 76 | 40 / 40 | 30 / 23 |
| 2.75 MB | First | 101 / 106 | 332 / 341 | 18.5 / 24.5 | 217.5 / 217 | 67 / 65 | 44 / 37 |
| 2.75 MB | Reopen | 105.5 / 100 | 335.5 / 333 | 28 / 36 | 214 / 211 | 66 / 66 | 39 / 39 |

Medium indexed reopens and large indexed visits were slower. Large synchronous indexed dispatch stayed at a median 5 ms on both builds. Time waiting for frames varied considerably. The candidate also took 9 ms longer to reach readiness on the first large visit. These small samples cannot establish parity or tail latency. All large native results were above 200 ms. Background checks exclude foreground presentation, physical keyboard input and assistive technology.

## Repeated native Find and Close

Each visit opens the 2.75 MB report, finds the last reference, returns to the start, scrolls through 30 frames and closes to Home. Each pair of visits uses a fresh path for the same bytes. Recovery stays enabled. These tests include active sampling and should be compared separately from the uninstrumented reader timings.

The first [20-visit run](results/mac-lifetime/switching.json) showed a risk the shorter benchmark missed. In both candidate processes, WebContent grew near the end. The total after three seconds at Home reached 452–498 MiB compared with 300–330 MiB on the control. The native app was smaller in both candidate runs. The rest of the footprint difference came almost entirely from WebContent.

| Visits | Build | Median visit peak MiB | Session peak MiB | 3 s after close MiB | 15 s after close MiB | Median / worst native ms |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 20 | B | 610.5 | 666.3 | 330.4 | — | 214 / 247 |
| 20 | A | 617.2 | 737.9 | 498.1 | — | 212.5 / 233 |
| 20 | A | 564.8 | 735.6 | 452.0 | — | 213 / 229 |
| 20 | B | 583.2 | 645.7 | 300.1 | — | 213 / 250 |
| 40 | A | 560.2 | 612.0 | 322.6 | 281.8 | 212.5 / 228 |
| 40 | B | 825.2 | 1,292.2 | 339.7 | 333.7 | 212 / 236 |
| 40 | B | 716.4 | 1,365.8 | 1,127.3 | 1,119.1 | 212 / 247 |
| 40 | A | 766.2 | 1,298.6 | 314.2 | 307.9 | 212 / 240 |

The [40-visit comparison](results/mac-lifetime/extended.json) reversed the order and kept sampling for 15 seconds after the final close. Both builds can exceed 1.2 GiB. In the first B process, WebContent alone reached 1,052 MiB at Home on visit 24, then fell to 350 MiB by visit 40. In the last A process it reached 1,113 MiB at Home on visit 24, then fell to 382 MiB by visit 40. In the second B process the rise began much later. WebContent alone still occupied 1,014 MiB after 15 seconds at Home. The other A process stayed below 415 MiB at Home through all 40 visits. These figures use the nearest sample to each Home event. The largest sampling interval was 95 ms.

The high peaks on A in the first 20-visit comparison therefore do not establish a new leak. The large swings on B also predate the change. The compact command improves the specific first-large peak in the mixed workload and makes a clean checkpoint faster. Neither result guarantees a lower memory ceiling across a long session.

### How many closed pages remain accessible?

The [next 20-visit run](results/mac-lifetime/pages.json) tracked the page element and last group with JavaScript weak references taken after the return check. At the end of each later visit we counted the previous targets that still resolved. We checked again at 3 and 15 seconds after the last close. The probe never requested collection.

| Build in run order | Session peak MiB | Most previous groups seen on a later visit | Wrappers / last groups at 15 s | WebContent MiB at 15 s |
| --- | ---: | ---: | ---: | ---: |
| A | 935.6 | 12 | 13 / 13 | 585.7 |
| B | 912.3 | 11 | 12 / 12 | 527.8 |
| B | 675.3 | 1 | 1 / 1 | 190.1 |
| A | 814.1 | 8 | 0 / 0 | 211.3 |

Every wrapper still accessible at Home had zero children. In the last A process the count of previous groups dropped from eight to zero between visits 16 and 17. The WebContent footprint correlates with how many targets still resolve. A weak reference alone cannot say whether an object has a strong reference or is awaiting collection. Reading one also keeps the target alive for the current task.

The [negative controls](results/mac-lifetime/controls.json) leave references untouched until after the last close. In the same task that observes the wrapper and last group, the diagnostic also takes weak references to the first and middle groups, a fresh plain object and an unattached div. The raw columns give the wrapper’s remaining child count (null if inaccessible), then booleans for the last group, object, div, first group and middle group. The two checks follow the clock at 3 and 15 seconds and include a WebDriver round trip.

| Build in run order | Session peak MiB | Wrappers at 15 s | First / middle / last groups | Plain object / div | WebContent MiB at 15 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| B | 742.2 | 5 | 5 / 5 / 5 | 0 / 0 | 300.5 |
| A | 890.8 | 11 | 11 / 11 / 11 | 0 / 0 | 526.5 |
| A | 765.6 | 9 | 9 / 9 / 9 | 0 / 0 | 376.9 |
| B | 652.9 | 1 | 0 / 0 / 0 | 0 / 0 | 182.8 |

Across 80 closed visits, all 160 unrelated targets had cleared by the last check. All three sampled groups still resolved together for 25 visits, even though the page elements were empty. This rules out a complete absence of collection. Older objects might be collected on a different schedule. The experiment cannot establish what owns the groups or how many blocks in each are still live.

In the first two sessions per build without weak references, both A peaks exceeded both B peaks. We saw the same ordering with untouched controls. The run that repeatedly checked weak references gave mixed results. Pooling all six 20-visit processes per build gives median session peaks of 670.8 MiB on B and 789.8 MiB on A. This is a risk signal across three related protocols, with substantial variation within builds. We kept the measurement tools and reverted the application patch. A follow-up should isolate the lifetime of detached groups during ordinary reading, indexed search and native search separately, including the observers and block arrays held during layout.

## Crash and restore

The [packaged desktop smoke suite](../../docs/development.md#desktop-smoke-tests) passed on A. It verified a dirty checkpoint through process termination, restart, simulated native approval, conflict-safe restore and opt-out deletion. The guard recorded 765 checks with no stolen focus or visible windows. For this editor suite only, turn off **Open Markdown in Reading View** in the disposable bundle. Restore the reading default before timing. The helper initially waited for the reader Home screen before restoring that preference. The first controls comparison therefore stopped at A startup after one B session. We restored the preference using the window root, restarted the comparison and excluded the interrupted run.

## Reproduce

Use the [packaged comparison procedure](README.md#packaged-mac-comparison) and current scripts. Set `SIDELIT_BASE_BINARY` to B at `d4afe0e` and `SIDELIT_TEST_BINARY` to A at `d77c23d`. Both must be dedicated background desktop-test bundles. Leave port 4445 free and run one command at a time. Save each output under the name in the comment. The [recorded JSON](results/mac-lifetime/) changes only whitespace.

```sh
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" python3 bench/engines/mac-lifetime.py recovery  # recovery
python3 bench/engines/mac-lifetime.py pair  # timeline
pnpm bench:scorro:mac  # pair
python3 bench/engines/mac-trial.py rapid  # rapid
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" python3 bench/engines/mac-footprint.py save_session  # save-before
python3 bench/engines/mac-footprint.py save_reference save_reference  # save-reference
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" python3 bench/engines/mac-footprint.py save_session  # save-after
pnpm bench:scorro:mac  # repeat
python3 bench/engines/mac-lifetime.py repeat  # switching
python3 bench/engines/mac-lifetime.py extended  # extended
python3 bench/engines/mac-lifetime.py pages  # pages
python3 bench/engines/mac-lifetime.py controls  # controls

results=bench/engines/results/mac-lifetime
python3 bench/engines/mac-wrapping.py --summary "$results/pair.json" "$results/repeat.json"
python3 bench/engines/mac-footprint.py --summary "$results"/save-*.json
for trial in pilot recovery timeline switching extended pages controls; do
  python3 bench/engines/mac-lifetime.py --summary "$results/$trial.json"
done
python3 - "$results/rapid.json" <<'PY'
from statistics import median
import json, sys
from pathlib import Path
folder = Path(sys.argv[1]).parent
runs = json.load(open(sys.argv[1]))
for build in dict.fromkeys(r['build'] for r in runs):
    group = [r for r in runs if r['build'] == build]
    for i in (4, 5):
        print(build, i + 1, median(r['visits'][i]['peakBytes'] for r in group) / 2**20)
    print(build, 'session', median(r['peakBytes'] for r in group) / 2**20)
    peaks = [max(sum(row[1:]) for row in run['memory'])
             for name in ('switching', 'pages', 'controls')
             for run in json.loads((folder / (name + '.json')).read_text()) if run['build'] == build]
    print(build, '20 visits', median(peaks) / 2**20)
PY
```

The [timeline driver](mac-lifetime.py) aligns the webview clock to the OS at the start of each visit. It takes times inside the page with `performance.now()`. Each memory row has elapsed milliseconds from Home, then physical footprint bytes for Sidelit, WebContent, GPU and Networking. Components are read sequentially. Each entry in `writes` gives elapsed milliseconds at observation and the size of the changed recovery record. Sampling can miss writes. The webview figures in the summary use the nearest reading at open, ready, native dispatch completion, verified visibility, close and Home. The driver records no document text, private paths or process IDs. The pilot predates the fixed process list. Use the recovery run to reproduce that comparison with the final sampler.
