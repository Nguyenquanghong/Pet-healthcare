#!/usr/bin/env bash
# Backup of the VM demo: the three databases (pg_dump, custom format) and the medical-image bucket volume, with
# sha256 sums and the row counts of the main tables taken just before and just after the dumps (restore-drill.sh
# accepts a restored count inside that range, so writes during the backup do not fail the drill).
#   sudo bash deploy/vm/backup.sh                     # one backup now
#   sudo bash deploy/vm/backup.sh --install-cron      # hourly at :17 (RPO <= 1 hour), keeps the last KEEP (48)
# A backup is written to <stamp>.partial and renamed only when complete; only complete backups (with SHA256SUMS)
# count for retention, the drill and pull-backups.sh. Backups go to BACKUP_DIR (/var/backups/pet-healthcare), root
# only. They are on the same disk as the data: copy them off the VM with pull-backups.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
. deploy/vm/lib.sh
in_repo_root
[ "$(id -u)" = 0 ] || fail "run with sudo."
[ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing; run deploy/vm/install.sh first."
BACKUP_DIR=${BACKUP_DIR:-/var/backups/pet-healthcare}
KEEP=${KEEP:-48}
[[ "$KEEP" =~ ^[1-9][0-9]*$ ]] || fail "KEEP must be a whole number >= 1 (got '$KEEP')."

if [ "${1:-}" = --install-cron ]; then
  # The same project and env file as this run, the path quoted, a full PATH (cron's lacks /snap/bin).
  cron_safe "$PWD" "$PROJECT" "$ENV_FILE" "$BACKUP_DIR" "$KEEP"
  { echo "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"
    printf "17 * * * * root cd '%s' && PROJECT='%s' ENV_FILE='%s' BACKUP_DIR='%s' KEEP='%s' bash deploy/vm/backup.sh >> /var/log/pet-backup.log 2>&1\n" \
      "$PWD" "$PROJECT" "$ENV_FILE" "$BACKUP_DIR" "$KEEP"; } > /etc/cron.d/pet-healthcare-backup
  chmod 644 /etc/cron.d/pet-healthcare-backup
  echo "hourly backup installed: /etc/cron.d/pet-healthcare-backup (log /var/log/pet-backup.log)"
  exit 0
fi

# One backup at a time; skip (not fail) while the demo is stopped, e.g. during a load run.
exec 9> /var/lock/pet-healthcare-backup.lock
flock -n 9 || { echo "$(date -u +%FT%TZ) skip: another backup is running"; exit 0; }
# A broken Docker or Compose setup is an error (cron logs it); a stopped database is a deliberate skip.
RUNNING=$(compose ps --status running --services) || fail "docker compose ps failed for $PROJECT"
for service in postgres clinic-postgres notification-postgres; do
  grep -qx "$service" <<<"$RUNNING" || { echo "$(date -u +%FT%TZ) skip: $service of $PROJECT is not running"; exit 0; }
done

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
rm -rf "$BACKUP_DIR"/*.partial   # leftovers of an interrupted run (the lock guarantees none is in progress)
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DEST=$BACKUP_DIR/$STAMP
WORK=$DEST.partial
mkdir -m 700 "$WORK"
T0=$(date +%s)

count() { compose exec -T "$1" psql -U "$2" -d "$3" -tAc "SELECT json_object_agg(t, n) FROM (VALUES $4) v(t, n)"; }
counts() {
  echo '{"core":'
  count postgres nipopeto nipopeto "('branches',(SELECT count(*) FROM branches)),('users',(SELECT count(*) FROM users)),('pets',(SELECT count(*) FROM pets)),('hotel_bookings',(SELECT count(*) FROM hotel_bookings)),('invoices',(SELECT count(*) FROM invoices))"
  echo ',"clinic":'
  count clinic-postgres clinic nipopeto_clinic "('appointments',(SELECT count(*) FROM appointments)),('medical_records',(SELECT count(*) FROM medical_records)),('medical_images',(SELECT count(*) FROM medical_images))"
  echo ',"notification":'
  count notification-postgres notification nipopeto_notification "('notifications',(SELECT count(*) FROM notifications))"
  echo '}'
}
counts > "$WORK/counts-before.json"
dump() { compose exec -T "$1" pg_dump -U "$2" -d "$3" -Fc > "$WORK/$4.dump"; }
dump postgres nipopeto nipopeto core
dump clinic-postgres clinic nipopeto_clinic clinic
dump notification-postgres notification nipopeto_notification notification
# The bucket's volume, read-only, while SeaweedFS runs: a write in progress may be missing; rows point at images by
# key, and a missing object shows as an unavailable image, not as a broken record.
docker run --rm -v "${PROJECT}_phase2_blob:/data:ro" alpine:3.20 tar czf - -C /data . > "$WORK/blob.tgz"
counts > "$WORK/counts-after.json"
chmod 600 "$WORK"/*
( cd "$WORK" && sha256sum core.dump clinic.dump notification.dump blob.tgz counts-before.json counts-after.json > SHA256SUMS && chmod 600 SHA256SUMS )
sync
mv "$WORK" "$DEST"
echo "$(date -u +%FT%TZ) backup $DEST: $(du -sh "$DEST" | cut -f1) in $(( $(date +%s) - T0 )) s"

# Retention: keep the newest KEEP complete backups (names are UTC stamps, so they sort by time).
COMPLETE=()
for d in "$BACKUP_DIR"/[0-9]*Z; do [ -f "$d/SHA256SUMS" ] && COMPLETE+=("$d"); done
if [ "${#COMPLETE[@]}" -gt "$KEEP" ]; then
  for d in "${COMPLETE[@]:0:${#COMPLETE[@]}-KEEP}"; do rm -rf "$d"; done
fi
exit 0
