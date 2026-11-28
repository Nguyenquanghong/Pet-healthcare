#!/usr/bin/env bash
# docker compose for the VM demo project with the right env file and the three compose files, e.g.
#   sudo bash deploy/vm/compose.sh ps -a
#   sudo bash deploy/vm/compose.sh logs --tail 100 clinic-api
#   sudo bash deploy/vm/compose.sh stop          # keeps every volume
# Do not pass "down -v": it deletes the demo databases.
set -euo pipefail
cd "$(dirname "$0")/../.."
. deploy/vm/lib.sh
in_repo_root
[ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing; run deploy/vm/install.sh first."
for arg in "$@"; do
  case "$arg" in -v|--volumes) fail "refusing to remove volumes from the demo project." ;; esac
done
compose "$@"
