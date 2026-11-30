#!/usr/bin/env bash
# Restore drill: restores the newest complete backup (or BACKUP=<dir>) into throwaway PostgreSQL containers, never
# into the running databases. Checks the sha256 sums, that each main table's restored row count lies between the
# counts taken just before and just after the dump, and that the bucket archive reads back; reports how long the
# database restores took. Any failed check fails the drill (exit 1).
# What it does not prove: the runtime roles and grants (core_app, created by the core-db-roles job) are skipped
# (--no-owner --no-acl), the bucket is only read back, not served again, and the stack is not restarted on the
# restored data. It measures the database part of the recovery time, not the whole RTO.
#   sudo bash deploy/vm/restore-drill.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
. deploy/vm/lib.sh
in_repo_root
[ "$(id -u)" = 0 ] || fail "run with sudo."
BACKUP_DIR=${BACKUP_DIR:-/var/backups/pet-healthcare}
SRC=${BACKUP:-}
if [ -z "$SRC" ]; then
  for d in "$BACKUP_DIR"/[0-9]*Z; do [ -f "$d/SHA256SUMS" ] && SRC=$d; done   # stamps sort by time; .partial never matches
fi
SRC=${SRC%/}
[ -n "$SRC" ] && [ -f "$SRC/SHA256SUMS" ] || fail "no complete backup found in $BACKUP_DIR; run deploy/vm/backup.sh first."
echo "== drill on $SRC"
AGE=$(( $(date +%s) - $(stat -c %Y "$SRC/SHA256SUMS") ))
[ "$AGE" -le 7200 ] || echo "WARN newest complete backup is $((AGE / 3600)) h old: is the hourly cron running?"
trap 'docker rm -f pet-restore-drill-core pet-restore-drill-clinic pet-restore-drill-notification >/dev/null 2>&1 || true' EXIT
FAILED=0
if ( cd "$SRC" && sha256sum -c --quiet SHA256SUMS ); then echo "ok   sha256 of every file"; else echo "FAIL sha256"; FAILED=1; fi

T0=$(date +%s)
restore() { # name db user tables...
  local name=$1 db=$2 user=$3; shift 3
  local c=pet-restore-drill-$name waited=0
  docker rm -f "$c" >/dev/null 2>&1 || true
  docker run -d --rm --name "$c" -e POSTGRES_PASSWORD=drill -e POSTGRES_USER="$user" -e POSTGRES_DB="$db" postgres:16-alpine >/dev/null
  # Over TCP: the image's init phase listens on the socket only, so this waits for the final server.
  until docker exec "$c" pg_isready -h 127.0.0.1 -U "$user" -d "$db" -q 2>/dev/null; do
    sleep 1; waited=$((waited + 1)); [ "$waited" -lt 90 ] || { docker rm -f "$c" >/dev/null 2>&1 || true; echo "FAIL $name: server not ready in 90 s"; FAILED=1; return; }
  done
  if ! docker exec -i "$c" pg_restore -U "$user" -d "$db" --no-owner --no-acl --exit-on-error < "$SRC/$name.dump"; then
    echo "FAIL $name: pg_restore"; FAILED=1; docker rm -f "$c" >/dev/null 2>&1 || true; return
  fi
  for table in "$@"; do
    local got range
    got=$(docker exec "$c" psql -U "$user" -d "$db" -tAc "SELECT count(*) FROM $table")
    range=$(python3 -I -c 'import json,sys; a=json.load(open(sys.argv[1]))[sys.argv[3]][sys.argv[4]]; b=json.load(open(sys.argv[2]))[sys.argv[3]][sys.argv[4]]; print(min(a,b), max(a,b))' \
      "$SRC/counts-before.json" "$SRC/counts-after.json" "$name" "$table")
    read -r lo hi <<<"$range"
    if [ "$got" -ge "$lo" ] && [ "$got" -le "$hi" ]; then echo "ok   $name.$table $got rows (recorded $lo..$hi)"
    else echo "FAIL $name.$table $got rows, recorded $lo..$hi"; FAILED=1; fi
  done
  docker rm -f "$c" >/dev/null 2>&1 || true
}
restore core nipopeto nipopeto branches users pets hotel_bookings invoices
restore clinic nipopeto_clinic clinic appointments medical_records medical_images
restore notification nipopeto_notification notification notifications
SECONDS_DB=$(( $(date +%s) - T0 ))
# More than the archive's own "./" entry: an empty volume (a wrong name makes docker create one) is not a backup.
if ENTRIES=$(tar tzf "$SRC/blob.tgz" | wc -l) && [ "$ENTRIES" -gt 1 ]; then echo "ok   image bucket archive readable ($ENTRIES entries)"
else echo "FAIL image bucket archive"; FAILED=1; fi
echo "restore of the three databases took $SECONDS_DB s (container start included)"
[ "$FAILED" = 0 ] || fail "drill FAILED"
echo "drill PASS"
