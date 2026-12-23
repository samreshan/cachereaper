#!/usr/bin/env bash
# Run the interface in a browser, without the desktop shell.
#
#   gui/dev.sh --demo             # invented data, no scan, nothing on disk is read
#   gui/dev.sh --demo 8899        # same, on another port
#   gui/dev.sh                    # scan $HOME and show the real result
#   gui/dev.sh ~/Programming 8899
#
# The real scan is written to gui/dist/snapshot.json, which lists your files, so
# it is removed again when the server stops. Ctrl-C stops the server.
#
# Useful in the address bar: ?view=map ?theme=dark ?mode=all ?root=/ ?empty
# ?slow ?scanning ?error ?stale ?update ?support ?onboarding

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SNAPSHOT="$HERE/dist/snapshot.json"
DEMO=0
if [ "${1:-}" = "--demo" ]; then
  DEMO=1
  ROOT=""
  PORT="${2:-8777}"
else
  ROOT="${1:-$HOME}"
  PORT="${2:-8777}"
fi

if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $PORT is already in use; pass a different one" >&2
  exit 1
fi

SERVER=""
cleanup() {
  [ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null
  [ "$DEMO" = 1 ] || rm -f "$SNAPSHOT"
  return 0
}
trap cleanup EXIT
trap 'exit 130' INT TERM

URL="http://127.0.0.1:${PORT}/"
if [ "$DEMO" = 0 ]; then
  if ! command -v cargo >/dev/null 2>&1; then
    echo "cargo not found; install Rust from https://rustup.rs, or use --demo" >&2
    exit 1
  fi
  echo "building scanner…"
  cargo build --release --quiet --manifest-path "$HERE/core/Cargo.toml"
  echo "scanning ${ROOT} …"
  "$HERE/core/target/release/snapshot" tree "$ROOT" "$SNAPSHOT"
  URL="${URL}?snapshot"
fi

# no-store, so an edited module is never served from the browser's cache
python3 -c '
import functools, http.server, sys
class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
    def log_message(self, *args):
        pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), functools.partial(Handler, directory=sys.argv[2])).serve_forever()
' "$PORT" "$HERE/dist" &
SERVER=$!

echo
echo "  $URL     (Ctrl-C to stop)"
echo

sleep 1
if [ -z "${NO_OPEN:-}" ] && command -v open >/dev/null 2>&1; then
  open "$URL"
fi

wait "$SERVER"
