#!/usr/bin/env bash
# Avenoris VPS metrics push.
#
# Reads four kernel files, one df line, the n8n service state and the container
# cgroup memory, posts a small JSON body to the Avenoris Worker and exits. It
# needs no daemon, database, exporter or package.
#
# Recommended: install it with deploy/vps/install-metrics.sh, which creates a
# root-only environment file and a five-minute systemd timer that survives a
# reboot. A cron entry also works:
#
#   */5 * * * * AVENORIS_METRICS_URL='https://.../api/vps/metrics?workspace=...' \
#               AVENORIS_METRICS_KEY='...' /usr/local/bin/avenoris-metrics.sh >/dev/null 2>&1
#
# The key is read from the environment and never written to a log. It needs
# only the permissions of the user that can read /proc, df and the n8n unit.
# Set N8N_CONTAINER when n8n runs in Docker; a running container is reported
# as active, without starting, stopping or restarting it.

set -eu
umask 077

URL="${AVENORIS_METRICS_URL:-}"
KEY="${AVENORIS_METRICS_KEY:-}"
N8N_SERVICE="${N8N_SERVICE:-n8n}"
N8N_CONTAINER="${N8N_CONTAINER:-}"
DRY_RUN="${AVENORIS_METRICS_DRY_RUN:-0}"

if [ -z "$URL" ] || [ -z "$KEY" ]; then
  echo "AVENORIS_METRICS_URL and AVENORIS_METRICS_KEY are required." >&2
  exit 2
fi

meminfo() {
  awk -v key="$1" '$1 == key ":" { print $2; exit }' /proc/meminfo
}

to_mb() {
  # /proc/meminfo is in kB. Integer division keeps the payload small.
  echo $(( ${1:-0} / 1024 ))
}

RAM_TOTAL_KB="$(meminfo MemTotal)"
RAM_AVAILABLE_KB="$(meminfo MemAvailable)"
SWAP_TOTAL_KB="$(meminfo SwapTotal)"
SWAP_FREE_KB="$(meminfo SwapFree)"
RAM_TOTAL_MB="$(to_mb "$RAM_TOTAL_KB")"
RAM_AVAILABLE_MB="$(to_mb "$RAM_AVAILABLE_KB")"
RAM_USED_MB=$(( RAM_TOTAL_MB - RAM_AVAILABLE_MB ))
SWAP_TOTAL_MB="$(to_mb "$SWAP_TOTAL_KB")"
SWAP_USED_MB=$(( SWAP_TOTAL_MB - $(to_mb "$SWAP_FREE_KB") ))

# CPU: two /proc/stat samples one second apart. This avoids installing sysstat
# and is accurate enough for a capacity warning.
read -r _ U1 N1 S1 I1 W1 R1 Q1 X1 _ < /proc/stat
sleep 1
read -r _ U2 N2 S2 I2 W2 R2 Q2 X2 _ < /proc/stat
IDLE1=$(( I1 + W1 ))
IDLE2=$(( I2 + W2 ))
TOTAL1=$(( U1 + N1 + S1 + I1 + W1 + R1 + Q1 + X1 ))
TOTAL2=$(( U2 + N2 + S2 + I2 + W2 + R2 + Q2 + X2 ))
DELTA_TOTAL=$(( TOTAL2 - TOTAL1 ))
DELTA_IDLE=$(( IDLE2 - IDLE1 ))
if [ "$DELTA_TOTAL" -gt 0 ]; then
  CPU_PERCENT=$(awk -v t="$DELTA_TOTAL" -v i="$DELTA_IDLE" 'BEGIN { printf "%.1f", (1 - i / t) * 100 }')
else
  CPU_PERCENT=0
fi

read -r LOAD1 LOAD5 LOAD15 _ < /proc/loadavg
CPU_CORES="$(getconf _NPROCESSORS_ONLN 2>/dev/null || nproc 2>/dev/null || echo 1)"
UPTIME_SECONDS="$(awk '{ print int($1) }' /proc/uptime)"

# df -Pm gives one line per filesystem in MB without wrapping.
DISK_LINE="$(df -Pm / | awk 'NR == 2 { print $2, $3, $4 }')"
set -- $DISK_LINE
DISK_TOTAL_MB="${1:-0}"
DISK_USED_MB="${2:-0}"
DISK_AVAILABLE_MB="${3:-0}"

N8N_RSS_MB="null"
if [ -n "$N8N_CONTAINER" ] && command -v docker >/dev/null 2>&1; then
  N8N_STATE="$(docker inspect -f '{{.State.Status}}' "$N8N_CONTAINER" 2>/dev/null || true)"
  case "$N8N_STATE" in
    running) N8N_STATE="active" ;;
    "") N8N_STATE="unknown" ;;
    *) N8N_STATE="inactive" ;;
  esac
  # Docker's .State.Pid is the container's init process (often tini, a few
  # hundred kB), not the n8n process, so /proc/<pid>/VmRSS would report a
  # misleading 0 MB. The container cgroup holds the real total. Inactive file
  # cache is subtracted the way `docker stats` does it.
  CONTAINER_ID="$(docker inspect -f '{{.Id}}' "$N8N_CONTAINER" 2>/dev/null || true)"
  if [ -n "$CONTAINER_ID" ]; then
    for CGROUP in "/sys/fs/cgroup/system.slice/docker-$CONTAINER_ID.scope" "/sys/fs/cgroup/docker/$CONTAINER_ID"; do
      [ -r "$CGROUP/memory.current" ] || continue
      CURRENT_BYTES="$(cat "$CGROUP/memory.current" 2>/dev/null || echo 0)"
      INACTIVE_BYTES="$(awk '$1 == "inactive_file" { print $2; exit }' "$CGROUP/memory.stat" 2>/dev/null || echo 0)"
      if [ "${CURRENT_BYTES:-0}" -gt 0 ] 2>/dev/null; then
        USED_BYTES=$(( CURRENT_BYTES - ${INACTIVE_BYTES:-0} ))
        # A transient cache spike can make the difference negative; report 0
        # instead of a negative number the API rejects.
        if [ "$USED_BYTES" -lt 0 ]; then USED_BYTES=0; fi
        N8N_RSS_MB=$(( USED_BYTES / 1048576 ))
      fi
      break
    done
  fi
  # A host with another cgroup layout (cgroup v1 or the cgroupfs driver) has no
  # readable path above. docker stats reports the same number the panel wants.
  if [ "$N8N_RSS_MB" = "null" ]; then
    N8N_RSS_MB="$(docker stats --no-stream --format '{{.MemUsage}}' "$N8N_CONTAINER" 2>/dev/null \
      | awk 'NR == 1 { split($1, part, /[A-Za-z]+/); unit = $1; sub(/^[0-9.]+/, "", unit);
              if (unit == "GiB") printf "%.0f", part[1] * 1024;
              else if (unit == "MiB") printf "%.0f", part[1];
              else if (unit == "KiB") printf "%.0f", part[1] / 1024;
              else if (unit == "B") printf "%.0f", part[1] / 1048576 }' || true)"
    [ -n "$N8N_RSS_MB" ] || N8N_RSS_MB="null"
  fi
else
  N8N_STATE="$(systemctl is-active "$N8N_SERVICE" 2>/dev/null || true)"
  [ -n "$N8N_STATE" ] || N8N_STATE="unknown"
  N8N_PID="$(systemctl show -p MainPID --value "$N8N_SERVICE" 2>/dev/null || echo 0)"
  if [ -n "$N8N_PID" ] && [ "$N8N_PID" != "0" ] && [ -r "/proc/$N8N_PID/status" ]; then
    RSS_KB="$(awk '$1 == "VmRSS:" { print $2; exit }' "/proc/$N8N_PID/status")"
    if [ -n "$RSS_KB" ]; then
      N8N_RSS_MB="$(to_mb "$RSS_KB")"
    fi
  fi
fi

HOST="$(hostname 2>/dev/null || echo unknown)"
BODY=$(printf '{"host":"%s","ramTotalMb":%s,"ramUsedMb":%s,"ramAvailableMb":%s,"swapTotalMb":%s,"swapUsedMb":%s,"cpuPercent":%s,"cpuCores":%s,"load1":%s,"load5":%s,"load15":%s,"diskTotalMb":%s,"diskUsedMb":%s,"diskAvailableMb":%s,"diskMount":"/","n8nService":"%s","n8nRssMb":%s,"uptimeSeconds":%s}' \
  "$HOST" "$RAM_TOTAL_MB" "$RAM_USED_MB" "$RAM_AVAILABLE_MB" \
  "$SWAP_TOTAL_MB" "$SWAP_USED_MB" "$CPU_PERCENT" "$CPU_CORES" \
  "$LOAD1" "$LOAD5" "$LOAD15" "$DISK_TOTAL_MB" "$DISK_USED_MB" "$DISK_AVAILABLE_MB" \
  "$N8N_STATE" "$N8N_RSS_MB" "$UPTIME_SECONDS")

if [ "$DRY_RUN" = "1" ]; then
  printf '%s\n' "$BODY"
  exit 0
fi

# The key goes through a short-lived, 0600 curl config instead of argv, so it
# does not appear in a process list. --fail turns a 4xx/5xx into a non-zero
# exit, so cron mail or the systemd journal shows a real error instead of a
# silent success. The response body is discarded.
CURL_CONFIG="$(mktemp "${TMPDIR:-/tmp}/avenoris-metrics-curl.XXXXXX")"
chmod 0600 "$CURL_CONFIG"
trap 'rm -f "$CURL_CONFIG"' EXIT
printf 'header = "x-avenoris-metrics-key: %s"\n' "$KEY" > "$CURL_CONFIG"
curl -fsS --max-time 10 -X POST "$URL" \
  -H 'content-type: application/json' \
  --config "$CURL_CONFIG" \
  --data-binary "$BODY" >/dev/null
