#!/usr/bin/env bash
# Starts an iPhone simulator on a Mac and writes its id to a file: simulator.sh <file>.
# A new one starts some 300 services of iOS at once, which keeps a small Mac busy for minutes, so
# this runs first, while the app is built.
set -euo pipefail
phone=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
found = [(r, d["udid"]) for r, ds in json.load(sys.stdin)["devices"].items() if "iOS" in r
         for d in ds if d["name"].startswith("iPhone 1")]
print(max(found)[1])')
xcrun simctl bootstatus "$phone" -b | tail -1
echo "$phone" >"$1"
