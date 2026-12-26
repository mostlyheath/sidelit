# Meridian reading trial

The [shared parser comparison](shared-parser/) covers synchronous parsing, rendering an existing document, cold opens and both native Find workloads.

The [desktop typography trials](desktop-type/) compare large opens against the preceding local engine and markdown-it, including a rejected experiment that shifted search hits.

The [eager desktop comparison](eager-dom/) records DOM completion, font loading, immediate and post-scroll native Find, and block geometry.

The [worker and navigation comparison](navigation-model/) separates parsing, message delivery and drawing, with controls for repeated Markdown, first actions and immediate native Find.

The [reader lifetime comparison](reader-lifetime/) measures 200 successive opens while retaining passages, plus native and indexed Find, first prose, frame gaps and navigation.

See the [memory and native Find investigation](find-memory/) for the comparison against `84c1672`, repeated immediate searches, and separate measurements of file path and buffer transfers.

The [early navigation comparison](early-navigation/) measures time from file selection to the last passage using Find or Contents, the subsequent native search, and rapid switching during drawing.

See [native browser Find with progressive layout](native-layout/) for the comparison against `19cc8f9`, the Chromium trace summaries and the additional switching and reflow experiments.

For the [worker startup comparison](../../../docs/performance.md#worker-startup-and-first-layout), run `pnpm exec node bench/competitive/summary.mjs --startup bench/competitive/results/startup` or replace `--startup` with `--small-pair` for the loaded comparison. The [chooser](startup/chooser.jsonl) and [direct input](startup/notes.jsonl) files compare two playground builds.

For the [compact prose results](../../../docs/performance.md#compact-prose-messages), run `pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/compact`. Use `--small-pair` instead of `--pair` to summarize the [12 additional short report pairs](compact/small-pair.json). The [short files](compact/notes.jsonl) and [large report](compact/playground.jsonl) compare two versions of the Scorro playground.

For the [small-file and browser search results](../../../docs/performance.md#small-reports-and-browser-find), run `pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/idle`. The [paired notes](idle/notes.jsonl) and [five-second search trial](idle/search.jsonl) are separate playground experiments.

For the earlier [prose parser results](../../../docs/performance.md#scorro-prose-parser), run `pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/prose`.

This is the original comparison. The [follow-up](../../../docs/performance.md#scorro-and-markdown-it) measures the revised Scorro worker and drawing code against markdown-it. Run `pnpm exec node bench/competitive/summary.mjs --pair` for the follow-up medians and ranges.

Measured 19 December 2026 (US Central) on a shared AMD EPYC-Milan Linux host with eight logical CPUs. Sidelit source base [5d44082](https://github.com/mostlyheath/sidelit/commit/5d44082d4dfdb742f651dec413da6d458df43531). The [benchmark methodology](../README.md) describes the adapters and how to repeat the runs. The app and renderer experiments have different start and stop conditions. Compare like rows within a single experiment.

The small report is 171,569 bytes, medium 900,799 and large 2,747,713. All contain the same kind of repeated synthetic content. First open means a new process with the program or benchmark harness already loaded. Reopens are additional observations in those same processes. Timings are milliseconds. Cells show the median and observed range, or one observation for a single run. An em dash indicates no measurement. The sample is too small to establish statistical significance.

## What stood out

Across 102 controlled renderer opens and 90 application opens, the clearest benefit of Scorro was earlier access to prose in long documents. In the loaded playground, the first paragraph of the 2.75 MB report was visible at a median 140 ms. The full article was present at 2,868 ms. Its own Find brought the last reference into view in 38.5 ms after indexing.

In the separate renderer comparison, Scorro showed the first paragraph of that report at 167 ms. Markdown-it showed it at 1,389 ms and finished the DOM at 1,400 ms, well ahead of Scorro's 3,090 ms. On the small report markdown-it also showed the first paragraph sooner. A next experiment could test a faster parser behind the same progressive view, keeping source positions, reference resolution and equation handling under test.

One cost of deferred layout deserves further investigation. Chromium's generic search and scroll to the reference took a median 1,095 ms on the large Scorro surface. The playground's own Find follows a different path. Use the application's Find measurements when describing that control.

The real applications had different amounts of work left to do when the timer started. Scorro ran in an already loaded web playground. Obsidian opened a note in an existing vault. VS Code created a preview for a file already open in Source. MarkText opened a file into its editor. The observations illustrate those workflows and do not establish an overall fastest app.

## Reading the tables

- **First prose** can be provisional in Scorro. **Complete DOM** means the final content is present, even where layout or painting is deferred. Obsidian mounts only a portion, so there is no equivalent completion time.
- **Opening gap** and **scroll gap** are medians of the largest interval between animation callbacks per open, during opening and scripted scrolling respectively. Opening begins with the action and ends at the complete DOM observation, except in Obsidian where it ends at the first paragraph. VS Code uses separate frames for the workbench and preview so opening gaps are omitted.
- **Find** uses Chromium text search in the renderer table and each application's own control in the app table. These are distinct operations. An expensive browser text search can force offscreen layout that the built-in Scorro search avoids.
- **Peak MiB** covers the highest single renderer's lifetime high-water mark, sampled at different stages in different applications. This is a process-level observation, not total memory or per-open allocation. The other columns are in milliseconds.
- **Crepe** in Sidelit keeps the two larger inputs in Source, so neither has a Read result. **MarkText** opens the editable document and has one fresh observation per size. Its scroll test covered 24 steps of 240 pixels, compared with 48 steps of 180 in the other tests. The keyboard shortcut for Find did not work in its headless session.
- **Obsidian** showed the final passage on all nine small-file searches. We did not observe it in the viewport on the 18 larger searches before the deadline. The search control showed zero results on diagnostic retries even with the full query and Enter. A separate scroll to the end confirmed that the medium document contained the target. We did not establish why search missed it. See [details and deadlines](../obsidian.md). The generated excerpt in the diagnostic array is omitted from the data.
- **Typora** was unavailable. No trial was started. A native macOS comparison remains open.

## Samples

[Renderer observations and input hashes](results.json) · [Scorro playground](playground.jsonl) · [Obsidian](obsidian.jsonl) · [VS Code](vscode.jsonl) · [MarkText](marktext.jsonl)

### Renderer harness on first open

| Report | Reader | Opens | First prose | Complete DOM | Opening gap | Scroll gap | Find | Peak MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| small | scorro | 4 | 172 (143–224) | 399 (351–475) | 85 (63–111) | 21 (18–26) | 67 (67–83) | 175 (173–176) |
| small | markdown-it | 4 | 135 (116–182) | 139 (135–185) | 135 (115–181) | 27 (17–32) | 33 (33–34) | 169 (166–173) |
| small | remark | 4 | 350 (283–377) | 360 (284–384) | 350 (283–377) | 24 (21–24) | 33 (33–34) | 186 (183–188) |
| small | crepe | 4 | 821 (684–876) | 1154 (986–1235) | 564 (459–596) | 27 (26–35) | 46 (44–61) | 272 (272–280) |
| medium | scorro | 3 | 157 (125–217) | 1083 (1076–1200) | 90 (59–99) | 23 (20–27) | 400 (368–400) | 279 (279–281) |
| medium | markdown-it | 3 | 451 (406–489) | 455 (425–489) | 451 (406–488) | 22 (22–28) | 83 (67–84) | 272 (269–272) |
| medium | remark | 3 | 1429 (1372–1471) | 1487 (1436–1598) | 1429 (1372–1471) | 24 (23–26) | 83 (67–114) | 358 (355–359) |
| large | scorro | 3 | 167 (128–186) | 3090 (2951–3185) | 82 (72–102) | 25 (25–36) | 1095 (1030–1293) | 492 (489–494) |
| large | markdown-it | 3 | 1389 (1155–1456) | 1400 (1165–1468) | 1389 (1155–1456) | 26 (24–32) | 185 (185–236) | 527 (526–542) |
| large | remark | 3 | 3806 (3407–4040) | 3816 (3422–4053) | 3806 (3407–4039) | 25 (22–28) | 183 (183–184) | 713 (711–714) |

### Renderer harness on reopen

| Report | Reader | Opens | First prose | Complete DOM | Opening gap | Scroll gap | Find | Peak MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| small | scorro | 8 | 76 (60–92) | 308 (266–375) | 27 (18–40) | 25 (20–46) | 77 (66–104) | 212 (198–227) |
| small | markdown-it | 8 | 90 (76–105) | 98 (83–111) | 90 (76–105) | 25 (21–28) | 34 (33–50) | 195 (183–208) |
| small | remark | 8 | 269 (214–371) | 281 (215–383) | 269 (214–371) | 23 (19–28) | 33 (33–33) | 225 (223–227) |
| small | crepe | 8 | 920 (690–1153) | 990 (694–1306) | 919 (690–1151) | 25 (21–36) | 40 (33–64) | 312 (303–319) |
| medium | scorro | 6 | 90 (69–106) | 1029 (969–1070) | 32 (25–41) | 23 (20–40) | 345 (333–419) | 400 (351–447) |
| medium | markdown-it | 6 | 419 (364–490) | 429 (368–495) | 419 (364–490) | 23 (21–25) | 74 (67–104) | 365 (323–407) |
| medium | remark | 6 | 1154 (981–1205) | 1171 (990–1224) | 1154 (981–1205) | 23 (19–25) | 89 (64–100) | 434 (430–436) |
| large | scorro | 6 | 107 (79–117) | 2863 (2699–3424) | 46 (40–83) | 23 (19–33) | 1023 (885–1055) | 737 (712–761) |
| large | markdown-it | 6 | 1185 (964–1343) | 1189 (964–1348) | 1185 (964–1343) | 29 (23–48) | 208 (183–249) | 770 (765–786) |
| large | remark | 6 | 3379 (3132–3617) | 3384 (3132–3619) | 3379 (3131–3617) | 28 (21–32) | 205 (167–219) | 714 (713–716) |

### Applications on first open

| Report | Reader | Opens | First prose | Complete DOM | Opening gap | Scroll gap | Find | Peak MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| small | Scorro playground | 3 | 108 (95–120) | 299 (292–322) | 24 (21–32) | 17 (17–17) | 10 (8–11) | 172 (172–173) |
| small | Obsidian | 3 | 334 (332–344) | — | 61 (47–72) | 50 (39–83) | 166 (161–167) | 363 (354–372) |
| small | VS Code | 3 | 679 (551–944) | 679 (551–944) | — | 33 (17–100) | 233 (227–245) | 506 (505–531) |
| small | MarkText | 1 | 1955 | 1955 | 1839 | 20 | — | 320 |
| medium | Scorro playground | 3 | 117 (96–176) | 1153 (1093–1222) | 34 (31–37) | 17 (17–17) | 17 (14–22) | 241 (240–242) |
| medium | Obsidian | 3 | 501 (383–557) | — | 66 (62–90) | 32 (31–41) | No match observed | 414 (401–418) |
| medium | VS Code | 3 | 1097 (1071–1175) | 1098 (1073–1176) | — | 217 (183–317) | 326 (301–363) | 558 (552–568) |
| medium | MarkText | 1 | 8769 | 8769 | 8697 | 108 | — | 677 |
| large | Scorro playground | 3 | 140 (126–167) | 2868 (2712–3108) | 47 (44–55) | 17 (17–33) | 39 (33–44) | 361 (361–361) |
| large | Obsidian | 3 | 748 (694–823) | — | 91 (86–97) | 44 (41–50) | No match observed | 529 (522–532) |
| large | VS Code | 3 | 2726 (2590–3587) | 2728 (2593–3589) | — | 533 (67–683) | 607 (599–652) | 611 (610–615) |
| large | MarkText | 1 | 27352 | 27352 | 27204 | 192 | — | 1570 |

### Applications on reopen

| Report | Reader | Opens | First prose | Complete DOM | Opening gap | Scroll gap | Find | Peak MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| small | Scorro playground | 6 | 112 (69–156) | 313 (275–388) | 33 (28–49) | 17 (17–67) | 9 (6–13) | 205 (194–215) |
| small | Obsidian | 6 | 78 (57–107) | — | 34 (25–47) | 34 (23–38) | 159 (158–170) | 432 (403–464) |
| small | VS Code | 6 | 270 (214–324) | 270 (214–324) | — | 42 (33–67) | 239 (223–267) | 610 (599–618) |
| small | MarkText | 2 | 1293 (1151–1435) | 1293 (1151–1435) | 1207 (1104–1310) | 29 (29–30) | — | 401 (387–415) |
| medium | Scorro playground | 6 | 122 (93–157) | 1051 (1001–1193) | 36 (30–42) | 17 (17–17) | 21 (15–29) | 295 (281–317) |
| medium | Obsidian | 6 | 193 (136–227) | — | 46 (25–58) | 35 (30–46) | No match observed | 575 (551–602) |
| medium | VS Code | 6 | 575 (421–813) | 576 (422–814) | — | 158 (33–217) | 321 (296–350) | 684 (640–703) |
| medium | MarkText | 2 | 7108 (6498–7718) | 7108 (6498–7718) | 7033 (6430–7636) | 65 (64–66) | — | 1193 (1141–1245) |
| large | Scorro playground | 6 | 139 (94–182) | 2795 (2638–2923) | 39 (31–46) | 25 (17–33) | 24 (20–32) | 482 (459–553) |
| large | Obsidian | 6 | 348 (267–446) | — | 66 (52–145) | 35 (28–50) | No match observed | 745 (719–802) |
| large | VS Code | 6 | 1520 (1472–2081) | 1522 (1473–2084) | — | 508 (67–600) | 539 (493–638) | 815 (751–885) |
| large | MarkText | 2 | 23851 (23791–23912) | 23851 (23791–23912) | 23771 (23726–23816) | 273 (244–301) | — | 2714 (2530–2898) |
