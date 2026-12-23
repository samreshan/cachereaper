#!/usr/bin/env bash
# Package the desktop app for distribution: universal .app + .dmg.
#
#   gui/release.sh             # ad-hoc signed, for building from source
#   gui/release.sh --signed    # Developer ID, notarized and stapled
#
# The release workflow uses the last three, so CI and a local signed build share
# one definition of "good enough to publish":
#
#   gui/release.sh --notarize FILE                  # submit a .app or .dmg, staple it
#   gui/release.sh --verify FILE...                 # gate a .app, .dmg or .app.tar.gz
#   gui/release.sh --verify-update TARBALL SIG      # check the updater signature
#
# --signed takes the certificate from the login keychain. Notarization uses a
# notarytool keychain profile, cachereaper-notary unless NOTARY_PROFILE names
# another. Set APPLE_SIGNING_IDENTITY if there is more than one Developer ID
# Application certificate. Nothing here prints or stores a secret.
#
# Tauri embeds everything under gui/dist into the executable. dev.sh writes a
# scanned snapshot.json into that same directory, so building straight after a
# dev run ships a listing of whoever's home directory was scanned last, inside
# the .dmg, to everyone who downloads it. That file is removed here rather than
# in .gitignore, because gitignore does not stop the bundler from reading it, and
# an app that has one embedded anyway is refused.
#
# This builds an app, not a release. It deliberately produces no signed update
# payload and no latest.json: that needs the updater's private key, and asking
# every source build for a key nobody but the maintainer has would defeat the
# point of building from source. Releases come from pushing a tag; see
# RELEASING.md.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONF="$HERE/src-tauri/tauri.conf.json"
APP_NAME="cachereaper.app"
PROFILE="${NOTARY_PROFILE:-cachereaper-notary}"

WORK="$(mktemp -d)"
MOUNTED=""
cleanup() {
  if [ -n "$MOUNTED" ]; then
    hdiutil detach "$MOUNTED" -quiet 2>/dev/null \
      || hdiutil detach "$MOUNTED" -force -quiet 2>/dev/null || true
  fi
  # Never recurse into a volume that refused to detach.
  if [ -z "$MOUNTED" ] || ! mount | grep -qF " on $MOUNTED "; then
    rm -rf "$WORK"
  fi
}
trap cleanup EXIT

die() { echo "error: $*" >&2; exit 1; }

usage() { sed -n '2,18p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

# mount_image FILE MODE, where MODE is -readonly or -readwrite. The mount point
# is resolved through /private because that is how `mount` spells it.
mount_image() {
  local point
  point="$(cd "$(mktemp -d "$WORK/mnt.XXXXXX")" && pwd -P)"
  hdiutil attach "$1" "$2" -nobrowse -noautoopen -quiet -mountpoint "$point"
  MOUNTED="$point"
}

unmount_image() {
  local try
  for try in 1 2 3 4 5; do
    if hdiutil detach "$MOUNTED" -quiet 2>/dev/null; then MOUNTED=""; return 0; fi
    sleep "$try"
  done
  die "could not detach $MOUNTED"
}

# ---- gates ------------------------------------------------------------------

# Asks for the "Notarized Developer ID" verdict by name. The exit status alone
# is not enough: where Gatekeeper is switched off, as it can be on a CI runner,
# spctl accepts anything at all.
assess() {
  local out
  out="$(spctl --assess --verbose=4 "$@" 2>&1)" || { echo "$out" >&2; return 1; }
  grep -qx 'source=Notarized Developer ID' <<<"$out" || { echo "$out" >&2; return 1; }
}

# The team in "Developer ID Application: Name (TEAM)". Empty when no identity
# was given, in which case any Developer ID passes.
expected_team() {
  sed -nE 's/^Developer ID Application: .*\(([A-Z0-9]{10})\)$/\1/p' <<<"${APPLE_SIGNING_IDENTITY:-}"
}

# Removing gui/dist/snapshot.json before a build is not enough on its own: a
# dev.sh run during the build writes it again, and may have taken it away by the
# end. Tauri keeps the names of the embedded files readable, so ask the app.
refuse_snapshot() {
  local app="$1" what="$2" bin
  bin="$app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw -o - "$app/Contents/Info.plist")"
  LC_ALL=C grep -qaF '/index.html' "$bin" || die "$what: cannot tell which files are embedded in it"
  if LC_ALL=C grep -qaF '/snapshot.json' "$bin"; then
    die "$what: a scanned file list (snapshot.json) is embedded in it; stop gui/dev.sh and build again"
  fi
}

verify_app() {
  local app="$1" what="$2" bin archs arch info team
  [ -d "$app" ] || die "$what: no app at $app"
  refuse_snapshot "$app" "$what"

  codesign --verify --deep --strict --verbose=2 "$app" || die "$what: signature does not verify"

  bin="$app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw -o - "$app/Contents/Info.plist")"
  archs="$(lipo -archs "$bin")"
  team="$(expected_team)"
  # A universal binary carries one signature per slice, and codesign describes
  # only the slice for this machine unless told otherwise.
  for arch in $archs; do
    info="$(codesign --display --verbose=2 --architecture "$arch" "$app" 2>&1)"
    grep -q '^Authority=Developer ID Application:' <<<"$info" \
      || die "$what ($arch): not signed with a Developer ID Application certificate"
    grep -qE '^CodeDirectory .*flags=0x[0-9a-f]+\([^)]*runtime[^)]*\)' <<<"$info" \
      || die "$what ($arch): hardened runtime is off"
    if [ -n "$team" ]; then
      grep -qx "TeamIdentifier=$team" <<<"$info" || die "$what ($arch): signed by another team"
    fi
  done

  xcrun stapler validate "$app" || die "$what: no notarization ticket stapled"
  assess --type execute "$app" || die "$what: Gatekeeper does not accept it as notarized"
  echo "  ok  $what ($archs)"
}

verify_dmg() {
  local dmg="$1"
  codesign --verify --strict --verbose=2 "$dmg" || die "dmg: signature does not verify"
  xcrun stapler validate "$dmg" || die "dmg: no notarization ticket stapled"
  assess --type open --context context:primary-signature "$dmg" \
    || die "dmg: Gatekeeper does not accept it as notarized"
  echo "  ok  dmg"
  mount_image "$dmg" -readonly
  verify_app "$MOUNTED/$APP_NAME" "app inside the dmg"
  unmount_image
}

verify_tarball() {
  local dir
  dir="$(mktemp -d "$WORK/tar.XXXXXX")"
  tar -xzf "$1" -C "$dir"
  verify_app "$dir/$APP_NAME" "app inside the update payload"
  rm -rf "$dir"
}

verify() {
  local file
  [ $# -gt 0 ] || die "--verify needs at least one file"
  for file in "$@"; do
    case "$file" in
      *.app|*.app/)     verify_app "${file%/}" "app" ;;
      *.dmg)            verify_dmg "$file" ;;
      *.app.tar.gz)     verify_tarball "$file" ;;
      *)                die "do not know how to verify $file" ;;
    esac
  done
}

# Checks the payload, as it will be published, against the public key compiled
# into the app. This is what proves the updater signature was made after the
# ticket was stapled, and it catches a mismatched key pair, which the Tauri CLI
# only warns about.
verify_update() {
  [ $# -eq 2 ] || die "--verify-update needs a tarball and its .sig"
  command -v node >/dev/null 2>&1 || die "node not found, needed to check the updater signature"
  node - "$CONF" "$1" "$2" <<'JS'
const fs = require("node:fs"), crypto = require("node:crypto");
const [conf, payload, sigFile] = process.argv.slice(2);
const unwrap = (b64) => Buffer.from(
  Buffer.from(b64.trim(), "base64").toString("utf8").split("\n")[1], "base64");
const fail = (why) => { console.error("error: updater signature: " + why); process.exit(1); };

// minisign: algorithm (2 bytes), key id (8), then the key (32) or signature (64)
const pub = unwrap(JSON.parse(fs.readFileSync(conf, "utf8")).plugins.updater.pubkey);
const sig = unwrap(fs.readFileSync(sigFile, "utf8"));
if (pub.length !== 42 || sig.length !== 74) fail("unexpected format");
if (!pub.subarray(2, 10).equals(sig.subarray(2, 10)))
  fail("made with a key that is not the partner of plugins.updater.pubkey");
if (sig.toString("latin1", 0, 2) !== "ED") fail("not a prehashed signature");

const digest = crypto.createHash("blake2b512").update(fs.readFileSync(payload)).digest();
const key = crypto.createPublicKey({
  key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), pub.subarray(10)]),
  format: "der", type: "spki",
});
if (!crypto.verify(null, digest, key, sig.subarray(10))) fail("does not match the payload");
console.log("  ok  updater signature");
JS
}

# ---- notarization -----------------------------------------------------------

# CI passes an App Store Connect API key; locally it is a keychain profile.
NOTARY_AUTH=()
notary_auth() {
  if [ -n "${APPLE_API_KEY:-}" ] && [ -n "${APPLE_API_ISSUER:-}" ] && [ -n "${APPLE_API_KEY_PATH:-}" ]; then
    NOTARY_AUTH=(--key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER")
  else
    NOTARY_AUTH=(--keychain-profile "$PROFILE")
  fi
}

check_profile() {
  local out
  if out="$(xcrun notarytool history --keychain-profile "$PROFILE" 2>&1)"; then return 0; fi
  if grep -qi 'no keychain password item found' <<<"$out"; then
    cat >&2 <<MSG
error: there is no notarytool keychain profile called "$PROFILE".

Create it once. Leave --password off so that notarytool asks for the
app-specific password (from account.apple.com) without showing it:

    xcrun notarytool store-credentials "$PROFILE" \\
      --apple-id "YOUR_APPLE_ID" --team-id "$(expected_team)"

Then run this again. RELEASING.md has the details.
MSG
  else
    echo "$out" >&2
    echo "error: Apple's notary service did not accept the profile \"$PROFILE\"." >&2
  fi
  exit 1
}

notarize() {
  local target="$1" upload="$1" reply id status
  if [ -d "$target" ]; then
    upload="$WORK/$(basename "$target").zip"
    ditto -c -k --keepParent --sequesterRsrc "$target" "$upload"
  fi
  notary_auth
  echo "notarizing $(basename "$target"); this usually takes a few minutes"
  reply="$WORK/notary.json"
  # A rejected submission has not always meant a failing exit status, so the
  # verdict is read from the reply.
  xcrun notarytool submit "$upload" "${NOTARY_AUTH[@]}" --wait --timeout 60m \
    --output-format json > "$reply" || true
  id="$(plutil -extract id raw -o - "$reply" 2>/dev/null || true)"
  status="$(plutil -extract status raw -o - "$reply" 2>/dev/null || true)"
  if [ "$status" != "Accepted" ]; then
    [ -z "$id" ] || xcrun notarytool log "$id" "${NOTARY_AUTH[@]}" >&2 || true
    die "notarization of $(basename "$target") ended as: ${status:-no reply}"
  fi
  xcrun stapler staple "$target"
}

# ---- build ------------------------------------------------------------------

find_identity() {
  [ -z "${APPLE_SIGNING_IDENTITY:-}" ] || return 0
  local found
  found="$(security find-identity -v -p codesigning \
    | sed -nE 's/^.*"(Developer ID Application: .*)"$/\1/p' | sort -u)"
  [ -n "$found" ] || die "no Developer ID Application certificate in the keychain; see RELEASING.md"
  [ "$(wc -l <<<"$found")" -eq 1 ] \
    || die "more than one Developer ID Application certificate; set APPLE_SIGNING_IDENTITY to the one to use"
  APPLE_SIGNING_IDENTITY="$found"
}

# Tauri lays out the .dmg before the app has a ticket, so the copy inside it is
# opened up, stapled in place, and packed again with the window layout intact.
staple_inside_dmg() {
  local dmg="$1"
  hdiutil convert "$dmg" -format UDRW -quiet -o "$WORK/rw.dmg"
  mount_image "$WORK/rw.dmg" -readwrite
  xcrun stapler staple "$MOUNTED/$APP_NAME"
  unmount_image
  hdiutil convert "$WORK/rw.dmg" -format UDZO -imagekey zlib-level=9 -quiet -ov -o "$dmg"
  rm -f "$WORK/rw.dmg"
  codesign --force --timestamp --sign "$APPLE_SIGNING_IDENTITY" "$dmg"
}

build() {
  local signed="$1" out target volume app dmg

  command -v cargo >/dev/null 2>&1 || die "cargo not found; install Rust from https://rustup.rs"
  cargo tauri --version >/dev/null 2>&1 \
    || die "tauri-cli not found; cargo install tauri-cli --version '^2'"

  # Tauri picks these up from the environment. An ad-hoc build must not sign
  # because of a stray export, and a signed one takes its certificate from the
  # keychain and is notarized below, where the keychain profile can be used.
  unset APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_ID APPLE_PASSWORD \
    APPLE_TEAM_ID APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH
  if [ "$signed" = yes ]; then
    find_identity
    export APPLE_SIGNING_IDENTITY
    check_profile
  else
    unset APPLE_SIGNING_IDENTITY
  fi

  if [ -f "$HERE/dist/snapshot.json" ]; then
    echo "removing the dev snapshot so it is not bundled"
    rm -f "$HERE/dist/snapshot.json"
  fi

  for target in aarch64-apple-darwin x86_64-apple-darwin; do
    rustup target list --installed 2>/dev/null | grep -qx "$target" \
      || die "missing rust target $target; rustup target add $target"
  done

  out="$HERE/src-tauri/target/universal-apple-darwin/release/bundle"

  # bundle_dmg.sh builds a read-write image, mounts it, arranges the window and
  # converts it. A run that dies anywhere in the middle, or is interrupted,
  # leaves the volume mounted and the scratch image behind, and every build after
  # that fails on the leftovers rather than on anything wrong with the build. It
  # does not clean up after itself, so do it here before starting.
  for volume in $(hdiutil info | grep -o '/Volumes/dmg\.[A-Za-z0-9]*' | sort -u); do
    echo "detaching a leftover build volume: $volume"
    hdiutil detach "$volume" -force -quiet 2>/dev/null || true
  done
  rm -f "$out"/macos/rw.*.dmg "$out"/dmg/*.dmg

  (cd "$HERE" && cargo tauri build --target universal-apple-darwin --bundles app,dmg --config "$CONF")

  app="$out/macos/$APP_NAME"
  dmg="$(find "$out/dmg" -maxdepth 1 -name '*.dmg' | head -1)"
  [ -n "$dmg" ] || die "the build produced no .dmg"
  refuse_snapshot "$app" "app"

  if [ "$signed" = yes ]; then
    notarize "$app"
    staple_inside_dmg "$dmg"
    notarize "$dmg"
    verify "$app" "$dmg"
  fi

  echo
  echo "  app: $app"
  echo "  dmg: $dmg"
  echo
  if [ "$signed" = yes ]; then
    echo "  Signed with Developer ID, notarized and stapled."
  else
    echo "  Ad-hoc signed, not notarized. It opens normally on this Mac. A copy that"
    echo "  was downloaded or sent somewhere else is blocked by Gatekeeper; use"
    echo "  gui/release.sh --signed for a build to hand out."
  fi
}

[ "$(uname -s)" = "Darwin" ] || [ "${1:-}" = "--verify-update" ] || die "this script needs macOS"

case "${1:-}" in
  "")              build no ;;
  --signed)        [ $# -eq 1 ] || die "--signed takes no arguments"; build yes ;;
  --notarize)      [ $# -eq 2 ] || die "--notarize needs one .app or .dmg"; notarize "$2" ;;
  --verify)        shift; verify "$@" ;;
  --verify-update) shift; verify_update "$@" ;;
  -h|--help)       usage ;;
  *)               usage >&2; exit 2 ;;
esac
