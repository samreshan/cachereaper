#!/usr/bin/env bash
# Install the cachereaper desktop app into /Applications.
#
#   ./install.sh                 # latest release
#   ./install.sh v2.1.0          # a specific tag
#   DEST=~/Applications ./install.sh
#
# For the first install. After that the app updates itself.
#
# From 3.0 the app is signed with an Apple Developer ID and notarized. This
# script checks both, and that the signature is cachereaper's own, before
# anything reaches /Applications. If a check fails it stops and leaves the copy
# you already have alone. It does not touch the quarantine flag.
#
# Releases before 3.0 were signed ad-hoc, so there is no publisher to check and
# Gatekeeper blocks a quarantined copy. For those versions only, the script says
# so and clears the quarantine flag on the one app it installed.

set -euo pipefail

REPO="samreshan/cachereaper"
TEAM="AUH83H2T7V"
TAG="${1:-latest}"
DEST="${DEST:-/Applications}"
APP="cachereaper.app"
ASSET="cachereaper-macos-universal.dmg"

die() { echo "error: $*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || die "macOS only. The CLI works everywhere: see the README"
command -v curl >/dev/null || die "curl not found"

if [ "$TAG" = "latest" ]; then
  # Resolved to a real tag first, so the version checked below is the version
  # downloaded even if a release is published in between.
  TAG="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest")"
  TAG="${TAG##*/}"
fi
case "$TAG" in v*) ;; *) TAG="v$TAG" ;; esac
VERSION="${TAG#v}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.+-][0-9A-Za-z.+-]+)?$ ]] || die "not a release tag: $TAG"
MAJOR="${VERSION%%.*}"
URL="https://github.com/$REPO/releases/download/$TAG"

TMP="$(mktemp -d)"
MNT="$TMP/mnt"
STAGED=""
cleanup() {
  hdiutil detach "$MNT" -quiet 2>/dev/null || true
  [ -z "$STAGED" ] || rm -rf "$STAGED"
  # rmdir, not rm -rf, on the mount point: it only succeeds once it is empty.
  if [ ! -d "$MNT" ] || rmdir "$MNT" 2>/dev/null; then rm -rf "$TMP"; fi
}
trap cleanup EXIT

echo "downloading cachereaper $VERSION"
# 1.2 and earlier put the version in the file name.
if ! curl -fL --progress-bar -o "$TMP/$ASSET" "$URL/$ASSET"; then
  OLD="cachereaper_${VERSION}_universal.dmg"
  echo "trying the older file name, $OLD"
  curl -fL --progress-bar -o "$TMP/$ASSET" "$URL/$OLD" || die "no macOS download for $TAG"
fi

mkdir -p "$MNT"
hdiutil attach "$TMP/$ASSET" -readonly -nobrowse -noautoopen -quiet -mountpoint "$MNT"
[ -d "$MNT/$APP" ] || die "no $APP inside the disk image"

echo "checking the signature"
if [ "$MAJOR" -ge 3 ]; then
  codesign --verify --deep --strict "$MNT/$APP" || die "the signature does not verify. Nothing was installed"
  INFO="$(codesign --display --verbose=2 "$MNT/$APP" 2>&1)"
  if ! grep -q '^Authority=Developer ID Application:' <<<"$INFO" \
     || ! grep -qx "TeamIdentifier=$TEAM" <<<"$INFO"; then
    die "this app is not signed by cachereaper's developer. Nothing was installed"
  fi
  # The verdict is matched by name because spctl accepts everything on a Mac
  # where Gatekeeper is switched off.
  VERDICT="$(spctl --assess --type execute --verbose=4 "$MNT/$APP" 2>&1)" || true
  if ! grep -qx 'source=Notarized Developer ID' <<<"$VERDICT"; then
    echo "$VERDICT" >&2
    die "macOS does not accept this app as notarized. Nothing was installed"
  fi
  echo "signed with Developer ID and notarized by Apple"
else
  echo "cachereaper $VERSION is from before 3.0 and is not notarized, so macOS cannot"
  echo "confirm who made it. Its quarantine flag will be cleared so that it can open."
fi

# Copied next to the destination first, so a failed copy never costs you the
# version that was already there.
mkdir -p "$DEST"
STAGED="$(mktemp -d "$DEST/.cachereaper-install.XXXXXX")"
echo "copying to $DEST"
ditto "$MNT/$APP" "$STAGED/$APP"
if [ "$MAJOR" -ge 3 ]; then
  codesign --verify --deep --strict "$STAGED/$APP" || die "the copy does not verify. Nothing was replaced"
else
  xattr -dr com.apple.quarantine "$STAGED/$APP" 2>/dev/null || true
fi

if [ -e "$DEST/$APP" ]; then
  echo "replacing the copy already in $DEST"
  mv "$DEST/$APP" "$STAGED/previous.app"
fi
if ! mv "$STAGED/$APP" "$DEST/$APP"; then
  [ ! -e "$STAGED/previous.app" ] || mv "$STAGED/previous.app" "$DEST/$APP"
  die "could not move the app into $DEST"
fi

echo
echo "  installed $DEST/$APP ($VERSION)"
echo "  open it from Launchpad, or: open '$DEST/$APP'"
