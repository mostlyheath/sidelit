# Sidelit Reader for iOS

## Working copy · 2026-12-28

**Notes** stay open if saving fails. Swipe dismissal is disabled while changes are pending. Choose **Cancel**, then **Keep editing** to return to your draft or **Discard changes** to abandon it. At 500 marks, **Replace a saved passage…** lets you pick an entry to remove. Review it before choosing **Replace and save**. The old entry remains if the write fails.

**Files** accepts UTF-8 `.md` and `.markdown` files up to 16 MiB and 4,194,304 UTF-16 code units. Both limits apply. For example, split a 5 MiB ASCII report into smaller files even though it fits the byte limit.

**Inbox** records an opening when the reader is visible, ready and active. A full library still sends receipts for earlier offline copies. Background refresh retries protected storage on the next wake and counts only newly downloaded reports for alerts.

On the iPhone 17 Pro simulator with iOS 27.2, 18 native tests passed. The private corpus test was skipped. A separate temporary UI test edited a saved bookmark, swiped down twice, checked that the draft remained, chose **Cancel → Keep editing**, saved and verified the text in **Bookmarks & notes**. Physical device checks remain open.

## First internal build · 2026-12-27

Open **Hosts** in Inbox. Connect Tailscale and run `sidelit-host pair` in a private terminal on each configured Linux machine. Paste all three lines into Hosts and tap **Pair host**. Use `iphone` on both machines. Give a second device its own label. Replacing a label revokes its previous credential and discards that device’s pending deliveries. Never paste codes into an agent conversation.

```sh
sidelit send --to iphone --title "Field notes" --find "Conclusions" --note "Start here" --key survey-v1 --json -- report.md
sidelit send --status DELIVERY_ID --json
```

The [delivery protocol](host-protocol.md#device-inbox) distinguishes queued, verified transfer, durable offline storage and opening. Opening means the reader was ready and visible in an active scene. It says nothing about what someone read. Use a fresh key for a revised report. Retries with a changed payload under the same key fail. The host keeps the snapshot until offline acknowledgment or revocation. The shared waiting list and desktop targets remain independent.

Pull down to refresh, or reopen Sidelit to reconnect. Swipe to manage copies. Tap the page to hide or restore controls. Tap a citation and use the return arrow. Select text for highlighting, notes and sharing. Long press an entry in Bookmarks & notes to edit its note or share a link. A local link opens only an existing mark on that installation. Use **+** to import UTF-8 Markdown. Other apps can open Markdown in Sidelit via the Files document type. There is no dedicated share extension yet.

Tap **Aa → Typeface** to switch between IBM Plex Sans (default) and IBM Plex Serif. Both work offline. The reader uses the page color through the navigation and status bars, search, bottom controls and home indicator area.

Tap a highlighted passage and choose **Remove Highlight**. For a link or an overlapping highlight, tap the book icon, then press and hold the passage in **Bookmarks & notes** and choose **Remove Highlight**. Attached notes keep their passage links. Swiping a row and choosing **Delete** removes the entire entry, including its note.

### Architecture and safety

The [Swift probe](../client/examples/swift/README.md) uses synchronous callbacks, a 2 MiB reply cap and live conditional reads. Those semantics do not fit immutable inbox transfers. Swift owns the new bounded [inbox transport](../ios/App/Transport.swift), lifecycle and Keychain. The Rust host alone grants source paths. Keep the Rust SDK for future live sessions and PDF ranges. This application contains no desktop runtime, remote web app or second Markdown parser.

The [reader adapter](../ios/Reader/README.md) bundles the workspace Scorro sources, including the current bibliography optimization. Swift passes the verified string, opaque revision ID, positions and anchors as structured arguments to a nonpersistent WKWebView. A fresh page gets read access only to its single-file bundle directory. CSP pins the script. No host token, source path, native file resolver or general-purpose RPC reaches the page. Web links require a second native action. Do not add a network fallback for missing resources.

[Library](../ios/App/Library.swift) uses a version 1 binary property list and independent immutable snapshots in Application Support under complete file protection, excluded from backup. It caps copies at 512 reports and 512 MiB, with a separate 32 MiB catalog cap. It preserves newer catalogs. It saves position at most once a second while scrolling and flushes on exit. Each revision keeps its own copy, position and verified highlights. A revised report starts separately. Reattaching annotations between revisions requires future explicit review.

Background refresh and generic local alerts are optional. iOS decides when refresh runs. Locked storage and unavailable VPN paths defer delivery. [APNs background pushes](https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app) can be delayed or dropped. A future opt-in provider would need isolated credentials, device-token rotation and an empty wake signal, with no path, title or text. This build uses no push provider. The host remains free of outbound network dependencies.

### Simulator evidence

Xcode 27.2, iPhone 17 Pro simulator, iOS 27.2, Debug, one trial per mode in alternating order. These are the four byte sizes from the [research corpus](../bench/corpus/sections/README.md). Each view opened with a unique near-end query. First content is two frame callbacks after a mount, which may be provisional. Ready and visible clocks start inside Scorro. The last column starts before creating the WKWebView and ends at the visible hit, including native transfer. It excludes network and disk retrieval.

| Bytes | Mode | First ms | Ready ms | Visible ms | Including WebKit startup ms |
| ---: | --- | ---: | ---: | ---: | ---: |
| 782091 | Continuous | 102 | 713 | 762 | 2486 |
| 782091 | Sections | 634 | 635 | 654 | 2959 |
| 1601632 | Continuous | 108 | 756 | 769 | 1912 |
| 1601632 | Sections | 617 | 617 | 634 | 2277 |
| 2020509 | Continuous | 107 | 893 | 911 | 2618 |
| 2020509 | Sections | 730 | 730 | 742 | 1827 |
| 2741718 | Continuous | 100 | 955 | 969 | 2050 |
| 2741718 | Sections | 721 | 721 | 754 | 2419 |

All 72 indexed jumps showed the exact range. Subsequent search through two frames took 29–150 ms. Each restore returned to the original block. Among 720 scripted scroll intervals the longest was 30 ms. Continuous reading stays the default for its early preview. Sections complete sooner inside Scorro. A coarse external sampler saw a peak summed RSS of 1,087,536 KiB including app and simulator WebKit processes. This includes shared pages, simulator overhead and the test harness. It cannot establish physical memory cost or retention. Provisional simulator regression thresholds are 200 ms for continuous preview, 1.5 s for readiness, 3.5 s for a visible hit including startup, 200 ms per subsequent lookup and no scroll interval over 50 ms on this workload. Repeat on physical hardware before setting device targets.

Outstanding checks include locked and offline relaunch, VoiceOver, memory warnings and web process recovery, repeated switches under Instruments, battery and thermal traces, and notification delivery. The timings above are simulator measurements.

### Reproduce

1. From repository root use `pnpm install --frozen-lockfile` and the [offline reader checks](../ios/Reader/README.md). Build the reader before opening `ios/Sidelit.xcodeproj`. Use the Sidelit scheme and iOS 18 or later.
2. On Slarti run `zsh ios/Release/simulator.zsh` with the generated reader present. It creates and removes one simulator. For an authorized private corpus run, pipe `SCORRO_REPORT_DIR="$directory" pnpm exec node ios/Reader/fixtures.mjs` into the same command with `--corpus`. The test writes anonymous inputs directly into that simulator's container and removes them after use. Never put them in source, archive inputs, screenshots or logs.
3. On Arthur, from a clean checkout, run `python3 ios/Release/ship.py` for a signed local export. Use `python3 ios/Release/ship.py --upload` only for an authorized internal release after pushing main. Run one at a time and allow at least one UTC minute between builds. The launcher transfers a SHA-256 verified snapshot over SSH, runs generated tests, then signs through Slarti's logged-in Rex session. The existing team API key and issuer file stay on that Mac. No other app's profile, signing identity or project is modified. Build logs live under the signing user's Library/Caches/Sidelit-iOS. The archive script checks the bundle, build, signature, icon, privacy manifest and reader, then requests internal-only TestFlight export.
4. On Slarti run `swift Release/connect.swift --verify BUILD` from the verified snapshot to check the exact build. Once valid, `swift Release/connect.swift --distribute BUILD` adds test instructions if missing and assigns only to Sidelit Internal. Repeat verification after Apple updates the testing state. Require the account holder as the only tester, a valid processed build, internal testing enabled and group assignment. Keep external and public distribution off. The user installs through TestFlight.

### Deployment record

Build 1.0 (814.21.20) came from `82d5acc`. App Store Connect reported `VALID` and `IN_BETA_TESTING` for the account holder alone in Sidelit Internal. Apple provided an empty en-US localization, so the release helper filled it and verified the instructions. This update passed the offline Chromium and WebKit checks in continuous and section modes. The release simulator run passed 12 tests and skipped the optional private corpus. Checks included the default and saved fonts, tapping a highlight, clearing its layer and retaining notes across a library reload. On an iPhone 17 Pro simulator, background samples at the top, reading area and bottom matched in Dark, Paper and Light. Physical device checks for this update remain open.

Build 1.0 (814.20.51) came from `7c92463`. Slarti verified `VALID` processing, `IN_BETA_TESTING`, test instructions and assignment to Sidelit Internal with the account holder as its only tester. The tester confirmed accepting the TestFlight invitation and installing Sidelit on an iPhone on 2026-12-27. The phone paired to the first host over Tailscale. A single explicitly targeted send of the 2,741,718-byte export returned queued with the source SHA-256. The same delivery and revision then reached offline and opened, confirming verified transfer, protected local persistence and foreground reader readiness. Reopening without connectivity and restoring a passage still require a device check.

For initial enrollment, Apple refused assignment using a tester ID from another app. On iPhone, open the app’s TestFlight page in Safari, tap **iOS Builds ›** to open navigation, then **Sidelit Internal → Invite Testers**. Choose only the account holder and tap **Add**. Follow the [invitation](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/) on the phone. The same email can appear on multiple tester records, so verification checks the members of this app’s group directly. Subsequent releases reuse the group with explicit build assignment.

Both Linux hosts run the static `56e9da9` executable with the updated agent skill. The user service `sidelit-inbox.service` starts the existing Sidelit host with loopback and a separately enabled tailnet listener. Its standard output goes to null to keep the loopback token out of the journal. Check `sidelit-host doctor` after restart. The service runs only after local opt-in via `sidelit-host setup --tailnet --owner-id=NUMBER` using the personal user ID reported by Tailscale for the intended untagged device. Use `sidelit-host unpair LABEL` to revoke a single device. Noninteractive shells without the local bin directory in PATH can use `~/.local/bin/sidelit` and `~/.local/bin/sidelit-host`.
