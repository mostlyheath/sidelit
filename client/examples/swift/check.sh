#!/bin/sh
# Build the test-only library without adding C exports to the production client.
set -eu
cd "$(dirname "$0")/../../.."
cargo build --locked --manifest-path host/Cargo.toml
cargo build --locked --manifest-path client/Cargo.toml --example swift_bridge
set --
if [ "$(uname -s)" = Linux ]; then set -- -use-ld=bfd; fi
swiftc "$@" -module-cache-path client/target/swift-modules \
  -import-objc-header client/examples/swift/Bridge.h client/examples/swift/Probe.swift \
  client/target/debug/examples/libswift_bridge.a -o client/target/debug/swift-probe
pnpm exec python3 -I client/examples/swift/run.py
