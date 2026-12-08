# Release Sidelit

Users install the DMG from [GitHub Releases](https://github.com/heath0xFF/sidelit/releases/latest). The repository and downloads are public. Users do not need build tools or a GitHub account.

## Publish a version

1. Set the same `MAJOR.MINOR.PATCH` version in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, and `host/Cargo.toml`. Each release needs a new version.
2. Run `cargo check --manifest-path src-tauri/Cargo.toml` and `cargo check --manifest-path host/Cargo.toml` to update the package versions in both `Cargo.lock` files. Keep every lockfile committed.
3. Update the release notes in `.github/workflows/release.yml`, run the checks, then commit and push to `main`.
4. Open **Actions → Release macOS → Run workflow**, select **main**, and run it. A pushed matching version tag also starts the workflow.
5. Wait for both jobs to pass. The build runs on the maintainer's release Mac, so that Mac must be on and its runner online (**Settings → Actions → Runners**). The publish job runs on a GitHub runner: it uploads all assets to a draft release, then publishes it as the latest release. If only the publish job fails, choose **Re-run failed jobs** within a day; the built files are kept that long and nothing is built or notarized again.

The tag must match the committed app version. An existing tag must point to the build's exact commit. Published versions and assets are not overwritten. If an upload fails and leaves a draft, remove only that failed draft before retrying from the same tag.

## Build and release checks

The macOS workflow:

- Builds on the maintainer's self-hosted Mac (labels `self-hosted, macOS, ARM64, m2`), and only for a version tag or a manual run. Pull requests never reach it; CI runs on GitHub's runners.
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

GitHub supplies the release token. No personal token is required. Protect changes to the release workflow: a workflow that can access the signing secrets can sign app updates, and one that runs on the release Mac can use the Developer ID.

These checks do not replace packaged desktop smoke tests or native-dialog checks in `VERIFICATION.md`. Windows and Linux installers are not published.

## Update signing key

The committed public key is in `src-tauri/tauri.conf.json`. The private key is the GitHub Actions secret **`TAURI_SIGNING_PRIVATE_KEY`**. The current key has no passphrase; the workflow supplies an empty signing password.

The maintainer's local copy is `~/.config/sidelit/release-signing/updater.key`, in a private directory with mode 0600 on the key. It is not stored in Git. **Keep an encrypted backup outside this computer.** GitHub does not let you retrieve a secret's value. Losing this key prevents updates for clients that trust its public key; those users would need a new manual installer.

Do not generate a replacement key for each release. Do not sign test builds with the release key. `scripts/updater-smoke.py` creates a separate disposable key for its isolated app.

The updater requires a signed version and accepts only newer versions. A modified manifest cannot pair an old signed archive with a false new version number. Checks and downloads require HTTPS in ordinary builds. The local updater test explicitly permits HTTP only in its separate test bundle.

## In-app update behavior

Version 0.1.0 has no updater. Users must install 0.1.1 or later from a DMG once.

New clients check the public `releases/latest/download/latest.json` feed on startup and daily while open. Background failures do not interrupt editing. Users can check through Actions or the native Sidelit menu.

Install & Restart uses the same live Save/Discard/Cancel checks as Quit. The app locks editing, flushes enabled recovery, then downloads and verifies the archive before replacement. A failed operation unlocks the editor and keeps drafts. The restart does not reuse a stale CLI file path or handoff receipt. Recovery remains opt-in; without it, the restarted app does not restore tabs.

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
