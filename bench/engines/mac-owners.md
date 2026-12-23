# What survives Close in the Mac reader?

23 December 2026. We used public Sidelit at `5d0098b` in the [background Mac test bundle](README.md#packaged-mac-comparison) on the same 12-core M2 Pro, 16 GiB, macOS 27.2.1, 1180 × 800 at scale 2 and AC power as the [earlier lifetime study](mac-lifetime.md). All measurements are from WKWebView. The test app ran in isolation with recovery enabled. Each process opened ten distinct paths containing the public 2.75 MB report, twice each. Each visit returned to the top, scrolled for 30 frames, verified the return and closed the document. All sessions checked original file bytes, background focus and window visibility. Both search workloads checked the exact match in the viewport.

**The age of the control matters.** The previous experiment found that some detached groups were accessible after unrelated objects had disappeared. It created the unrelated objects only at the end of each visit. This time we made an additional pair before opening the report and kept them alive through the return check. In the first 120 visits, all three sampled page children still resolved for 23 closed reports. In 20 of those 23 cases, both early controls also resolved. Both late controls resolved in only two cases.

One possible explanation is that a collector treats objects that have survived earlier collections differently. The test cannot identify which collection ran, prove an owning reference or rule out a leak. A heap retaining path would answer a different question from a weak reference. No collection was requested.

## Reading, indexed Find and native Find

The [workload comparison](results/mac-owners/workloads.json) used a fresh process for each row. It ran the three workloads in both orders. Reading alone waited 220 ms after readiness and scrolled without searching. The delay approximates time spent searching. The archived reading-only `scrollGap` includes that dwell and is unsuitable for measuring scrolling. The driver now omits it for this workload. Both searches used the regular probe through the verified return, omitting the two later toolbar checks.

Each peak is the largest sampled sum of Sidelit, WebContent, GPU and Networking physical footprints. The second memory column is WebContent alone at the end. Counts are out of 20 visits per row at the last check, about 15 seconds after the last Home. “Reports” counts visits for which the first, middle and last direct children of the page all resolved. The opening blocks are direct children and the final child is a layout group. The controls are an unrelated object and a detached div created as a pair.

| Workload in run order | Peak MiB | Final WebContent MiB | Reports | Early pair | Late pair |
| --- | ---: | ---: | ---: | ---: | ---: |
| Native | 971.7 | 606.3 | 13 | 12 | 0 |
| Reading | 745.2 | 370.4 | 7 | 6 | 0 |
| Indexed | 610.8 | 180.7 | 0 | 0 | 0 |
| Indexed | 632.2 | 178.8 | 0 | 0 | 0 |
| Reading | 586.4 | 180.9 | 0 | 0 | 0 |
| Native | 637.2 | 233.6 | 3 | 2 | 2 |

Reading alone reproduced the effect. The wrapper, reader, React component, model and tree root tracked all three elements on every visit in this comparison. Every accessible page wrapper was empty. The two native sessions had the same 212.5 ms median through a visible result despite the difference in memory. Neither establishes foreground latency. Indexed Find’s earlier return can change how long objects live before Close.

## Returning on a common schedule

The [matched comparison](results/mac-owners/matched.json) ran indexed, native, native and indexed in fresh processes. It left readiness, the search call and visible result verification untouched. The diagnostic held the verified result until the first frame at least 400 ms after readiness. Only then did it start returning. This matches one interval. Open, scroll, close and Home still have variable durations. The app and the production benchmark have no such wait.

| Workload in run order | Return after readiness ms | Peak MiB | Final WebContent MiB | Reports | Early pair | Late pair |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Indexed | 400–416 | 997.2 | 663.1 | 15 | 14 | 0 |
| Native | 401–426 | 740.3 | 330.1 | 6 | 5 | 1 |
| Native | 400–428 | 739.8 | 375.2 | 9 | 7 | 0 |
| Indexed | 401–418 | 643.6 | 185.1 | 0 | 0 | 0 |

With the same deadline, the two indexed sessions produced the highest and lowest peaks. The test rules out the idea that only native Find can reproduce the large footprint. It cannot show that spending longer at a result causes it.

## Does clearing detached content help?

In the [teardown comparison](results/mac-owners/teardown.json), the diagnostic installed a one-shot mutation observer after the verified return. On Close, the app already removes the contents of the page. The observer checked that the final group had been removed and that every removed node was disconnected. Each strategy operated only on those detached nodes. All sessions used native Find. Each row is one fresh process. Times cover only the observer callback, including its checks.

| Strategy in run order | Extra work median / max ms | Peak MiB | Final WebContent MiB | Reports |
| --- | ---: | ---: | ---: | ---: |
| Observe only | 0 / 1 | 1,024.0 | 652.8 | 15 |
| Empty each group | 1 / 2 | 913.5 | 546.4 | 13 |
| Empty paragraphs then groups | 4 / 5 | 764.6 | 389.5 | 8 |
| Empty paragraphs then groups | 4 / 5 | 661.9 | 186.3 | 0 |
| Empty each group | 1 / 2 | 679.1 | 281.0 | 6 |
| Observe only | 0 / 1 | 668.1 | 217.3 | 3 |

Manual cleanup costs time on every close. Paragraph cleanup appeared promising in the first half, but in reverse order its peak was only 6.2 MiB below the control. The control itself moved by 355.9 MiB. Early controls survived alongside the sampled page children in 42 of 45 cases. Neither approach established a reliable reduction. We left production teardown unchanged. An initial observer probe referred to an undefined variable and produced no durations. The comparison was restarted from the beginning after fixing the probe. The driver now rejects missing durations.

## What the three experiments establish

Across all 320 visits, the three sampled elements still resolved at the last check in 98 cases. Both early controls survived in 88 of those 98 cases. The late pair survived in only five. Neither pair survived on the other 222 visits. These are descriptive counts for 16 processes across three experiments. Consecutive visits share the same collector and are correlated. The last check was 15 seconds after the last close, so earlier visits had more time to be collected. The largest memory sampling gap was 167 ms in the first matched session and at most 96 ms in the others. Short spikes can be missed.

The next useful test is to inspect the retaining paths for a surviving document and an early control in the same heap. That would help distinguish a reference held by a live reader or observer from objects waiting for a later collection. Weak references cannot provide that evidence.

## Reproduce

Use the [packaged Mac procedure](README.md#packaged-mac-comparison) to build `5d0098b` with the B identifier. Set `SIDELIT_TEST_BINARY` to its absolute executable path and use the current scripts. Keep port 4445 free and run serially. The test driver injects its checks via WebDriver and reads only the known test reader’s React state. If the complete model is missing it stops. It stores no document text, paths, process IDs or object references in the JSON.

```sh
python3 bench/engines/mac-owners.py           # workloads.json
python3 bench/engines/mac-owners.py teardown  # teardown.json
python3 bench/engines/mac-owners.py matched   # matched.json

# Inspect recorded runs on any platform
python3 bench/engines/mac-owners.py --summary bench/engines/results/mac-owners/*.json
python3 -m unittest discover -s scripts -p 'test_scorro_mac.py'
```

The [raw files](results/mac-owners/) preserve the outputs with whitespace changes. Each run includes the [memory rows, visit boundaries and write observations](mac-lifetime.md#reproduce). At 3 and 15 seconds after the last close, the probe checks the weak references in visit order. In each `reachable` entry the first value is elapsed milliseconds after Home at startup, including the WebDriver round trip. The second is the array of readings. The `columns` field lists their order. For the page the value is the remaining child count, or null if the reference cleared. The other values are booleans. Reading a reference keeps its target alive through that task. A false value means the JavaScript target cleared. It does not measure native allocations or guarantee that all associated memory was returned to the OS.
