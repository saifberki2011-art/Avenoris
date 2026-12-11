#!/usr/bin/env bash
# Install the Avenoris VPS metrics push as a small systemd timer.
#
#   sudo bash deploy/vps/install-metrics.sh --url '<ingest URL>'
#   bash deploy/vps/install-metrics.sh --check --url '<ingest URL>'
#
# The key is read from AVENORIS_METRICS_KEY or prompted without echo. It is
# written only to /etc/avenoris/metrics.env with mode 0600 and is never printed.
# The installer reads n8n state; it does not restart n8n or add a daemon.
#
# The ingest URL comes from Automation Center -> Server resources -> Create
# metrics key. Its ?workspace=<uuid> value is the exact owner business id. The
# same UUID is the value for N8N_SERVER_BUSINESS_ID, when the deploy n8n key is
# used.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SOURCE="$SCRIPT_DIR/avenoris-metrics.sh"
BIN="${AVENORIS_METRICS_BIN:-/usr/local/bin/avenoris-metrics.sh}"
CONFIG_DIR="${AVENORIS_METRICS_CONFIG_DIR:-/etc/avenoris}"
ENV_FILE="$CONFIG_DIR/metrics.env"
UNIT_DIR="${AVENORIS_METRICS_UNIT_DIR:-/etc/systemd/system}"
SERVICE="avenoris-metrics.service"
TIMER="avenoris-metrics.timer"
URL="${AVENORIS_METRICS_URL:-}"
KEY="${AVENORIS_METRICS_KEY:-}"
N8N_SERVICE="${N8N_SERVICE:-n8n}"
N8N_CONTAINER="${N8N_CONTAINER:-}"
CHECK_ONLY=0

usage() {
  cat <<'EOF'
Install the Avenoris VPS metrics push.

Options:
  --url <url>              Ingest URL from Automation Center -> Server resources
  --check                  Validate the URL and print the workspace UUID; no key needed
  --n8n-service <name>     systemd unit name (default: n8n)
  --n8n-container <name>   Docker container name, when n8n runs in Docker
  -h, --help               Show this help

The URL must contain ?workspace=<uuid>. A full install reads the key from
AVENORIS_METRICS_KEY or prompts without echo. The timer runs every five minutes
and is enabled at boot. No existing service, including n8n, is restarted.
EOF
}

fail() {
  printf 'error: %s\n' "$1" >&2
  exit 1
}

validate_key() {
  printf '%s' "$KEY" | grep -Eq '^[A-Za-z0-9_-]{20,256}$'
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --url)
      [ "$#" -ge 2 ] || fail "--url needs a value"
      URL="$2"
      shift 2
      ;;
    --check)
      CHECK_ONLY=1
      shift
      ;;
    --n8n-service)
      [ "$#" -ge 2 ] || fail "--n8n-service needs a value"
      N8N_SERVICE="$2"
      shift 2
      ;;
    --n8n-container)
      [ "$#" -ge 2 ] || fail "--n8n-container needs a value"
      N8N_CONTAINER="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      fail "unknown option: $1"
      ;;
  esac
done

[ -f "$SOURCE" ] || fail "avenoris-metrics.sh is not next to this installer"

if [ -z "$URL" ]; then
  if [ -t 0 ]; then
    read -r -p "Avenoris metrics URL: " URL
  else
    fail "set --url or AVENORIS_METRICS_URL"
  fi
fi

if ! printf '%s' "$URL" | grep -Eq '^https://[^[:space:]]+/api/vps/metrics[?]workspace=[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'; then
  fail "the URL must be https://<avenoris-host>/api/vps/metrics?workspace=<business-uuid>"
fi
case "$N8N_SERVICE" in
  *[!A-Za-z0-9_.@-]*) fail "the n8n service name contains an unsupported character" ;;
esac
case "$N8N_CONTAINER" in
  *[!A-Za-z0-9_.-]*) fail "the n8n container name contains an unsupported character" ;;
esac

if [ -n "$KEY" ] && ! validate_key; then
  fail "the metrics key has an unexpected shape; copy the key shown once by Avenoris"
fi
if [ "$CHECK_ONLY" = "0" ]; then
  if [ -z "$KEY" ]; then
    if [ -t 0 ]; then
      read -r -s -p "Avenoris metrics key: " KEY
      printf '\n'
    else
      fail "set AVENORIS_METRICS_KEY or run this command from a terminal"
    fi
  fi
  if ! validate_key; then
    fail "the metrics key has an unexpected shape; copy the key shown once by Avenoris"
  fi
fi

WORKSPACE="${URL##*workspace=}"

# Prefer the real Docker container when one is present. The metrics script
# maps a running container to "active" so the dashboard warning keeps its
# meaning. No container is started, stopped or restarted.
MODE="systemd"
if [ -n "$N8N_CONTAINER" ]; then
  MODE="docker"
else
  if command -v docker >/dev/null 2>&1; then
    N8N_CONTAINER="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -i -m1 n8n || true)"
  fi
  if [ -n "$N8N_CONTAINER" ]; then
    MODE="docker"
  elif command -v systemctl >/dev/null 2>&1 && systemctl cat "${N8N_SERVICE}.service" >/dev/null 2>&1; then
    MODE="systemd"
  else
    MODE="unknown"
  fi
fi
if [ "$MODE" = "docker" ] && ! command -v docker >/dev/null 2>&1; then
  fail "Docker was requested but the docker command is not installed"
fi

if [ "$CHECK_ONLY" = "1" ]; then
  printf 'configuration valid\n'
  printf 'workspace: %s\n' "$WORKSPACE"
  if [ "$MODE" = "docker" ]; then
    printf 'n8n detection: docker container %s\n' "$N8N_CONTAINER"
  elif [ "$MODE" = "systemd" ]; then
    printf 'n8n detection: systemd unit %s\n' "$N8N_SERVICE"
  else
    printf 'n8n detection: not found; the install will stop. Pass --n8n-service or --n8n-container.\n'
  fi
  printf 'N8N_SERVER_BUSINESS_ID=%s\n' "$WORKSPACE"
  printf 'No changes made.\n'
  exit 0
fi

if [ "$MODE" = "unknown" ]; then
  fail "n8n was not found. Pass --n8n-service <unit> or --n8n-container <name>, then run again."
fi

if [ "$(id -u)" -ne 0 ]; then
  fail "run this installer with sudo"
fi
command -v curl >/dev/null 2>&1 || fail "curl is required"
command -v systemctl >/dev/null 2>&1 || fail "systemd is required; use the cron example in docs/AUTOMATIONS.md instead"

install -d -m 0700 "$CONFIG_DIR"
install -m 0755 "$SOURCE" "$BIN"

TMP_ENV="$(mktemp "$CONFIG_DIR/.metrics.env.XXXXXX")"
trap 'rm -f "$TMP_ENV"' EXIT
{
  printf 'AVENORIS_METRICS_URL=%s\n' "$URL"
  printf 'AVENORIS_METRICS_KEY=%s\n' "$KEY"
  printf 'N8N_SERVICE=%s\n' "$N8N_SERVICE"
  printf 'N8N_CONTAINER=%s\n' "$N8N_CONTAINER"
} > "$TMP_ENV"
chmod 0600 "$TMP_ENV"
mv "$TMP_ENV" "$ENV_FILE"
chmod 0600 "$ENV_FILE"
trap - EXIT

TMP_SERVICE="$(mktemp "$UNIT_DIR/.avenoris-metrics.service.XXXXXX")"
trap 'rm -f "$TMP_SERVICE"' EXIT
cat > "$TMP_SERVICE" <<EOF
[Unit]
Description=Push Avenoris VPS resource metrics
Documentation=file:$BIN
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=root
EnvironmentFile=$ENV_FILE
ExecStart=$BIN
TimeoutStartSec=30
Nice=10
IOSchedulingClass=idle
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
LockPersonality=yes
EOF
chmod 0644 "$TMP_SERVICE"
mv "$TMP_SERVICE" "$UNIT_DIR/$SERVICE"
trap - EXIT

TMP_TIMER="$(mktemp "$UNIT_DIR/.avenoris-metrics.timer.XXXXXX")"
trap 'rm -f "$TMP_TIMER"' EXIT
cat > "$TMP_TIMER" <<EOF
[Unit]
Description=Run Avenoris VPS metrics every five minutes

[Timer]
OnCalendar=*:0/5
AccuracySec=30s
RandomizedDelaySec=20s
Persistent=true
Unit=$SERVICE

[Install]
WantedBy=timers.target
EOF
chmod 0644 "$TMP_TIMER"
mv "$TMP_TIMER" "$UNIT_DIR/$TIMER"
trap - EXIT

systemctl daemon-reload
systemctl enable "$TIMER" >/dev/null
systemctl restart "$TIMER"

if ! systemctl start "$SERVICE"; then
  printf '\nThe first metrics push failed. The service log follows:\n' >&2
  systemctl status "$SERVICE" --no-pager || true
  journalctl -u "$SERVICE" -n 20 --no-pager || true
  fail "fix the URL/key and run the installer again; the timer will retry every five minutes"
fi

printf 'Avenoris metrics installed.\n'
printf 'workspace: %s\n' "$WORKSPACE"
printf 'n8n: %s\n' "$MODE"
printf 'interval: every 5 minutes, enabled at boot via %s\n' "$TIMER"
printf 'first push: succeeded\n'
printf 'N8N_SERVER_BUSINESS_ID=%s\n' "$WORKSPACE"
printf 'The Avenoris Server resources panel should show Live within a minute.\n'
