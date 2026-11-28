#!/usr/bin/env bash
# Backup of the VM demo: the three databases (pg_dump, custom format) and the medical-image bucket volume, with
# sha256 sums and the row counts of the main tables at backup time (restore-drill.sh compares against them).
#   sudo bash deploy/vm/backup.sh                     # one backup now
#   sudo bash deploy/vm/backup.sh --install-cron      # hourly at :17 (RPO <= 1 hour), keeps the last KEEP (48)
# Backups go to BACKUP_DIR (/var/backups/pet-healthcare), root only. They are on the same disk as the data, so they
# cover deletion, corruption and a bad migration, not the loss of the VM's disk; copy them off the VM for that.
set -euo pipefail
cd "$(dirname "$0")/../.."
. deploy/vm/lib.sh
in_repo_root
[ "$(id -u)" = 0 ] || fail "run with sudo."
[ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing; run deploy/vm/install.sh first."
BACKUP_DIR=${BACKUP_DIR:-/var/backups/pet-healthcare}
KEEP=${KEEP:-48}

if [ "${1:-}" = --install-cron ]; then
  printf '17 * * * * root cd %s && BACKUP_DIR=%s KEEP=%s bash deploy/vm/backup.sh >> /var/log/pet-backup.log 2>&1\n' \
    "$PWD" "$BACKUP_DIR" "$KEEP" > /etc/cron.d/pet-healthcare-backup
  chmod 644 /etc/cron.d/pet-healthcare-backup
  echo "hourly backup installed: /etc/cron.d/pet-healthcare-backup (log /var/log/pet-backup.log)"
  exit 0
fi

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DEST=$BACKUP_DIR/$STAMP
mkdir -p "$DEST"
chmod 700 "$BACKUP_DIR" "$DEST"
T0=$(date +%s)
dump() { compose exec -T "$1" pg_dump -U "$2" -d "$3" -Fc > "$DEST/$4.dump"; }
dump postgres nipopeto nipopeto core
dump clinic-postgres clinic nipopeto_clinic clinic
dump notification-postgres notification nipopeto_notification notification
# The bucket's volume, read-only, while SeaweedFS runs: a write in progress may be missing; rows point at images by
# key, and a missing object shows as an unavailable image, not as a broken record.
docker run --rm -v "${PROJECT}_phase2_blob:/data:ro" alpine:3.20 tar czf - -C /data . > "$DEST/blob.tgz"

count() { compose exec -T "$1" psql -U "$2" -d "$3" -tAc "SELECT json_object_agg(t, n) FROM (VALUES $4) v(t, n)"; }
{
  echo '{"core":'
  count postgres nipopeto nipopeto "('users',(SELECT count(*) FROM users)),('pets',(SELECT count(*) FROM pets)),('hotel_bookings',(SELECT count(*) FROM hotel_bookings)),('invoices',(SELECT count(*) FROM invoices))"
  echo ',"clinic":'
  count clinic-postgres clinic nipopeto_clinic "('appointments',(SELECT count(*) FROM appointments)),('medical_records',(SELECT count(*) FROM medical_records)),('medical_images',(SELECT count(*) FROM medical_images))"
  echo ',"notification":'
  count notification-postgres notification nipopeto_notification "('notifications',(SELECT count(*) FROM notifications))"
  echo '}'
} > "$DEST/counts.json"
( cd "$DEST" && sha256sum core.dump clinic.dump notification.dump blob.tgz counts.json > SHA256SUMS )
chmod 600 "$DEST"/*
echo "backup $DEST: $(du -sh "$DEST" | cut -f1) in $(( $(date +%s) - T0 )) s"

# Retention: the newest KEEP backups.
ls -1d "$BACKUP_DIR"/*/ 2>/dev/null | sort | head -n -"$KEEP" | xargs -r rm -rf
