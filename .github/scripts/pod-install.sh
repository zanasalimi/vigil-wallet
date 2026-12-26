#!/usr/bin/env bash
# Installs the pods at the versions and checksums recorded in apps/mobile/Podfile.lock. The iOS
# project is generated on every build, so the lock is kept beside the app and copied in.
# Run from the repository root after `expo prebuild --no-install`.
set -euo pipefail

lock="$PWD/apps/mobile/Podfile.lock"
cd apps/mobile/ios

if [ -f "$lock" ]; then
  cp "$lock" Podfile.lock
  pod install --deployment
  diff -u "$lock" Podfile.lock
else
  pod install
  echo '::warning::apps/mobile/Podfile.lock is not committed, so pods are not locked. Commit the one below.'
  cat Podfile.lock
fi
