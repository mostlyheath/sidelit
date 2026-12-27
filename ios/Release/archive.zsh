#!/bin/zsh
set -euo pipefail
umask 077
cd "${0:A:h:h}"
root="$HOME/Library/Caches/Sidelit-iOS"
build=$(python3 -c 'import time; m=int(time.time()/60); print(f"{m//1440-20000}.{m//60%24}.{m%60}")')
out="$root/$build"
mkdir "$out"
keys=("$HOME"/.private_keys/AuthKey_*.p8(N))
[[ ${#keys} == 1 ]] || exit 2
kid="${keys[1]:t:r}"
issuer=$(cat "$HOME/Library/Application Support/hourFour-build/issuer")
auth=(-authenticationKeyPath "$keys[1]" -authenticationKeyID "${kid#AuthKey_}" -authenticationKeyIssuerID "$issuer" -allowProvisioningUpdates)
function step() {
    local name="$1"
    shift
    if ! "$@" >"$out/$name.log" 2>&1; then
        echo "Check $out/$name.log on the signing Mac"
        grep -Ei 'error:|error [A-Z]+|error domain' "$out/$name.log" | tail -10 | sed -E 's/AuthKey_[^. ]+/AuthKey_REDACTED/g;s/[A-Z0-9]{10}/[ID]/g;s/[^ ]+@[^ ]+/[account]/g' || true
        exit 1
    fi
}
echo "Archiving Sidelit $build"
step archive xcodebuild -project Sidelit.xcodeproj -scheme Sidelit -configuration Release \
    -destination 'generic/platform=iOS' -derivedDataPath "$root/ReleaseData" -archivePath "$out/Sidelit.xcarchive" \
    CURRENT_PROJECT_VERSION="$build" "${auth[@]}" archive
app="$out/Sidelit.xcarchive/Products/Applications/Sidelit.app"
codesign --verify --strict "$app"
[[ "$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")" == com.mostlyheath.sidelit.ios ]]
[[ "$(plutil -extract CFBundleVersion raw "$app/Info.plist")" == "$build" ]]
[[ -f "$app/Assets.car" && -f "$app/PrivacyInfo.xcprivacy" ]]
cmp "$app/dist/index.html" Reader/dist/index.html
[[ $(find "$app/dist" -type f | wc -l) -eq 1 ]]
[[ -z "$(find "$app" \( -iname '*.md' -o -iname '*.xctest' -o -name 'measure.js' -o -name 'Workload' \) -print)" ]]
mode=export
if [[ "${1:-}" == --upload ]]; then mode=upload; fi
python3 - "$out/options.plist" "$mode" <<'PY'
import sys,plistlib
with open(sys.argv[1], 'wb') as dest:
    plistlib.dump(dict(destination=sys.argv[2],method='app-store-connect', signingStyle='automatic',
                       manageAppVersionAndBuildNumber=False, testFlightInternalTestingOnly=True,
                       teamID='6CG345X79S', uploadSymbols=True),dest)
PY
step "$mode" xcodebuild -exportArchive -archivePath "$out/Sidelit.xcarchive" \
    -exportOptionsPlist "$out/options.plist" -exportPath "$out/export" "${auth[@]}"
echo "Sidelit build $build finished $mode"
