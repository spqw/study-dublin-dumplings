#!/bin/bash
# ============================================================================
# Orchestrator Startup Script
#
# Starts both the main orchestrator and the beads monitor.
# Both run in the background and survive session disconnects.
#
# Usage:
#   ./start-orchestrator.sh [orchestrator-options]
#
# Options passed to orchestrator:
#   --max-hours <n>        Maximum runtime in hours
#   --approaches <n>       Number of approaches per iteration
#   --no-zulip             Disable Zulip coordination
# ============================================================================

set -e

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ORCHESTRATOR_DIR="$REPO_DIR/.orchestrator"
REPO_NAME=$(basename "$REPO_DIR")

echo "========================================="
echo "Starting Orchestrator for: $REPO_NAME"
echo "========================================="
echo ""

# Create directories
mkdir -p "$ORCHESTRATOR_DIR"

# Export Zulip config for child processes
export ZULIP_SITE="${ZULIP_SITE:-https://146.59.228.144:8443}"
export ZULIP_BOT_EMAIL="${ZULIP_BOT_EMAIL:-claude-bot@zulip.local}"
export ZULIP_BOT_API_KEY="${ZULIP_BOT_API_KEY:-4pzcV6APk3CAzgrHDyEQKbPPyo0hzjRW}"
export ZULIP_STREAM="${ZULIP_STREAM:-$REPO_NAME}"

# Load repo-specific env if exists
if [ -f "$ORCHESTRATOR_DIR/.env" ]; then
  # shellcheck disable=SC1090
  set -a
  source "$ORCHESTRATOR_DIR/.env"
  set +a
fi

# Start main orchestrator
echo "[1/2] Starting orchestrator..."
cd "$REPO_DIR"
nohup node "$ORCHESTRATOR_DIR/orchestrator.mjs" "$@" \
  > "$ORCHESTRATOR_DIR/orchestrator-bg.log" 2>&1 &
ORCH_PID=$!
echo "✅ Orchestrator started (PID: $ORCH_PID)"

# Start beads monitor
if [ -f "$ORCHESTRATOR_DIR/beads-monitor.mjs" ]; then
  echo "[2/2] Starting beads monitor..."
  nohup node "$ORCHESTRATOR_DIR/beads-monitor.mjs" \
    --repo-name "$REPO_NAME" \
    > "$ORCHESTRATOR_DIR/beads-monitor-bg.log" 2>&1 &
  MONITOR_PID=$!
  echo "✅ Beads monitor started (PID: $MONITOR_PID)"
fi

echo ""
echo "========================================="
echo "Services running:"
echo "  • Orchestrator (PID: $ORCH_PID)"
[ -n "$MONITOR_PID" ] && echo "  • Beads Monitor (PID: $MONITOR_PID)"
echo ""
echo "Logs:"
echo "  • $ORCHESTRATOR_DIR/orchestrator-bg.log"
[ -f "$ORCHESTRATOR_DIR/beads-monitor-bg.log" ] && echo "  • $ORCHESTRATOR_DIR/beads-monitor-bg.log"
echo "========================================="
