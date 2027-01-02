#!/usr/bin/env bash
# Opens a built iPhone app in a simulator, on a Mac, and walks through it (host.mjs):
#   iphone.sh <App.app> <folder for pictures and logs> <folder of server.sh> <file of simulator.sh>
set -euo pipefail
app=$1
out=$2
server=$3
phone_file=$4
id=app.lernova.mobile
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"

for _ in $(seq 150); do
  [ -s "$phone_file" ] && break
  sleep 2
done
[ -s "$phone_file" ] || { echo "The simulator did not start." >&2; exit 1; }
phone=$(cat "$phone_file")
trap 'xcrun simctl shutdown "$phone"' EXIT
xcrun simctl install "$phone" "$app"

for _ in $(seq 150); do
  [ -f "$server/ready" ] && break
  sleep 2
done
[ -f "$server/ready" ] || { tail -40 "$out/server.log"; echo "The server did not start." >&2; exit 1; }

# shellcheck disable=SC1091
source "$server/env"
walked=0
node "$here/host.mjs" ios "$out" || walked=$?

# The pages follow the phone's dark mode by themselves.
xcrun simctl ui "$phone" appearance dark
sleep 3
xcrun simctl io "$phone" screenshot "$out/dark.png"

cp "$server/livekit.log" "$out" || true

# Read whole first: `grep -q` stops reading at the match, which counts as a failure of the pipe.
running=$(xcrun simctl spawn "$phone" launchctl list)
if ! grep -q "$id" <<<"$running"; then
  cp ~/Library/Logs/DiagnosticReports/App-* "$out" || true
  echo "The app is not running any more." >&2
  exit 1
fi
exit "$walked"
