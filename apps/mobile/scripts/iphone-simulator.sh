#!/usr/bin/env bash
# Opens a built iPhone app in a simulator, on a Mac: iphone-simulator.sh <App.app> <folder>
# Leaves pictures and the app's log in the folder. Fails if the app stops, or its page never starts.
set -euo pipefail
app=$1
out=$2
id=app.lernova.mobile
mkdir -p "$out"

phone=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
found = [(r, d["udid"]) for r, ds in json.load(sys.stdin)["devices"].items() if "iOS" in r
         for d in ds if d["name"].startswith("iPhone 1")]
print(max(found)[1])')
xcrun simctl bootstatus "$phone" -b
trap 'xcrun simctl shutdown "$phone"' EXIT

xcrun simctl install "$phone" "$app"
# Through a terminal: into a file, the app would keep its lines back until it ends.
xcrun simctl launch --console-pty --terminate-running-process "$phone" "$id" \
  -AppleLanguages '(ar)' -AppleLocale ar_EG >"$out/app.log" 2>&1 &
# The first start on a new simulator is slow. The splash goes once the first page is there.
for _ in $(seq 60); do
  grep -q "SplashScreen hide" "$out/app.log" && break
  sleep 2
done
sleep 4
xcrun simctl io "$phone" screenshot "$out/start.png"
xcrun simctl ui "$phone" appearance dark
sleep 3
xcrun simctl io "$phone" screenshot "$out/start-dark.png"

tail -60 "$out/app.log"
if ! xcrun simctl spawn "$phone" launchctl list | grep -q "$id"; then
  echo "The app stopped by itself." >&2
  exit 1
fi
if ! grep -q "SplashScreen hide" "$out/app.log"; then
  echo "The page did not start." >&2
  exit 1
fi
