#!/bin/bash
# Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
# Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
# keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.
#
# Installs (or updates) Najwa AI Plus on a Mac without macOS asking you to
# trust it in System Settings: the newest build is downloaded with curl, its
# SHA-256 checked against the release's version.json, copied to
# /Applications, and the "downloaded from the internet" mark is taken off.
#
#   curl -fsSL https://github.com/bandar-altariqi/najwa-ai-plus/releases/download/desktop-latest/Najwa-AI-Plus-install-mac.sh | bash

set -euo pipefail

RELEASE="${NAJWA_RELEASE:-https://github.com/bandar-altariqi/najwa-ai-plus/releases/download/desktop-latest}"
APPS="${NAJWA_APPS:-/Applications}"
APP_NAME="Najwa AI Plus"
TARGET="$APPS/$APP_NAME.app"

say() { printf '%s\n' "$*"; }
fail() { printf 'Najwa AI Plus was not installed: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || fail "this installer is for macOS."
case "$(uname -m)" in
  arm64) FILE="Najwa-AI-Plus-macOS-AppleSilicon.dmg" ;;
  *) FILE="Najwa-AI-Plus-macOS-Intel.dmg" ;;
esac

WORK="$(mktemp -d)"
MNT="$WORK/mnt"
# Keeps the script's own exit status: the bash that comes with macOS (3.2)
# otherwise ends with the status of cleanup's last command, so a failed
# install would look like it worked.
# And an install that stopped before the end is a failure even when bash
# says 0 (3.2 does after an unset-variable error).
INSTALLED=""
cleanup() {
  local status=$?
  hdiutil detach "$MNT" -quiet >/dev/null 2>&1 || true
  rm -rf "$WORK"
  if [ -z "$INSTALLED" ] && [ "$status" = 0 ]; then status=1; fi
  exit "$status"
}
trap cleanup EXIT

say "Finding the newest version…"
curl -fsSL "$RELEASE/version.json" -o "$WORK/version.json" || fail "couldn't reach the release page."
read_json() {
  osascript -l JavaScript -e 'function run(a) { const m = JSON.parse(a[0]); const v = a[1] === "version" ? m.version : (m.files[a[1]] || {}).sha256; return v || ""; }' "$(cat "$WORK/version.json")" "$1"
}
VERSION="$(read_json version)"
WANT="$(read_json "$FILE")"
[ -n "$WANT" ] || fail "the release has no $FILE."

say "Downloading Najwa AI Plus $VERSION ($FILE)…"
curl -fL --progress-bar "$RELEASE/$FILE" -o "$WORK/$FILE" || fail "the download failed."
GOT="$(shasum -a 256 "$WORK/$FILE" | awk '{print $1}')"
[ "$GOT" = "$WANT" ] || fail "the download doesn't match the release (SHA-256), so it wasn't installed. Try again later."

# Close it if it's open, so the new one can take its place.
if pgrep -x "$APP_NAME" >/dev/null 2>&1; then
  say "Closing Najwa AI Plus…"
  osascript -e "tell application \"$APP_NAME\" to quit" >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do pgrep -x "$APP_NAME" >/dev/null 2>&1 || break; sleep 0.5; done
fi

say "Installing in ${APPS}…"
mkdir -p "$MNT"
hdiutil attach -nobrowse -noautoopen -quiet -mountpoint "$MNT" "$WORK/$FILE" || fail "the disk image couldn't be opened."
SRC="$(ls -d "$MNT"/*.app 2>/dev/null | head -n 1)"
[ -n "$SRC" ] || fail "the disk image has no app in it."
SUDO=""
if [ ! -w "$APPS" ] || { [ -e "$TARGET" ] && [ ! -w "$TARGET" ]; }; then
  say "$APPS needs your password to change."
  SUDO="sudo"
fi
# The old app is kept until the new one is in place, then removed.
[ -e "$TARGET" ] && $SUDO mv "$TARGET" "$TARGET.old"
if $SUDO ditto "$SRC" "$TARGET"; then
  $SUDO rm -rf "$TARGET.old"
else
  $SUDO rm -rf "$TARGET"
  [ -e "$TARGET.old" ] && $SUDO mv "$TARGET.old" "$TARGET"
  fail "copying the app failed; the one you had is back."
fi
$SUDO xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true

say "Najwa AI Plus $VERSION is installed. Opening it…"
open "$TARGET"
INSTALLED=1
