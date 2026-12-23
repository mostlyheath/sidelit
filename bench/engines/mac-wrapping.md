# Paragraph wrapping and Find in WKWebView

22 December 2026, [physical M2 Pro](README.md#physical-mac-on-22-december-2026), 16 GiB, macOS 27.2.1, 1180 × 800 at scale 2. All runs used background desktop-test bundles on AC power, with new profiles and generated reports. The Mac deferred layout on all three sizes. It has scroll anchoring and no idle callbacks. These timings include Sidelit's real open path. They cannot predict foreground paint, Chromium performance or other Macs.

## What forced the work

In a [CSS experiment](results/mac-wrapping/css.json) the control opened only the large report twice per process. Each row gives both observations in milliseconds from native Find through centering and two frames, with an exact visible match required. Each row changes one setting unless specified.

| Change | First | Reopen |
| --- | ---: | ---: |
| None, final reference | 618 | 618 |
| Search for the opening sentence | 575 | 577 |
| Ordinary paragraph wrapping | 252 | 232 |
| Automatic kerning | 615 | 629 |
| Ordinary wrapping and automatic kerning | 233 | 225 |
| Remove heading balance | 629 | 626 |
| Normal overflow wrapping | 634 | 630 |
| Layout containment on paragraphs | 631 | 628 |
| Break-word overflow wrapping | 615 | 629 |
| No wrapping | 207 | 201 |
| Repeat control | 634 | 617 |

Even the first sentence incurred most of the cost. The largest saving came from removing pretty line breaking. That changed the measured text fragments of a formatted paragraph despite identical paragraph height. Removing it throughout the document or disabling wrapping would change reading quality.

The alternative keeps the first blocks fully typeset. Only untouched, distant groups use ordinary wrapping on screen. Approaching a group restores pretty wrapping permanently for this render. A jump prepares its destination synchronously. Distant paragraph geometry is provisional and can change as the reader approaches. The DOM, selection and search path stay intact. The print stylesheet never opts out of pretty wrapping.

The [visibility event](results/mac-wrapping/events.json) and [resize observer](results/mac-wrapping/jumps.json) prototypes still had ordinary wrapping in the first animation callback after abrupt jumps. Intersection observation and a passive scroll handler both passed these probes. A [different prototype](results/mac-wrapping/resize.json) combined resize observation and a focus-dependent ancestor selector. The first large toolbar frame rose from about 6 to 40 ms. We discarded that combination. Focus now promotes only the group containing the focused node.

## Wrapping alone

The [paired comparison](results/mac-wrapping/pair.json) ran the packaged driver unchanged. Each workload used four app launches in control, candidate, candidate, control order. Each launch opened and reopened each size in ascending order. First prose, ready and frame gaps combine both workloads. Search columns have only two observations per cell. Indexed includes opening the toolbar. Native starts immediately at readiness. Values are median milliseconds before / after, with maxima for gaps.

| Size | Visit | First prose | Ready | Indexed | Native | Worst opening gap | Worst scroll gap |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | First | 363 / 361.5 | 419 / 418 | 44 / 43 | 60 / 36.5 | 44 / 47 | 21 / 20 |
| 172 KB | Reopen | 93.5 / 100 | 127 / 134 | 50 / 49 | 50 / 33.5 | 22 / 21 | 19 / 19 |
| 901 KB | First | 100 / 97.5 | 176.5 / 179.5 | 15 / 23.5 | 209 / 84 | 42 / 40 | 28 / 28 |
| 901 KB | Reopen | 93.5 / 98 | 176 / 175.5 | 33.5 / 23 | 201 / 85 | 34 / 42 | 31 / 27 |
| 2.75 MB | First | 119 / 123.5 | 336.5 / 342.5 | 26 / 33 | 618 / 218.5 | 66 / 67 | 45 / 35 |
| 2.75 MB | Reopen | 114.5 / 125.5 | 333 / 340.5 | 27.5 / 37 | 606 / 215 | 66 / 67 | 39 / 39 |

Large indexed total got slower in this pair even with a 5–6 ms toolbar frame. The [geometry run](results/mac-wrapping/geometry.json) used a middle match, then jumped into each of 521 groups in even then odd order. The first animation callback checked visible paragraphs in the target group and up to two neighboring groups on each side. No misses, wrong styles or error events were observed. After all jumps, the hash of every fragment width rounded to 1/64 CSS pixel across 8,966 paragraphs matched the control on both visits. This tests one font configuration and report.

## Memory and settled searches

The [control](results/mac-wrapping/before1.json), [candidate](results/mac-wrapping/phases.json) and [control repeat](results/mac-wrapping/before2.json) used the [phase sampler](mac-footprint.md#the-cost-of-preparing-native-find). With no preparation the two pre-search totals averaged 287.3 / 286.9 MiB. Preparing 20% of groups took 232–234 ms and gave 202–203 ms settled native Find. At 30% it took 334–335 ms and gave 187–189 ms Find at 299.5–304.1 MiB, up from 285.5–288.2 MiB without preparation. The latter searches took 233–235 ms. Neither budget ships. Both spend memory and time before the reader asks to search.

In five spaced visits with no preparation, [control](results/mac-wrapping/read-b.json) took 598–616 ms and [candidate](results/mac-wrapping/read-a.json) took 219–234 ms. The highest sampled totals after close were 387 / 358 MiB. A single session per build cannot establish retention behavior.

Rapid searches exposed a cost that the spaced visits missed. In [one pass](results/mac-wrapping/pair-memory.json) and [reverse order](results/mac-wrapping/reverse.json), indexed peaks changed by +18 and −13 MiB and native peaks by +59 and +44 MiB. Sampling gaps reached 290 ms. The [faster sampler](results/mac-wrapping/rapid.json) refreshed process lists separately and checked ownership on each read. Each visit starts just before dispatching the file and ends at the next dispatch or session end. The peak includes switching and Close. Across four launches per build, median peaks for the first large report rose from 639.1 to 694.1 MiB and the large reopen from 541.7 to 589.8 MiB. The increase was concentrated in WebContent. All eight sessions peaked on the first large visit after four smaller ones. A shorter time between opens can also change when WebKit reclaims memory. These readings cannot distinguish live allocations from caches.

## Adding the short preview

The [first comparison with preview](results/mac-wrapping/preview.json) and [repeat](results/mac-wrapping/repeat.json) also let a visible desktop pane without idle callbacks display the same bounded 1,024-unit prose preview as other desktops. Only the preview gate changed between candidates. The worker still parses the complete document. The table pools 96 visits, with four observations per search cell and eight for opening and gaps. Each comparison included a fresh paired control.

| Size | Visit | First prose | Ready | Indexed | Native | Worst opening gap | Worst scroll gap |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | First | 362 / 349.5 | 417.5 / 415.5 | 44.5 / 43.5 | 56.5 / 32 | 52 / 45 | 20 / 21 |
| 172 KB | Reopen | 95 / 80.5 | 123 / 115.5 | 49.5 / 47 | 50 / 33 | 24 / 21 | 21 / 21 |
| 901 KB | First | 103.5 / 85.5 | 181 / 177 | 29 / 15.5 | 200 / 79.5 | 38 / 40 | 23 / 28 |
| 901 KB | Reopen | 108 / 90 | 178.5 / 179.5 | 29.5 / 22 | 198.5 / 79 | 38 / 40 | 25 / 30 |
| 2.75 MB | First | 119 / 96.5 | 338.5 / 339 | 28 / 34.5 | 616 / 219 | 66 / 67 | 47 / 49 |
| 2.75 MB | Reopen | 111.5 / 101 | 328.5 / 336.5 | 18 / 27 | 605.5 / 217 | 64 / 65 | 47 / 48 |

The smallest report was the first file in every launch. First prose improved across sizes. The eight large native observations ranged from 212 to 224 ms. Large indexed total and maximum scroll gaps still deserve work. Neither comparison establishes a tail percentile.

The [second geometry check](results/mac-wrapping/preview-geometry.json) again matched all 8,966 paragraphs. Across 13,203 and 13,027 checks including repeats, the candidate recorded zero wrong styles, missed jumps or error events.

The [rapid sampler](results/mac-wrapping/preview-rapid.json) repeated the peak increase. To test the effect of switching cadence, a [separate diagnostic](results/mac-wrapping/paced.json) waited 450 ms after readiness before each native query on both builds. The waiting interval exists only in this memory diagnostic. Each value is the median of four visit peaks, in MiB. Maximum within-visit sample gaps were 94 and 93 ms respectively.

| Sequence | First large visit B / A | Large reopen B / A |
| --- | ---: | ---: |
| Immediate | 666.5 / 700.8 | 564.3 / 624.6 |
| Wait 450 ms | 561.3 / 603.2 | 526.3 / 517.4 |

The wait reduced absolute peaks in both builds and eliminated the excess on reopen in this sample. The first large visit still cost about 42 MiB more. A lower steady footprint before Find does not guarantee lower peak usage. Investigate WebContent layout allocations and reclamation before widening this policy.

## Reproduce

Follow the [packaged Mac procedure](README.md#packaged-mac-comparison). Build B at `bdb4387` and A at `b9d9d34`. To reproduce wrapping alone, keep the original `desktopLayout(view)` check at the `prosePreview` call. Use the current measurement scripts for both builds. The disposable B build ID ends in 8663. The A rebuilds have the same 8956 suffix because only the frontend assets changed. The filenames distinguish the prototypes. All [samples](results/mac-wrapping/) use compact JSON. Run each command separately with the previous process stopped.

```sh
pnpm bench:scorro:mac
python3 bench/engines/mac-wrapping.py geometry
python3 bench/engines/mac-trial.py rapid
python3 bench/engines/mac-trial.py paced
pnpm bench:scorro:mac
python3 bench/engines/mac-wrapping.py --summary bench/engines/results/mac-wrapping/preview.json bench/engines/results/mac-wrapping/repeat.json

# Control-only CSS diagnostics and extra passes for wrapping alone
python3 bench/engines/mac-wrapping.py css
python3 bench/engines/mac-trial.py memory
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" SIDELIT_BASE_BINARY="$SIDELIT_TEST_BINARY" python3 bench/engines/mac-trial.py memory
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" python3 bench/engines/mac-footprint.py read0
python3 bench/engines/mac-footprint.py read0 read20 read30 read30 read20 read0
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" python3 bench/engines/mac-footprint.py read0
for app in "$SIDELIT_TEST_BINARY" "$SIDELIT_BASE_BINARY"; do
  SIDELIT_TEST_BINARY="$app" SCORRO_VISITS=5 python3 bench/engines/mac-footprint.py read0
done
```

The rapid sampler runs eight isolated native sessions in B A A B A B B A order. Use its results for memory only. Process discovery and sampling can perturb time. The paired benchmark and the competitive renderer comparison run without these probes.
