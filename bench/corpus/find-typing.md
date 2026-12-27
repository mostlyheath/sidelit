# Editing a Find query

[The benchmark](find-typing.mjs) times synchronous calls to `findMatches` on a warm, immutable document. These are core API measurements. They exclude parsing, DOM work, scrolling, native browser Find and any delay between keystrokes. See the [bb benchmark](../wasm-parser/README.md) for the reader.

The index keeps the last complete search. On a literal extension it rescans each matching block and any pending edits. Searching the whole block matters. In `aaab`, the first `aa` starts at zero but `aab` starts at one. A prefix ending in a high surrogate cannot safely filter an extension that completes a pair. The first prefix with at most 128 entries can also supply block numbers for backspacing or correcting the suffix. An edit drops this extra list. [Tests](../../tests/scorro-search-typing.test.ts) compare every result with a fresh snapshot.

## Reproduction

Run from the repository root with Node 26, pnpm and the baseline commit available locally. Omit `taskset -c 6` on machines without that CPU.

```sh
taskset -c 6 pnpm exec node bench/corpus/find-typing.mjs 60 ad7c76c
taskset -c 6 pnpm exec node bench/corpus/find-typing.mjs 60 ad7c76c --reverse
taskset -c 6 pnpm exec node bench/corpus/find-typing.mjs 60 ad7c76c --control
taskset -c 6 pnpm exec node bench/corpus/find-typing.mjs 60 ad7c76c --control --reverse
```

Vite builds the core twice, substituting only the baseline search index and `findMatches` for the control build. Both parse the same [1,280-section inputs](../scorro-report.ts). Each pair alternates which build goes first. The second invocation reverses build, parse and starting order in a new process. The runner checks every hit and truncation flag across builds, discards four warmup pairs and reports elapsed milliseconds per sequence. Fields ending in `Cpu` measure the calling thread in milliseconds, with coarse resolution on this host. Short operations can register zero CPU time.

## Results

[First run](find-typing.jsonl) and [confirmation](find-typing-check.jsonl), shared Linux host, Node 26.13.0. Each cell shows baseline → candidate milliseconds over 60 pairs. The p95 uses nearest rank. In each round the runner types **Hawthorn** one character at a time, introduces a typo and corrects it over seven queries, tries six unrelated terms including Unicode, repeats the last query 64 times, then narrows and revises a numbered heading over six queries.

| Input | Sequence | Median | p95 | Confirmation median | Confirmation p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| Manual | typing | 6.60 → 2.09 | 16.65 → 4.75 | 6.49 → 2.60 | 14.88 → 3.90 |
| Manual | correction | 5.815 → 0.029 | 12.828 → 0.044 | 5.368 → 0.034 | 10.998 → 0.053 |
| Manual | distinct | 5.48 → 5.75 | 12.68 → 14.81 | 5.69 → 7.38 | 12.06 → 15.43 |
| Manual | repeat | 0.047 → 0.048 | 0.094 → 0.131 | 0.050 → 0.051 | 0.085 → 0.066 |
| Manual | heading | 5.09 → 2.05 | 12.27 → 5.54 | 5.67 → 2.39 | 9.82 → 5.09 |
| Meridian | typing | 9.92 → 2.56 | 26.77 → 8.00 | 8.20 → 2.32 | 12.51 → 4.10 |
| Meridian | correction | 6.611 → 0.040 | 29.515 → 0.062 | 5.746 → 0.033 | 11.636 → 0.049 |
| Meridian | distinct | 12.51 → 13.00 | 31.20 → 36.31 | 11.20 → 10.97 | 20.00 → 15.37 |
| Meridian | repeat | 0.054 → 0.053 | 0.127 → 0.073 | 0.053 → 0.051 | 0.138 → 0.070 |
| Meridian | heading | 42.82 → 13.10 | 109.32 → 42.19 | 38.86 → 11.78 | 51.20 → 17.03 |

Typing finished sooner in 119/120 manual pairs and 117/120 Meridian pairs. Exact repeats changed little. On the manual, the six unrelated queries immediately following the correction got slower in both runs. To check that effect separately, [the isolated control](find-typing-control.jsonl) and [its confirmation](find-typing-control-check.jsonl) repeat just those six unrelated queries in fresh processes.

| Input | Sequence | Median | p95 | Confirmation median | Confirmation p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| Manual | distinct | 5.52 → 4.63 | 12.14 → 8.12 | 4.81 → 4.10 | 8.24 → 6.51 |
| Meridian | distinct | 11.07 → 10.27 | 23.10 → 15.05 | 11.17 → 10.20 | 19.53 → 17.58 |

The isolated control improved on both inputs. That leaves a regression specific to the mixed sequence on the manual. Its cause remains open. Retest with real input intervals and browser scheduling before extrapolating to interactive Find latency.
