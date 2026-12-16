#!/bin/sh
# Looks over a TestFlight build for what Apple turns away: missing icons, launch screen or settings.
set -e
app=$(ls -d "$1"/Products/Applications/*.app)
info="$app/Info.plist"
value() { /usr/libexec/PlistBuddy -c "Print :$1" "$info" 2>/dev/null; }
fail=0
need() { v=$(value "$1") && [ -n "$v" ] && echo "ok   $1: $(echo $v | cut -c1-120)" || { echo "MISSING $1"; fail=1; }; }
for key in CFBundleIdentifier CFBundleShortVersionString CFBundleVersion CFBundleIcons CFBundleIcons:CFBundlePrimaryIcon TVTopShelfImage UILaunchStoryboardName DTPlatformVersion MinimumOSVersion NSLocalNetworkUsageDescription ITSAppUsesNonExemptEncryption; do need "$key"; done
[ "$(value CFBundleSupportedPlatforms:0)" = "AppleTVOS" ] && echo "ok   platform" || { echo "WRONG platform: $(value CFBundleSupportedPlatforms:0)"; fail=1; }
binary="$app/$(value CFBundleExecutable)"
lipo -archs "$binary" | grep -q '^arm64$' && echo "ok   arm64" || { echo "WRONG architectures: $(lipo -archs "$binary")"; fail=1; }
grep -q PlexAetherFactory "$binary" && echo "ok   video player" || { echo "MISSING AetherEngine, the video player"; fail=1; }
[ -s "$app/main.jsbundle" ] && echo "ok   JavaScript: $(du -h "$app/main.jsbundle" | cut -f1)" || { echo "MISSING main.jsbundle"; fail=1; }
[ -f "$app/PrivacyInfo.xcprivacy" ] && echo "ok   privacy manifest" || { echo "MISSING PrivacyInfo.xcprivacy"; fail=1; }
[ -f "$app/Assets.car" ] && xcrun assetutil --info "$app/Assets.car" | grep -oE '"(Name|AssetType)" : "[^"]*(Icon|Shelf)[^"]*"' | sort | uniq -c
du -sh "$app"
exit $fail
