#!/usr/bin/env bash
# Creates an iPhone simulator on the newest installed iOS runtime and prints its id.
# Pass "boot" to also start it and wait until it is ready. SIM_DEVICE picks another device type
# (for example iPhone-SE-3rd-generation) and SIM_NAME names it.
set -euo pipefail

runtime=$(xcrun simctl list runtimes -j | jq -r '
  [.runtimes[] | select(.isAvailable and (.identifier | contains(".iOS-")))]
  | sort_by(.version | split(".") | map(tonumber))
  | last
  | .identifier')

udid=$(xcrun simctl create "${SIM_NAME:-vigil-ci}" "com.apple.CoreSimulator.SimDeviceType.${SIM_DEVICE:-iPhone-16}" "$runtime")

if [ "${1:-}" = boot ]; then
  # With a hardware keyboard connected the on-screen keyboard stays away, so it can neither hide a
  # button nor refuse to close; the password fields offer an AutoFill bar the driver cannot dismiss.
  defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool true
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" -b >&2
fi

echo "$udid"
