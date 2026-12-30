#!/usr/bin/env bash
# Starts the Android release build on an emulator and fails unless its first screen appears and
# the app is still running a few seconds later. R8 and the release native libraries only meet in
# this build, so a release that closes at launch is caught here and nowhere else.
set -euo pipefail

apk="$1"
package=app.vigil.wallet

adb install -r "$apk"
adb logcat -c
adb shell am start -W -n "$package/.MainActivity"

for _ in $(seq 1 30); do
  if adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1 \
    && adb shell cat /sdcard/ui.xml | grep -q 'Create a new wallet'; then
    sleep 5
    if adb shell pidof "$package" > /dev/null; then
      echo 'The release build reached its first screen and stayed up.'
      exit 0
    fi
    break
  fi
  sleep 2
done

echo 'Text on screen:'
adb shell cat /sdcard/ui.xml 2> /dev/null | grep -o 'text="[^"]*"' | head -20 || true
adb logcat -d | grep -E 'FATAL|ReactNativeJS|AndroidRuntime: (FATAL|Process)' | tail -50 || true
echo '::error::The release build did not reach its first screen or closed after it.'
exit 1
