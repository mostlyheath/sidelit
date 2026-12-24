# Standalone Swift client proof

From the repository root with Swift, Rust, pnpm and the project dependencies available, run

```sh
sh client/examples/swift/check.sh
```

This builds a Cargo **example** as a static library. The normal SDK has no new exported C symbols. The [Swift adapter](Probe.swift) owns loopback connections, hello, request IDs, watch notifications and per-connection baselines. The [Rust bridge](bridge.rs) calls the SDK’s conditional text reader and PDF assembler. Swift keeps each reply alive until Rust has consumed it and copies the verified output during the synchronous callback.

```mermaid
flowchart LR
    A["Swift process 1 + Rust SDK"] <--> X["Isolated host A"]
    A <--> Y["Isolated host B"]
    B["Swift process 2 + Rust SDK"] <--> X
    B <--> Y
```

The [test harness](run.py) uses generated documents and two private host roots. It passes fresh endpoints and credentials over pipes, never through command arguments. Both clients reject a bad token, read distinct same-name Markdown files, check unchanged reads, receive multi-chunk PDFs and reject a path from the other root. After both watches are armed the harness atomically replaces the first Markdown file. Both processes must observe the change, reread the revision, lose the first host, keep reading the second and reject the first host’s old token on its replacement. Only a new authenticated connection can read the replacement. A separate loopback fixture resets the socket during a ping. Each probe must survive the reset and confirm the second host still serves its original revision.

The harness runs without the Sidelit desktop app. It uses the repository’s JavaScript fixture generator only during testing. It requires no installed Sidelit service and never connects to the user's running host.

## Apple build checks

Run the following from the repository root on Linux with GNU ar or on a Mac with Xcode.

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
sh client/examples/swift/apple.sh
```

The [script](apple.sh) cross-compiles separate ARM64 Rust archives for iOS devices and the simulator. Linux checks the C entry point in each archive index. The Mac CI job links the Swift probe for both SDKs and checks the linked symbol. The iOS 17 target belongs to the test executable only. This check neither installs an app nor exercises device networking. The macOS executable runs the two-host scenario separately.

## Boundaries

This is a synchronous protocol test with a 2 MiB per-reply limit and one outstanding request per connection. The test owns the roots and endpoints. It supplies a new endpoint on replacement. Production discovery, device authorization, grant UI, event multiplexing, cancellation, application lifecycle and rendering are separate work. Do not ship the test bridge as a general binding. Linux validation used Swift 6.2.3. The Mac CI job runs the same command. iPhone and iPad validation remains outstanding.
