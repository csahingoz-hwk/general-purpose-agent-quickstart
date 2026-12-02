#!/usr/bin/env bash
# Installs the Mac mini bridge daemon as a launchd USER agent (Phase 5).
#
#   ops/mac-bridge/install-gpa-bridge.sh [--owner you@example.com] [--port 8787]
#
# - Creates ~/.config/gpa-bridge (mode 700).
# - Generates ~/.config/gpa-bridge/secret with `openssl rand -hex 32` ONLY if it
#   is missing (mode 600). The secret is never printed. Copy it to Vercel as
#   MAC_BRIDGE_SECRET yourself, e.g. `pbcopy < ~/.config/gpa-bridge/secret`.
# - Writes ~/.config/gpa-bridge/owner when --owner is given (or keeps the file).
# - Copies the daemon + its shared core module to ~/.local/share/gpa-bridge so
#   the agent does not depend on a git worktree that may be removed.
# - Renders ops/mac-bridge/gpa-bridge.plist.template into
#   ~/Library/LaunchAgents/com.gpa.bridge.plist and (re)loads it.
# The daemon listens on 127.0.0.1 only. Exposing it (Tailscale Funnel or
# cloudflared) is a separate, deliberate step.
set -euo pipefail

OWNER=""
PORT="8787"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --owner) OWNER="${2:-}"; shift 2 ;;
    --port) PORT="${2:-}"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 64 ;;
  esac
done
if ! [[ "$PORT" =~ ^[0-9]{2,5}$ ]]; then
  echo "invalid --port" >&2; exit 64
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONFIG_DIR="$HOME/.config/gpa-bridge"
INSTALL_DIR="$HOME/.local/share/gpa-bridge"
LOG_DIR="$HOME/Library/Logs/gpa-bridge"
PLIST="$HOME/Library/LaunchAgents/com.gpa.bridge.plist"
NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "node not found on PATH" >&2; exit 69
fi

umask 077
mkdir -p "$CONFIG_DIR" "$LOG_DIR" "$HOME/workspaces/.scratch"
chmod 700 "$CONFIG_DIR" "$HOME/workspaces/.scratch"

if [[ ! -s "$CONFIG_DIR/secret" ]]; then
  openssl rand -hex 32 > "$CONFIG_DIR/secret"
  echo "Generated a new bridge secret at $CONFIG_DIR/secret (not shown)."
else
  echo "Keeping the existing bridge secret at $CONFIG_DIR/secret (not shown)."
fi
chmod 600 "$CONFIG_DIR/secret"

if [[ -n "$OWNER" ]]; then
  printf '%s\n' "$OWNER" > "$CONFIG_DIR/owner"
fi
if [[ ! -s "$CONFIG_DIR/owner" ]]; then
  echo "Owner email missing: re-run with --owner <APP_OWNER_EMAIL>." >&2
  exit 78
fi
chmod 600 "$CONFIG_DIR/owner"

mkdir -p "$INSTALL_DIR/bridge" "$INSTALL_DIR/lib/mac-bridge"
install -m 600 "$REPO_ROOT/bridge/mac-bridge-server.mjs" "$INSTALL_DIR/bridge/mac-bridge-server.mjs"
install -m 600 "$REPO_ROOT/lib/mac-bridge/core.mjs" "$INSTALL_DIR/lib/mac-bridge/core.mjs"

mkdir -p "$(dirname "$PLIST")"
sed -e "s#__NODE_BIN__#${NODE_BIN}#g" \
    -e "s#__INSTALL_DIR__#${INSTALL_DIR}#g" \
    -e "s#__HOME__#${HOME}#g" \
    -e "s#__PORT__#${PORT}#g" \
    -e "s#__LOG_DIR__#${LOG_DIR}#g" \
    "$REPO_ROOT/ops/mac-bridge/gpa-bridge.plist.template" > "$PLIST"
chmod 644 "$PLIST"

launchctl bootout "gui/$(id -u)/com.gpa.bridge" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl enable "gui/$(id -u)/com.gpa.bridge"

for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS "http://127.0.0.1:${PORT}/" >/dev/null 2>&1; then
    echo "gpa-bridge is up on 127.0.0.1:${PORT} (logs: $LOG_DIR)."
    exit 0
  fi
  sleep 1
done
echo "gpa-bridge did not answer on 127.0.0.1:${PORT}; see $LOG_DIR/gpa-bridge.err.log" >&2
exit 1
