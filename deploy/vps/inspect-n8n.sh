#!/usr/bin/env bash
# Read-only inspection of the Hetzner VPS before changing an n8n resource
# setting. It reads memory, CPU, disk, the n8n unit and the current n8n
# environment. It changes nothing and needs no sudo for the default unit.
#
#   bash deploy/vps/inspect-n8n.sh
#
# Set N8N_SERVICE when the unit has another name, or N8N_CONTAINER when n8n
# runs in Docker.

set -eu
N8N_SERVICE="${N8N_SERVICE:-n8n}"
N8N_CONTAINER="${N8N_CONTAINER:-}"

echo "== Host =="
hostname
uname -sr
uptime

echo
echo "== n8n version =="
if [ -n "$N8N_CONTAINER" ] && command -v docker >/dev/null 2>&1; then
  docker exec "$N8N_CONTAINER" n8n --version 2>/dev/null || true
fi
if command -v n8n >/dev/null 2>&1; then
  n8n --version 2>/dev/null || true
fi
for file in /usr/lib/node_modules/n8n/package.json /usr/local/lib/node_modules/n8n/package.json; do
  if [ -f "$file" ]; then
    echo "package: $(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$file" | head -1)"
  fi
done

echo
echo "== Memory (MB) =="
free -m

echo
echo "== CPU =="
echo "cores: $(getconf _NPROCESSORS_ONLN 2>/dev/null || nproc 2>/dev/null || echo unknown)"
echo "load:  $(cat /proc/loadavg)"

echo
echo "== Disk =="
df -h /

echo
echo "== n8n unit =="
if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files "$N8N_SERVICE.service" >/dev/null 2>&1; then
  systemctl is-active "$N8N_SERVICE" || true
  systemctl show "$N8N_SERVICE" -p MainPID -p MemoryCurrent -p MemoryMax -p CPUQuotaPerSecUSec -p Restart 2>/dev/null || true
  echo "-- environment (names only matter) --"
  systemctl show "$N8N_SERVICE" -p Environment 2>/dev/null || true
  echo "-- unit file --"
  systemctl cat "$N8N_SERVICE" 2>/dev/null | sed -n '1,80p' || true
else
  echo "No systemd unit named $N8N_SERVICE was found."
fi

echo
echo "== Docker (if used) =="
if command -v docker >/dev/null 2>&1; then
  docker ps --format '{{.Names}}  {{.Image}}  {{.Status}}' 2>/dev/null | grep -i n8n || echo "No running n8n container."
  if [ -n "$N8N_CONTAINER" ]; then
    docker inspect "$N8N_CONTAINER" --format '{{json .Config.Env}}' 2>/dev/null || true
    docker stats --no-stream "$N8N_CONTAINER" 2>/dev/null || true
  fi
else
  echo "Docker is not installed."
fi

echo
echo "== Current execution settings =="
for name in \
  N8N_CONCURRENCY_PRODUCTION_LIMIT \
  EXECUTIONS_DATA_PRUNE \
  EXECUTIONS_DATA_MAX_AGE \
  EXECUTIONS_DATA_SAVE_ON_SUCCESS \
  EXECUTIONS_DATA_SAVE_ON_ERROR \
  N8N_DEFAULT_BINARY_DATA_MODE \
  NODE_OPTIONS; do
  value="$(printenv "$name" 2>/dev/null || true)"
  echo "$name=${value:-<not in this shell>}"
done

echo
echo "Read-only inspection complete. Nothing was changed."
