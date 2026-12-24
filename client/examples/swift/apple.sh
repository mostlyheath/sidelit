#!/bin/sh
# Compile the same Rust archive for each Apple ABI. Xcode hosts also link
# the Swift fixture executable. Nothing here signs, installs or starts it.
set -eu
cd "$(dirname "$0")/../../.."
build() {
  target=$1
  sdk=$2
  swift_target=$3
  cargo build --locked --manifest-path client/Cargo.toml --example swift_bridge --target "$target"
  dir="client/target/$target/debug"
  archive="$dir/examples/libswift_bridge.a"
  if [ "$(uname -s)" = Darwin ]; then
    xcrun --sdk "$sdk" swiftc -sdk "$(xcrun --sdk "$sdk" --show-sdk-path)" \
      -target "$swift_target" -module-cache-path "$dir/swift-modules" \
      -import-objc-header client/examples/swift/Bridge.h client/examples/swift/Probe.swift \
      "$archive" -o "$dir/swift-probe"
    xcrun nm -U "$dir/swift-probe" | grep -q ' T _sidelit_probe_read$'
    echo "$target Swift probe linked"
  else
    # GNU nm cannot inspect Mach-O. Require the exported C name in the
    # archive's symbol index instead of matching a debug string in an object.
    ar p "$archive" __.SYMDEF | LC_ALL=C grep -aq '_sidelit_probe_read'
    echo "$target Rust archive checked. Swift linking requires Xcode."
  fi
}
build aarch64-apple-ios iphoneos arm64-apple-ios17.0
build aarch64-apple-ios-sim iphonesimulator arm64-apple-ios17.0-simulator
