#!/bin/zsh
set -euo pipefail
umask 077
cd "${0:A:h:h}"
root="$HOME/Library/Caches/Sidelit-iOS"
mkdir -p "$root"
device=""
sampler=""
cleanup() {
    if [[ -n "$sampler" ]]; then kill "$sampler" 2>/dev/null || true; fi
    if [[ -n "$device" ]]; then
        xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
        xcrun simctl delete "$device" || echo "Check simulator $device"
    fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
device=$(xcrun simctl create Sidelit-check com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro com.apple.CoreSimulator.SimRuntime.iOS-27-2)
echo "Temporary simulator $device"
xcrun simctl boot "$device"
args=(-project Sidelit.xcodeproj -scheme Sidelit -derivedDataPath "$root/DerivedData" -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO)
function runTests() {
    if ! xcodebuild "${args[@]}" "$1" > "$root/$1.log" 2>&1; then
        grep -E 'error:|Test Case .*failed|SIDELIT_METRICS|Testing failed|error \[' "$root/$1.log" | tail -30
        exit 1
    fi
}
runTests build-for-testing
xcrun simctl bootstatus "$device" -b >/dev/null
if [[ "${1:-}" == --corpus ]]; then
    xcrun simctl install "$device" "$root/DerivedData/Build/Products/Debug-iphonesimulator/Sidelit.app"
    dir="$(xcrun simctl get_app_container "$device" com.mostlyheath.sidelit.ios data)/Documents/Workload"
    mkdir -p "$dir"
    tar -xzf - -C "$dir"
fi
python3 Release/memory.py "$device" > "$root/memory.log" &
sampler=$!
runTests test-without-building
grep -E 'Executed .*tests|SIDELIT_METRICS|Test Case .*skipped' "$root/test-without-building.log" | tail -22
