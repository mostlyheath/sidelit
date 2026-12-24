# Can the whole report stay selectable?

24 December 2026 · [SID-153](https://linear.app/steppe-ai/issue/SID-153)

**Yes, in a standalone Mac text view.** The [earlier experiment](mac-surface.md) drew only two passages and left selection to a future implementation. Here AppKit holds the entire projected text. The view can select from the first heading to the last reference, verify that selection through the accessibility API and return to the exact opening pixels. The production desktop app still uses WKWebView.

## Setup

The [driver](mac-text-view.py) uses the [Scorro bridge](core-text-reader.mjs) and a [read-only AppKit host](text-view.swift) on a 16 GiB M2 Pro running macOS 27.2.1 on AC power. A warm JavaScriptCore VM parses on a serial queue. Scorro walks compact paragraph spans without expanding their inline trees. A UTF-16 directory relates block starts to the backing string. The [bridge check](core-text-check.mjs) compares the string, all block boundaries, styles and match coordinates with the public parser and tests interrupted parsing and a supplementary character before a combining sequence.

The 700 × 800 point scroll view contains a 660 point column of IBM Plex Serif with bold spans and underlined references. The hidden window never orders itself forward in benchmark modes. The host draws the actual scroll view into a reusable 2× bitmap. The runnable demo is a separate, explicit foreground mode. The recorded runs exercised the background modes only.

The bridge and generated files were staged separately for the recorded runs. Each visit reads a 2,747,713-byte generated [report](../scorro-report.ts). Ten paths for 20 visits, 50 paths for 100 visits, each opened twice consecutively. One middle heading differs across paths. The view holds all 11,691 blocks in 2,601,322 UTF-16 units, including newline separators. No precomputed layout or search result, forced collection or pause between visits.

1. Time from the request through file read, a bounded opening parse, native text installation and the first bitmap draw. The provisional title and paragraph can contain unresolved references. Full readiness includes parsing, projecting, styling, installing and drawing from the verified model.
2. After readiness and an opening pixel hash, use Foundation's case-insensitive string search on the view's actual backing text. Select the last reference, scroll, draw, and check that its rectangle is inside the viewport. The clock includes that verification. AppKit scrolls into view without requiring the centered result used in the WKWebView test. It excludes the Find bar and typing. This is neither WebKit's `window.find` nor Scorro's indexed timing.
3. Return and require an identical opening image. Independently check the unique heading and exact result against Scorro. Select the result again and check the selected range and text through AppKit accessibility.
4. Scroll 30 steps of 96 points and draw each. Verify movement and the final bitmap. Select 2,601,252 UTF-16 units through the reference, check the entire range through accessibility, then rebuild the 38-unit match using keyboard selection actions. Clear the text and drop the model.

The sample records active physical footprint with the document still open and process lifetime peak, including a final peak after closing. The measurements cover one native process. They exclude the Sidelit shell, recovery, editor, foreground presentation, WindowServer and separate GPU accounting. A scroll step is synchronous draw time, not a frame interval. Selection actions exercise the responder methods. There was no physical typing or VoiceOver session. Links are styled, and code, tables and equations are text projections. This is a feasibility test on similar reports, not a fidelity or iOS qualification.

## Layout and switching

[TextKit 1 runs](results/text-view/switching.json) used the same attributed text with background layout disabled. Only `allowsNonContiguousLayout` varied. The four short processes ran sequential, noncontiguous, noncontiguous, sequential. The [TextKit 2 runs](results/text-view/modern.json) followed the position study. The long sessions used separate processes at different loads. Only the short within-study comparisons were counterbalanced.

Times are median / worst milliseconds. Peak and last active are MiB. Search starts at full readiness after hashing. Scroll reports the slowest step per visit.

| Layout | Visits | Peak | Last active | Provisional | Ready | Search | Scroll |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Sequential | 20 | 195.8 | 142.5 | 7.0 / 28.8 | 390 / 424 | 881 / 893 | 1.0 / 1.1 |
| Noncontiguous | 20 | 149.3 | 114.4 | 7.1 / 29.9 | 389 / 425 | 21.1 / 26.1 | 1.4 / 1.4 |
| Noncontiguous | 20 | 159.5 | 114.3 | 7.2 / 29.8 | 389 / 425 | 21.1 / 26.1 | 1.4 / 1.6 |
| Sequential | 20 | 193.9 | 144.5 | 7.1 / 29.1 | 391 / 422 | 882 / 890 | 1.0 / 1.1 |
| Noncontiguous | 100 | 150.5 | 99.7 | 7.2 / 30.4 | 390 / 436 | 21.1 / 26.1 | 1.4 / 2.2 |
| Noncontiguous | 100 | 150.4 | 108.3 | 7.9 / 97.7 | 412 / 2,253 | 22.7 / 92.2 | 1.5 / 39.7 |
| TextKit 2 | 100 | 110.5 | 78.6 | 7.5 / 30.0 | 388 / 419 | 17.9 / 23.3 | 2.0 / 2.2 |
| TextKit 2 | 100 | 110.0 | 78.3 | 7.5 / 31.0 | 388 / 422 | 17.9 / 23.4 | 2.0 / 2.3 |

Both TextKit 2 sessions stayed within the three numerical thresholds on this workload. Across 200 visits the median provisional drawing took 7.48 ms, complete document preparation 387.90 ms and search through drawing 17.92 ms. The 300.45 ms median parser stage dominates preparation. Search and authoritative selection need the complete model. The second clock matters if the reader wants to search immediately after opening.

The second noncontiguous long process overlapped higher system load. Visit 54 took 97.66 ms to preview and 2,252.66 ms to finish. All 240 noncontiguous searches passed 200 ms, and 239 previews passed 50 ms. All 40 sequential searches missed 200 ms even though median string lookup took about 14 ms in both strategies. The result includes the slow session.

Opening and scrolled hashes agreed across the two TextKit 1 strategies. Their destination hashes differed. In a diagnostic capture 30,842 of 2,240,000 pixels differed above the selected reference. The bottom region including the match was identical. TextKit 2 initially failed the return check because the clip view retained a fractional origin. Setting its bounds origin to zero on install and return restored exact opening pixels. The validator compares viewport hashes within each implementation, with no claim of identical typography across TextKit versions or WebKit.

## Position matters

The [position probe](results/text-view/positions.json) used fresh report loads and exact Foundation searches for seven headings including their newline. Each row is one process. Times include selection, drawing, geometry and accessibility verification.

| Layout | First | 10% | 25% | Middle | 75% | 90% | Last |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Noncontiguous | 5.9 | 23.4 | 46.5 | 81.9 | 35.3 | 24.5 | 18.5 |
| TextKit 2 | 6.8 | 8.8 | 14.2 | 22.7 | 15.3 | 15.2 | 15.1 |
| TextKit 2 | 6.6 | 8.7 | 14.3 | 22.8 | 15.3 | 15.3 | 15.0 |
| Noncontiguous | 6.2 | 23.5 | 46.6 | 81.2 | 35.3 | 24.5 | 18.5 |

Explicit TextKit 1 glyph preparation accounted for 69.7 and 69.4 ms at the middle. Lookup took 5.7 ms. The TextKit 2 clock leaves glyph work inside reveal since requesting the legacy layout manager would change the implementation. The separate glyph interval there measures only a branch. No engine won at every position.

## Replacing an unfinished report

The race test and manual demo share the same serial parser and revision checks. Each group of three opens cancels one parse after its first section and supersedes one complete projection at delivery. Only the third may install its complete text. The host selects the unique middle heading and verifies its exact range and content. This tests interruption at known boundaries. It does not establish a bound on cancellation latency inside one parser call.

The [noncontiguous race test](results/text-view/replace.json) reached 129.2 MiB. Middle lookup through accessibility verification took 84.47 ms median and 1,141.10 ms worst. Eight of 50 exceeded 200 ms during higher load. The [TextKit 2 race test](results/text-view/replace-modern.json) reached 97.3 MiB. All 50 middle checks passed 200 ms at 22.72 ms median and 28.22 ms worst. Both processes completed 150 requests with exactly 50 complete installations. These runs were at different loads. Use the interleaved position test to compare the layout paths.

## Decision

Keep the TextKit 2 demo as a separate Mac benchmark. Its two 100-visit runs reached their lifetime peak on visit two and stayed within all three numerical thresholds. The first complete document still takes about 400 ms. Both runs used the same report family. Neither establishes a universal memory bound.

Keep desktop WKWebView unchanged. For an Apple reader the next decision depends on a foreground test with the actual host, recovery, full document fidelity, accessibility and device graphics costs. A native phone test needs a separate UIKit view and a physical device. The Mac benchmark does not run the iOS application.

## Reproduction

On a Mac with a 2× display and installed workspace dependencies, run serially. Only the optional demo opens a visible window. It accepts generated reports only. Use the Report menu for navigation, Find and selection.

```sh
pnpm --filter @sidelit/scorro build
pnpm exec node bench/engines/core-text-check.mjs
for mode in switching replace positions modern replace-modern; do
  python3 bench/engines/mac-text-view.py "$mode"
done

# Optional manual reader
python3 bench/engines/mac-text-view.py demo
```

To check the retained data on any platform, run the following.

```sh
for mode in switching replace positions modern replace-modern; do
  python3 bench/engines/mac-text-view.py "$mode" --summary "bench/engines/results/text-view/$mode.json"
done
python3 -m unittest discover -s scripts -p 'test_*.py'
```
