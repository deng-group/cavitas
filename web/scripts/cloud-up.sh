#!/bin/bash
# Keep cloud cavitas up (spec/desktop/cloud-link.md, "The backend and its queue"): start it when it is not running.
#
# Meant for the account's crontab, since the login node gives no root and no lingering user service:
#   @reboot      /usr/bin/flock -n /tmp/cavitas-cloud-$USER.lock <checkout>/web/scripts/cloud-up.sh
#   */5 * * * *  /usr/bin/flock -n /tmp/cavitas-cloud-$USER.lock <checkout>/web/scripts/cloud-up.sh
# It builds the service if the checkout has no build yet, and appends to ~/.cache/cavitas/cloud/<host>.log.
set -u
here=$(cd "$(dirname "$0")/.." && pwd)
host=$(hostname -s)
dir=${CAVITAS_AGENT_DIR:-$HOME/.cache/cavitas/agent}
log=$HOME/.cache/cavitas/cloud/$host.log
node=${CAVITAS_NODE:-$(command -v node || echo "$HOME/opt/node/bin/node")}
mkdir -p "$(dirname "$log")"
record=$dir/$host-cloud.json
if [ -f "$record" ]; then
  pid=$(sed -n 's/.*"pid":\([0-9]*\).*/\1/p' "$record")
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then exit 0; fi
fi
if [ ! -f "$here/dist-cloud/cavitas-cloud.mjs" ]; then
  (cd "$here" && PATH=$(dirname "$node"):$PATH pnpm -s build:cloud) >> "$log" 2>&1 || exit 1
fi
echo "$(date -Is) starting cloud cavitas from $here" >> "$log"
nohup "$node" "$here/dist-cloud/cavitas-cloud.mjs" >> "$log" 2>&1 < /dev/null &
