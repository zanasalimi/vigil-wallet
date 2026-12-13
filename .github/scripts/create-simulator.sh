#!/usr/bin/env bash
# Creates an iPhone simulator on the newest installed iOS runtime and prints its id.
# Pass "boot" to also start it and wait until it is ready.
set -euo pipefail

runtime=$(xcrun simctl list runtimes -j | jq -r '
  [.runtimes[] | select(.isAvailable and (.identifier | contains(".iOS-")))]
  | sort_by(.version | split(".") | map(tonumber))
  | last
  | .identifier')

udid=$(xcrun simctl create vigil-ci com.apple.CoreSimulator.SimDeviceType.iPhone-16 "$runtime")

if [ "${1:-}" = boot ]; then
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" -b >&2
fi

echo "$udid"
