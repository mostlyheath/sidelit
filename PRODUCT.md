# Product

<!-- impeccable:product-schema 1 -->

**Sidelit is a place to read difficult things and remember how you came to understand them.** Open a report, find your way through it, and come back a week later to the passage, question and evidence that mattered.

This is the product direction after 1.0.4. The [user guide](docs/user-guide.md) describes the released app. The [roadmap](ROADMAP.md) separates what ships today from what we want to try.

## Users and purpose

Start with people who read long technical documents on laptops and phones. A developer reviewing a migration plan, a researcher checking a paper and someone learning an unfamiliar subject all have the same problem. They can get a lot of text very quickly. Understanding it takes sustained attention.

Reports written by agents are an especially good test. They can be long, heavily cited, confidently wrong and frequently revised. Someone opening a handwritten Markdown file with no account, network or AI configured deserves the same quality of reading.

## The reading we want to make possible

A reader gets to a sentence about a token being routed to eight experts. They wonder whether that means eight trips across the network. They leave the question beside the sentence and keep going.

Several pages later a paragraph explains that two experts can share a machine. The reader selects it, chooses **This answers…** and picks their earlier question. The paragraph stays under their eye. Both ends now lead to the other. They can add a thought, reopen the question or just keep reading.

Next week a revised report arrives. Sidelit can show which evidence changed and what the reader originally saw. If two paragraphs could be the original, the reader gets to choose. A missing sentence leaves a question worth revisiting.

That is the first experience to prove. A reader who never annotates should still choose Sidelit for the page alone.

## Decisions

- **The devil is in the defaults.** Give a new reader a finished page. Let them adjust the type, measure, spacing, colors, navigation and visible controls independently. Offer a way back to the defaults. Preserve existing choices.
- **Keep the reader's place.** A citation, figure, search result, question or change is a detour with a way back. Opening a sidebar, resizing a window or receiving a new revision must respect what the person was reading.
- **Give questions a life of their own.** A private question is useful even if nobody replies. Connecting evidence, asking another person or an agent, marking a question answered and approving a review are separate decisions.
- **Work with ordinary files.** Open one document without importing a library. Keep personal marks separate from the source. Support a local folder and an existing Obsidian vault equally well. A reader can deliberately carry an insight into a linked note. Sidelit should never reorganize the vault behind their back.
- **Keep the document central.** Conversations belong to passages. Offer an agent when the reader asks. Show the destination, material to be sent and what actually came back. A bb thread is one possible destination. Reading, annotating and connecting passages must work with no provider at all.
- **Use it before it is finished.** Read real reports every week, including awkward documents nobody typeset for the demo. Record where someone stops, loses context or reaches for another app. Fix that friction before adding another control.

## Platform

Design for a mouse and keyboard on a laptop and a thumb on a phone from the first build. Use the space a tablet offers, including split view. Every core action works without a stylus, hover, a hardware keyboard or precise text selection.

The first delivery is an optional reader in the existing Mac app plus a responsive browser playground. The playground lets us test phone layouts early. A native mobile app, offline handoff between devices and synchronization each need their own trials.

## Scorro

[Scorro](docs/document-engine.md) is the open-source document engine we’re building for Sidelit. It gives an application a readable page, a map back to the original text and a way to find a passage again after a revision. Sidelit is its first consumer. An independent developer should be able to embed the same page without adopting our desktop shell or agent integrations.

Develop both in this MIT-licensed repository. Keep a second consumer in the playground from the start. Publish packages once both consumers teach us which interfaces are worth maintaining.

## Stack

Today Sidelit uses Tauri 2, Rust, React, TypeScript, Vite, Crepe for rendered Markdown and Monaco for source. Keep the existing editors, file service, recovery, review and isolated previews. Use Scorro for Markdown reading by default, including documents from connected machines. Sidelit owns the reading interface. Use the same tab strip for Markdown and local PDFs in their original layout. Keep the page in place when controls close. Enter Edit or Source explicitly. Keep editor-first opening available in Settings. Scorro starts with TypeScript, existing parsers and browser layout. Measure before replacing a parser or choosing another runtime.

## Constraints

The [seven compatibility promises](COMPATIBILITY.md) and [safety invariants](docs/safety-invariants.md) apply in Nightly as well as Stable. Reading never writes the source. Preserve drafts and refuse unsafe saves. Remote documents remain read-only. Treat document content as untrusted. Keep private reading history out of logs, exports, agent requests and shared files unless the reader explicitly includes it.

Sidelit already edits, reviews and hands work to other tools. Keep those jobs dependable. Leave terminal management, general-purpose chat, agent orchestration and vault administration to the tools people already use.

## Brand commitments

The page should feel like a carefully set technical book. IBM Plex Serif carries the prose, Plex Sans the interface and Inconsolata the code. Let the writing set the pace. Keep the interface quiet and make the way back obvious. The [design guide](DESIGN.md) defines the details.
