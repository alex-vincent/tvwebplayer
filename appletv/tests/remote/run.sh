#!/bin/sh
# Installs build/Plexify.app in an Apple TV simulator and runs the remote tests against the test provider.
set -e
cd "$(dirname "$0")/../.."
shots="$PWD/build/shots"
mkdir -p "$shots"
command -v ffmpeg >/dev/null || brew install --quiet ffmpeg
command -v xcodegen >/dev/null || brew install --quiet xcodegen
videos="${TMPDIR:-/tmp}/appletv-videos"
[ -f "$videos/movie.mkv" ] || sh tests/make-test-videos.sh "$videos"
MOCK_LIBRARY=${MOCK_LIBRARY:-60000} node tests/mock-server.mjs "$videos" 5299 > build/mock.log 2>&1 &
server=$!
# The newest one: which generations there are depends on the Xcode
device=$(xcrun simctl list devices available | grep -E "Apple TV 4K .*\(at 1080p\)" | tail -1 | grep -oE '[0-9A-F-]{36}')
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b > /dev/null
xcrun simctl install "$device" build/Plexify.app
xcrun simctl spawn "$device" log stream --level debug --predicate 'process == "Plexify" && (subsystem CONTAINS "react" OR senderImagePath CONTAINS "Plexify" OR messageType == error)' > build/app.log 2>&1 &
logs=$!
(cd tests/remote && xcodegen --quiet)
status=0
TEST_RUNNER_SHOTS="$shots" xcodebuild test -project tests/remote/Remote.xcodeproj -scheme Remote -destination "id=$device" -derivedDataPath build/remote > build/remote.log 2>&1 || status=$?
grep -E "FOCUS|error:|Test Case.*(passed|failed)|\*\* TEST" build/remote.log || true
kill $server $logs || true
cp -R ~/Library/Logs/DiagnosticReports/Plexify* build/shots/ 2>/dev/null || true
exit $status
