# Release Sidelit

Users install the DMG from [GitHub Releases](https://github.com/mostlyheath/sidelit/releases/latest). The repository and downloads are public. Users do not need build tools or a GitHub account.

## What ships where

Start with one question. **Does someone using Stable today need this fix before the next feature release?** If so, consider a patch. Otherwise, let people try the change in Nightly first.

| Channel | What belongs there | When to ship |
| --- | --- | --- |
| Nightly | Everything merged to `main`, including fixes, new features, changes to familiar controls, and performance work. | The scheduled build picks up changes daily. Use it to check real documents and workflows and gather feedback. |
| Stable patch, e.g. `1.0.2` | Focused fixes for problems in the current Stable release. | Ship promptly for data loss, security issues, crashes, or broken everyday tasks. Group smaller fixes when they can wait. |
| Stable minor, e.g. `1.1.0` | New capabilities and broader changes to how people use Sidelit, along with fixes ready to ship. | After people have tried the changed workflows in Nightly, outstanding regressions are resolved, and the changes are documented. |

For example, **1.0.1** fixed dividers selecting earlier text and links spreading into the next words. Both interrupted ordinary editing. The ⌘K shortcut exposed the existing link editor for selected text. A second window or a new way to send requests to an agent would go through Nightly toward a minor release. A bug confined to Nightly gets fixed there.

### Before choosing Stable

- Review the whole diff from the last Stable tag. Every change in the chosen commit ships together. Keep unfinished experiments off `main` if they are unsafe even for Nightly users.
- For a patch, reproduce the problem on Stable, cover it with a regression test where practical, and verify the fix. A focused fix can ship without waiting for the next nightly. Give a broad or uncertain fix time in Nightly even if it corrects a bug.
- For a minor release, record what was tried in Nightly and what changed as a result. A passing build alone cannot tell us whether a new interaction works well.
- Check the [1.x compatibility promises](COMPATIBILITY.md) on both channels. A change that breaks a promise needs a major release. Run the relevant checks and describe the user-visible changes in the Stable release notes.

If `main` contains work that still needs testing, cut an urgent patch from the latest Stable tag. Apply just the fix and its tests, update the versions and release notes, and publish from the matching version tag. Bring the fix and version bump back to `main` so future nightly builds sort above the patch.

The nightly version number controls update ordering. For example, `1.0.2-nightly.20261216` can contain work intended for `1.1.0`. Publishing Stable always takes a separate release decision.

## Publish a version

1. Set the same `MAJOR.MINOR.PATCH` version in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, and `host/Cargo.toml`. Each release needs a new version.
2. Run `cargo check --manifest-path src-tauri/Cargo.toml` and `cargo check --manifest-path host/Cargo.toml` to update the package versions in both `Cargo.lock` files. Keep every lockfile committed.
3. Update the release notes in `.github/workflows/release.yml`, run the checks, then commit on the chosen branch. For a release from `main`, push to `main`.
4. Push the matching version tag on the checked commit to start the workflow. For a release from the current tip of `main`, you can instead open **Actions → Release macOS → Run workflow**, select **main**, and run it.
5. Wait for the notes, both builds, and publishing to pass. The build runs on the maintainer's release Mac, so that Mac must be on and its runner online (**Settings → Actions → Runners**). The Sidelit host for Linux and macOS builds beside it on GitHub's runners. The publish job runs on a GitHub runner: it uploads all assets to a draft release, then publishes it as the latest release. If only the host build or the publish job fails, choose **Re-run failed jobs** within a day; the built files are kept that long and the Mac build is not built or notarized again.
6. Check the release, as in [After a release](#after-a-release).

The tag must match the committed app version. An existing tag must point to the build's exact commit. Each published stable version keeps its original assets. If an upload fails and leaves a draft, remove only that failed draft before retrying from the same tag.

## Dogfood through Nightly

Use the same signed update that other Nightly readers receive. Keep experiments opt-in while they are in trial. A request to publish a Nightly includes the public source push and prerelease. A local build or an uploaded artifact alone does not reach the updater.

1. Review the diff, including new files, for private documents, paths and diagnostic output. Check what pre-push hooks publish separately. Entire can upload transcripts and tool output as public checkpoint refs even when the source diff is clean. Keep private sessions off public remotes. Run the relevant checks in [AGENTS.md](AGENTS.md#testing-and-verification). Write commit subjects that tell readers what to try. They become the release notes.
2. When authorized to publish, push the checked changes to `main`. Confirm the remote head matches the intended commit. Check for a Nightly already building it. For an immediate update, run `gh workflow run nightly.yml --ref main` once. The scheduled workflow still covers changes between releases.
3. Watch the [Nightly run](https://github.com/mostlyheath/sidelit/actions/workflows/nightly.yml) through publication. The workflow reads the head of `main` when it starts. Verify the commit behind the annotated `nightly` tag, the prerelease version and the [Nightly manifest](https://github.com/mostlyheath/sidelit/releases/download/nightly/latest.json). Confirm the Apple Silicon archive URL and signature are present and Stable is unchanged.
4. Report the version, a link to the release and one concrete task in the installed app. Distinguish a verified feed from a successful install on a person's Mac. Record the first interruption and build number in the [reading trial](docs/reading-trial.md#run-a-session) or its issue, keeping the document private.

## Nightly builds

Actions checks `main` daily at 08:37 UTC (2:37 a.m. US Central in winter, 3:37 a.m. in summer). An Ubuntu job compares the head of `main` with the commit behind the `nightly` tag and pins the selected commit for both builds. A scheduled run builds when they differ, when the tag is absent, or when the `nightly` release is missing (a switch that failed half way). For a fresh build of the same commit, use **Actions → Nightly → Run workflow** and select **main**. Each channel has its own concurrency group, since a third run in a shared group would cancel a release waiting in it; the one Mac runner takes one job at a time.

With `0.12.30` in `package.json`, the first nightly on December 11, 2026 UTC is `0.12.31-nightly.20261211`. Further builds that day append `.1`, `.2`, and so on. The annotated `nightly` tag records the version. The app, its signed update, and the three hosts carry that full version. Version edits exist only in the runners' checkouts. Stable `0.12.31` sorts above every `0.12.31-nightly.*` and ships through the ordinary stable workflow.

Tauri uses the app version for `CFBundleShortVersionString` and, by default, `CFBundleVersion`. Before signing a nightly, the build merges a plist with the numeric next patch as the short version and sets `bundle.macOS.bundleVersion` from the workflow run number in three numeric components. It checks both fields in the signed app. The updater compares the full signed SemVer. [Tauri configuration reference](https://v2.tauri.app/reference/config/#version)

The publisher uploads the DMG, signed update archive, signature, manifest, host archives, install script, and checksums to a draft. Its notes identify an untested daily build and list commit subjects since the previous nightly, starting from the last reachable stable tag for the first build. After the uploads succeed, it moves only `nightly` to the built commit and replaces that prerelease. The repository must allow the publisher to move this tag and replace its release. If the final switch is interrupted, choose **Re-run failed jobs** within one day to finish it from the checked artifacts. The nightly feed can briefly return 404 during the switch.

Nightlies are always prereleases and never GitHub's latest release. Nightly clients use the rolling tag, while stable clients and the published host install line use GitHub's latest stable release. To test a host change on a server, use the installer from Nightly and opt in explicitly. It checks the version and checksum and runs `sidelit-host setup` to refresh the bundled skill. Running hosts keep the old executable until restarted. The usual install line still selects Stable.

```sh
curl -fsSL https://github.com/mostlyheath/sidelit/releases/download/nightly/install-host.sh | sh -s -- nightly
```

[Nightly feed](https://github.com/mostlyheath/sidelit/releases/download/nightly/latest.json) · [Stable feed](https://github.com/mostlyheath/sidelit/releases/latest/download/latest.json)

## Build and release checks

The shared build in `.github/workflows/release-build.yml` runs these checks for both channels.

- Builds on the maintainer's self-hosted Mac (labels `self-hosted, macOS, ARM64, m2`), for a stable version tag, a manual stable run on main or its matching tag, or a nightly on main. Pull requests run CI on GitHub's runners.
- Uses pinned actions, the configured pnpm version, Node 24, stable Rust, and committed lockfiles.
- Uses no Rust cache. The cache action tidies `~/.cargo` after a run; on the release Mac, which is kept between runs, that removed `rustup`, `cargo`, and everything else in `~/.cargo/bin` (2026-12-07). The job installs `rustup` again if it is missing.
- Runs type checks, frontend and Rust tests, and Rust formatting.
- Rejects desktop-test runtime dependencies, insecure updater settings, and downgrade settings.
- Builds an Apple Silicon (`aarch64-apple-darwin`) `.app` and `.dmg`, without `desktop-test`. There is no Intel build.
- Creates and signs `Sidelit.app.tar.gz` with the version in its trusted signature comment.
- Signs the app with the Developer ID, then notarizes and staples it.
- Checks that the binary is `arm64` and only `arm64` (so a universal binary fails), the app signature, the team ID, the stapled notarization ticket, Gatekeeper's `Notarized Developer ID` verdict, the DMG, and its Applications shortcut.
- Starts the built app through its launcher, which returns only once the window is built and the menus are installed, and requires the app to still be running 10 seconds later. It does not look at the window.
- Runs `src-tauri/examples/update-manifest.rs` to verify the archive with the public update key and confirm its signed version before writing `latest.json`.
- Hands the DMG, update archive, `.sig`, `latest.json`, and `SHA256SUMS.txt` to a second job on a GitHub runner, which checks them against the checksums and publishes them. The release Mac needs no GitHub CLI, and the job that holds the signing keys has no token that can write to the repository.

The Sidelit host is built by `.github/workflows/host-build.yml`, which the release workflow calls as its `host` job, beside the Mac build, and which CI calls on every pull request. It has no secrets and does not touch the Mac build or the update feed. It:

- Builds a static (musl) `sidelit-host` for Linux x86_64 on `ubuntu-latest` and for arm64 on `ubuntu-24.04-arm`, and one for Apple Silicon Macs (macOS 15 or later) on `macos-15`, from the committed `host/Cargo.lock`, without a Rust cache. The Mac host is built on GitHub's runner, not the release Mac, and is not signed or notarized: `curl` sets no quarantine flag, so Gatekeeper does not check it.
- Checks that each binary is for its architecture, static on Linux, and on macOS linked only to the system's libraries with the app's minimum version, and that it prints `Sidelit VERSION host` under both of its names, `sidelit-host` and `sidelit`, where VERSION is `package.json`'s version and, for a tag, the tag's.
- Runs `shellcheck` on `scripts/install-host.sh`, then `scripts/test-install-host.py` with the built binary, which runs the install script against stand-in releases under dash, bash, and busybox sh where present.
- Packs `sidelit-host-VERSION-linux-x86_64.tar.gz`, `sidelit-host-VERSION-linux-arm64.tar.gz`, and `sidelit-host-VERSION-macos-arm64.tar.gz`, each holding the one binary, and hands them and `install-host.sh` to the publish job with their checksums.

The publish job checks those checksums, that exactly those four files arrived and are named for the release's version, adds their lines to `SHA256SUMS.txt`, checks every file against it again, and publishes them with the Mac files. The host is not signed: the install script checks the SHA-256 from `SHA256SUMS.txt` in the same release, over HTTPS. The release notes say so.

GitHub supplies the release token. No personal token is required. Protect changes to the release workflow: a workflow that can access the signing secrets can sign app updates, and one that runs on the release Mac can use the Developer ID.

These checks do not replace packaged desktop smoke tests or native-dialog checks in `VERIFICATION.md`. Windows installers and a Linux app are not published; only the Sidelit host is, for Linux and macOS.

## After a release

The release lists the DMG, `Sidelit.app.tar.gz`, its `.sig`, `latest.json`, `install-host.sh`, the three `sidelit-host-VERSION-*.tar.gz` archives, and `SHA256SUMS.txt` with a line for each of the others. On a Linux machine, as an ordinary user, check that the release installs its own host:

```sh
curl -fsSL https://github.com/mostlyheath/sidelit/releases/latest/download/install-host.sh | sh
~/.local/bin/sidelit --version
~/.local/bin/sidelit-host doctor
```

`--version` prints `Sidelit VERSION host` for the new version. The first release with the host is the first for which `releases/latest/download/install-host.sh` exists; until then that address answers 404.

## Update signing key

The committed public key is in `src-tauri/tauri.conf.json`. The private key is the GitHub Actions secret **`TAURI_SIGNING_PRIVATE_KEY`**. The current key has no passphrase; the workflow supplies an empty signing password.

The maintainer's local copy is `~/.config/sidelit/release-signing/updater.key`, in a private directory with mode 0600 on the key. It is not stored in Git. **Keep an encrypted backup outside this computer.** GitHub does not let you retrieve a secret's value. Losing this key prevents updates for clients that trust its public key; those users would need a new manual installer.

Do not generate a replacement key for each release. Do not sign test builds with the release key. `scripts/updater-smoke.py` creates a separate disposable key for its isolated app.

The updater requires a signed version and accepts only newer versions. A modified manifest cannot pair an old signed archive with a false new version number. Checks and downloads require HTTPS in ordinary builds. The local updater test explicitly permits HTTP only in its separate test bundle.

## In-app update behavior

Version 0.1.0 has no updater. Users must install 0.1.1 or later from a DMG once.

Clients on Stable check the public `releases/latest/download/latest.json` feed on startup and daily while open. Background failures do not interrupt editing. Users can check through Actions or the native Sidelit menu.

Install & Restart uses the same live Save/Discard/Cancel checks as Quit. The app locks editing, flushes enabled recovery, then downloads and verifies the archive before replacement. `install_update` installs without restarting; the window checks the approved drafts, request, and notes again, and only then calls `restart_after_update`, which refuses unless an update was installed in this run. If something changed during the download, the app stays open and says the update is installed and applies at next launch. A failed operation unlocks the editor and keeps drafts. Quit during a startup restore waits for it (at most 10 seconds) and then asks about the restored drafts. The restart does not reuse a stale CLI file path or handoff receipt. Recovery is on unless the person turned it off; without it, the restarted app does not restore tabs.

## Apple signing and notarization

Update signatures and Apple code signatures are separate. Releases after 0.10.1 are signed with a **Developer ID Application** certificate and notarized by Apple, so they open without a Gatekeeper warning. 0.10.1 and earlier are ad-hoc signed; those need the per-app **Privacy & Security → Open Anyway** control once, only for a trusted download. Do not disable Gatekeeper system-wide.

The credentials stay on the release Mac, never in Git:

- **Developer ID identity:** in its own keychain, `~/Library/Keychains/build.keychain-db`. Its password is the Actions secret **`BUILD_KEYCHAIN_PASSWORD`**. The job unlocks it before building and locks it at the end.
- **Notarization:** an App Store Connect API key at `~/.private_keys/AuthKey_<key id>.p8`, with the Actions secrets **`APPLE_API_KEY_ID`** and **`APPLE_API_ISSUER`**. Tauri uses them through `APPLE_API_KEY`, `APPLE_API_ISSUER` and `APPLE_API_KEY_PATH`; see [Tauri's macOS signing guide](https://v2.tauri.app/distribute/sign/macos/).

`tauri.conf.json` keeps `signingIdentity: "-"`, so local builds stay ad-hoc; the workflow passes the Developer ID through `APPLE_SIGNING_IDENTITY` and `--config`. Apple asks for fewer than 75 notarizations a day, so notarize releases only, not every push. The certificate expires on 2 January 2028; renew it before then.

## Apple Silicon only

Releases after 0.10.3 have no Intel binary. The oldest supported macOS is the oldest macOS image that a GitHub-hosted runner offers on Apple Silicon: `macos-15`, macOS 15 (checked 2026-12-07 against the runner-images README and GitHub's runner reference). CI runs on that runner, and `bundle.macOS.minimumSystemVersion` in `src-tauri/tauri.conf.json` is the same version. If GitHub adds an older image or retires `macos-15`, change both together.

`latest.json` lists only `darwin-aarch64`. An Intel Mac running an older universal Sidelit finds no update for its platform, so it stays on 0.10.3 and is not told why. The release notes say so. A universal binary still passes `lipo -verify_arch arm64`, so the workflow also requires `lipo -archs` to print exactly `arm64`.

## Local builds and tests

Ordinary local builds do not create update archives, so they do not need a private signing key:

```sh
CI=true pnpm tauri build --ci --bundles app,dmg -- --locked
```

The release workflow explicitly enables `bundle.createUpdaterArtifacts`. To reproduce a signed release locally, use the protected key, never a test key:

```sh
rustup target add aarch64-apple-darwin
TAURI_SIGNING_PRIVATE_KEY="$HOME/.config/sidelit/release-signing/updater.key" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD='' CI=true \
pnpm tauri build --ci --target aarch64-apple-darwin --bundles app,dmg \
  --config '{"bundle":{"createUpdaterArtifacts":true}}' -- --locked
cargo run --manifest-path src-tauri/Cargo.toml --locked --example update-manifest -- \
  src-tauri/target/aarch64-apple-darwin/release/bundle
```

The real install/restart check is `python3 scripts/updater-smoke.py`. It builds only its own `Sidelit Update Check.app`, uses a temporary local feed, and removes the test bundle when finished. Do not put real work in that window. Native administrator approval and browser quarantine still need manual checks.

## Internal iOS builds

Follow the [iOS build and verification procedure](docs/ios-progress.md#reproduce) for Sidelit Reader. It uses an independent iOS bundle and internal TestFlight build numbers. The desktop Stable and Nightly workflows remain separate.
