#!/usr/bin/env bash
# Avenoris VPS metrics push.
#
# Reads four kernel files and one df line, posts a small JSON body to the
# Avenoris Worker and exits. It needs no daemon, database, exporter or package.
# Run it from cron every five minutes:
#
#   */5 * * * * AVENORIS_METRICS_URL='https://.../api/vps/metrics?workspace=...' \
#               AVENORIS_METRICS_KEY='...' /usr/local/bin/avenoris-metrics.sh >/dev/null 2>&1
#
# The key is read from the environment and never written to disk or a log.
# It only needs the permissions of the user that can read /proc and /.

set -eu
umask 077

URL="${AVENORIS_METRICS_URL:-}"
KEY="${AVENORIS_METRICS_KEY:-}"
N8N_SERVICE="${N8N_SERVICE:-n8n}"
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

N8N_STATE="$(systemctl is-active "$N8N_SERVICE" 2>/dev/null || true)"
[ -n "$N8N_STATE" ] || N8N_STATE="unknown"
N8N_RSS_MB="null"
N8N_PID="$(systemctl show -p MainPID --value "$N8N_SERVICE" 2>/dev/null || echo 0)"
if [ -n "$N8N_PID" ] && [ "$N8N_PID" != "0" ] && [ -r "/proc/$N8N_PID/status" ]; then
  RSS_KB="$(awk '$1 == "VmRSS:" { print $2; exit }' "/proc/$N8N_PID/status")"
  if [ -n "$RSS_KB" ]; then
    N8N_RSS_MB="$(to_mb "$RSS_KB")"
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

# --fail turns a 4xx/5xx into a non-zero exit, so cron mail shows a real error
# rather than a silent success. The response body is discarded.
curl -fsS --max-time 10 -X POST "$URL" \
  -H 'content-type: application/json' \
  -H "x-avenoris-metrics-key: $KEY" \
  --data-binary "$BODY" >/dev/null
