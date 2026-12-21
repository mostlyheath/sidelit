# Scorro

**Experimental API · [Scorro 0.1.0](https://mostlyheath.github.io/sidelit/scorro/)**

[Product](../PRODUCT.md) · [Reader design](../DESIGN.md) · [Roadmap](../ROADMAP.md) · [Existing architecture](architecture.md)

**Scorro is an open-source document engine for reading and annotating Markdown.** The Sidelit reader and a standalone browser playground use it. [Scorro PDF](../packages/pdf) provides PDF.js worker preparation, bounded page rendering, text layers and a frame cache. The application owns the surrounding controls and document access.

An application supplies Markdown and a revision identity. A person reads, selects a sentence and can find it again in a later revision. Scorro maps what the reader saw back to what the author wrote. The application decides whether to save that selection as a question, send it somewhere or do nothing.

## What runs today

The [package guide](../packages/engine/README.md) opens a document in a plain browser element with `createReader`. The [archive check](scorro-distribution.md) installs compiled ESM, declarations, styles and a parser worker in an isolated project. The root entry point works without a DOM. The browser entry point owns loading, selection, appearance, search and navigation within the host. The same layout code drives the [React reader](../src/scorro/Reader.tsx) in Sidelit and the playground.

The [reading corpus](scorro-corpus.md) tests fidelity and responsiveness. [Passage anchors](scorro-anchors.md) support validation, inspection and batch resolution. The desktop trial and playground share [highlights, thoughts and questions](../src/scorro/Questions.tsx). Sidelit owns [private desktop storage](architecture.md#private-reading-annotations). The playground keeps marks in memory. Both consumers support inspecting and explicitly reattaching an uncertain note or highlight. Desktop bookmarks use verified anchors. Scorro in Sidelit also supports [private position recall](architecture.md#resuming-in-scorro). The engine exposes verified image references without loading assets. Sidelit offers [local figures, expanded tables and citation previews](architecture.md#technical-reading). Cross-device continuation remains open. See the [reading trial](reading-trial.md) for device checks.

## Package boundaries

| Boundary | Responsibility | Evidence that it works |
| --- | --- | --- |
| Document core | Immutable revision, parsed blocks, original source ranges, definitions, outline, cross-references and find | Tests can parse and locate a passage without a DOM, React or filesystem |
| Browser renderer | Semantic DOM, scoped typography, progressive layout, selection, visibility and navigation | Two readers with different themes coexist without leaking styles or events |
| Annotations | Portable anchors, typed relationships and revision matching | An independent consumer can resolve both ends of an answer and explain uncertainty |
| React adapter | Mount, update, listen and dispose | No remount on appearance changes, no late event after a document change |
| Sidelit | File identity, grants, drafts, conflicts, durable storage, reading history, controls, workflows and agents | The app can switch back to the existing Read or Source path with no document mutation |

These are boundaries in the code. Split packages only when there is an independent use for them. Ship useful reading defaults and allow an embedding application to supply fonts, styles, actions and navigation. Keep the core free of process globals, network access and host commands.

### First consumer contract

1. **Open.** The host supplies an opaque document ID, a revision ID and the exact text in the current buffer. Distinguish an unsaved revision from its disk baseline. A path alone cannot identify a revision. Return readiness, progress, diagnostics and cancellation. Tag every asynchronous result with its input identity.
2. **Display.** The renderer receives a container, a document and reading preferences. It asks the host to resolve an asset or follow a link. Denied or missing capabilities leave legible text. Return an explicit fallback for unsupported content.
3. **Locate.** Expose the outline, matches, selection and viewport position in document coordinates. A host can reveal a passage or restore a position without querying CSS classes. An annotation and a scroll position have different precision requirements.
4. **Dispose.** Cancel outstanding work, release retained content and ignore stale completions. Closing a private or clipboard document must not leave its text in a shared cache.

Scorro is the engine name. The workspace name is `@sidelit/scorro`. Entry points and signatures remain experimental. A local package archive, consumed from outside the workspace, must include types, scoped styles and notices, and resolve fonts locally through declared dependencies. Check a clean install, build, offline load and teardown before proposing a registry release. The engine follows the repository's [MIT license](../LICENSE). Track third-party licenses separately. Version serialized data independently of package versions.

## Reading large files

The current [fidelity checks](../src/fidelity.ts) compare JavaScript string length with 256 × 1024 for Edit and 512 × 1024 for Read. The file service has a separate byte limit. Keep these protections on the existing paths. Simply raising the limits would put a long parse and a large editor mount on the reading path.

Use the [reading trial](reading-trial.md) to compare time to first readable text, full indexing and interaction latency. Start with the existing remark/GFM semantics. Measure parsing away from the UI thread and progressive rendering by section. Account for the cost of transferring a tree and keeping two copies. Choose a different parser or runtime only after measuring a bottleneck and checking fidelity on the same fixtures.

- Keep frontmatter, original line endings and source offsets. A local section offset must map back to the full input.
- Never split on a heading-shaped line inside a fence. Account for lists, tables, math, diagrams, references and footnotes across sections. Validate against whole-document parsing on bounded fixtures.
- Show what is ready. Preserve access to every section and to Source. Search and the outline must report incomplete coverage during indexing. A result must be able to reveal a currently unmounted passage.
- Prefer ordinary browser text layout and selection. Try lazy work for expensive blocks before removing DOM. Test native copy, accessibility, search, off-screen targets and selections spanning sections before accepting virtualization.
- Reserve space for media and restore relative to a visible passage after reflow. Yield to user input. Reject a worker response for the previous revision even if its path still matches.

## Passage identity and evidence

Start with a versioned record shaped by the needs of the reader. Field names and size limits require fixtures before freezing a format.

| Part | Keep | Purpose |
| --- | --- | --- |
| Identity | Host-issued document ID, revision, source kind and version | Separate files, machines, drafts and snapshots |
| Location | Half-open ranges in UTF-16 code units against the original input, plus block kind and heading ancestry | Make a precise jump in the same revision |
| Evidence | Bounded visible quote, surrounding text, source excerpt where appropriate and optional explicit block ID | Verify the location after text moves |
| Relationship | Stable question ID, original anchor, answer anchor and reader decision | Let either end move, change or disappear independently |

Map visible text back through emphasis, escapes, entities, links, soft breaks and footnote markers. A visible phrase can have several source ranges. Treat an equation as a selectable unit. Exclude decoration, synthetic labels and duplicate math accessibility text. A visual rectangle is temporary display information.

On the same revision verify the captured range. On a new revision first verify document identity, then look for a unique supported match using quote and context. A reliable unchanged or moved match may attach automatically. A modified candidate requires review. Multiple plausible matches are ambiguous. A missing match keeps its original quote. An unavailable document is different from a deleted passage. Never silently pick the first duplicate.

A reader can confirm a new location without erasing the earlier evidence. If the answer changes, indicate that it needs review. Do not infer that the question has been resolved, that an objection has been addressed or that a review was approved. Preserve the reader's explicit history. Cover duplicate paragraphs, heading renames, reordered sections, changed numbers, deleted answers, Unicode and CRLF in tests.

## Integrating with 1.x

| Existing code | Starting point |
| --- | --- |
| [Documents](../src/documents.ts) and [open buffers](../src/open-documents.ts) | Keep one canonical buffer. Read its current text without installing an editing transaction |
| [Fidelity](../src/fidelity.ts), [headings](../src/headings.ts) and [math](../src/math-render.ts) | Reuse compatible parsing and rendering behavior. Keep Crepe's round-trip and serializer rules on the existing editing path |
| [Selection context](../src/inspection.ts) and [DOM matching](../src/selection-dom.ts) | Reuse bounded evidence and refusal of ambiguous matches. Keep the agent wire format separate |
| [Reading places](../src/reading.ts) and [Back](../src/back.ts) | Adapt existing place restoration and two-ended trips. Preserve the 1.x data reader |
| [Show me](../src/evidence.ts) | Test the existing temporary evidence workflow alongside new durable links. Never silently convert one to the other |

Use Scorro by default for Read and plain Markdown opens on this Mac or another machine. Respect the editor-first preference. Preserve Crepe, Monaco, live drafts, the existing fallback and print/export. Keep the [rendering rules](safety-invariants.md#6-rendering-and-export) in force. Show inert source for unsupported or unsafe markup. Keep HTML and MDX execution in the isolated sandbox. Route assets and navigation through existing approval checks. Extending the allowed rendering surface needs a matching safety rule and tests in the same change.

The app owns bounded private storage, migrations, deletion, backup and export. Keep reading questions separate from queued requests, recovery and review data. Test old and new readers, preserve unknown fields and leave newer formats intact with a clear notice. The [1.x compatibility contract](../COMPATIBILITY.md) starts when data ships, including Nightly. Use disposable fixtures while the format is unsettled.

## Later integrations

An optional Obsidian syntax layer can recognize wikilinks, heading and block references, callouts and properties. Keep normal Markdown links, numbered citations, fenced code and math intact. The host resolves ambiguous targets and approves access. No vault scan or file creation on an ordinary open.

Agent adapters receive only the material the reader chose to send. The engine needs no provider SDK. A bb integration, research viewer or another editor should be able to use the engine independently. None is a prerequisite for the first reading trial.
