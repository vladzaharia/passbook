#!/bin/bash
# Builds the scanner for the simulator in Release without signing and checks the built Info.plist ships neither
# NSAllowsLocalNetworking (any ATS exception) nor WKAppBoundDomains.
#
#   ios/scripts/check-release-plist.sh
set -euo pipefail

cd "$(dirname "$0")/.."
derived="$(mktemp -d)"
trap 'command rm -rf "$derived"' EXIT

xcodebuild build -project PassBookScanner.xcodeproj -scheme PassBookScanner -configuration Release \
    -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$derived" \
    CODE_SIGNING_ALLOWED=NO -quiet

plist="$(find "$derived/Build/Products/Release-iphonesimulator" -maxdepth 2 -name Info.plist -path '*.app/*' | head -1)"
[[ -f "$plist" ]] || { echo "check-release-plist.sh: no built Info.plist" >&2; exit 1; }

failures=0
for key in NSAppTransportSecurity WKAppBoundDomains; do
    if plutil -extract "$key" raw -o - "$plist" >/dev/null 2>&1; then
        echo "check-release-plist.sh: $key is in the Release Info.plist" >&2
        failures=$(( failures + 1 ))
    else
        echo "ok: no $key"
    fi
done
[[ $failures -eq 0 ]]
