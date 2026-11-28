#!/usr/bin/env bash
# Restore drill: restores the newest backup (or BACKUP=<dir>) into throwaway PostgreSQL containers, never into the
# running databases, checks the sha256 sums and compares the main tables' row counts with the ones recorded at
# backup time, and reports how long the restore took (the database part of the RTO).
#   sudo bash deploy/vm/restore-drill.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
. deploy/vm/lib.sh
in_repo_root
[ "$(id -u)" = 0 ] || fail "run with sudo."
BACKUP_DIR=${BACKUP_DIR:-/var/backups/pet-healthcare}
SRC=${BACKUP:-$(ls -1d "$BACKUP_DIR"/*/ 2>/dev/null | sort | tail -n 1)}
SRC=${SRC%/}
[ -n "$SRC" ] && [ -f "$SRC/SHA256SUMS" ] || fail "no backup found in $BACKUP_DIR; run deploy/vm/backup.sh first."
echo "== drill on $SRC"
( cd "$SRC" && sha256sum -c --quiet SHA256SUMS ) && echo "ok   sha256 of every file"

FAILED=0
T0=$(date +%s)
restore() { # name db user tables...
  local name=$1 db=$2 user=$3; shift 3
  local c=pet-restore-drill-$name
  docker rm -f "$c" >/dev/null 2>&1 || true
  docker run -d --rm --name "$c" -e POSTGRES_PASSWORD=drill -e POSTGRES_USER="$user" -e POSTGRES_DB="$db" postgres:16-alpine >/dev/null
  until docker exec "$c" pg_isready -U "$user" -d "$db" -q 2>/dev/null; do sleep 1; done
  sleep 2
  docker exec -i "$c" pg_restore -U "$user" -d "$db" --no-owner --no-acl --exit-on-error < "$SRC/$name.dump"
  for table in "$@"; do
    local got want
    got=$(docker exec "$c" psql -U "$user" -d "$db" -tAc "SELECT count(*) FROM $table")
    want=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]][sys.argv[3]])' "$SRC/counts.json" "$name" "$table")
    [ "$got" = "$want" ] && echo "ok   $name.$table $got rows" || { echo "FAIL $name.$table $got rows, backup recorded $want"; FAILED=1; }
  done
  docker rm -f "$c" >/dev/null
}
restore core nipopeto nipopeto users pets hotel_bookings invoices
restore clinic nipopeto_clinic clinic appointments medical_records medical_images
restore notification nipopeto_notification notification notifications
tar tzf "$SRC/blob.tgz" > /dev/null && echo "ok   image bucket archive readable ($(tar tzf "$SRC/blob.tgz" | wc -l) entries)"
echo "restore of the three databases took $(( $(date +%s) - T0 )) s (containers start included)"
[ "$FAILED" = 0 ] || fail "drill failed"
echo "drill PASS"
