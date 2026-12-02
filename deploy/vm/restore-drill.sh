#!/usr/bin/env bash
# Restore drill: restores the newest complete backup (or BACKUP=<dir>) into isolated throwaway containers, never into
# the running demo databases or volumes. Checks the sha256 sums, that each main table's restored row count lies between
# the counts taken just before and just after the dump, and that the bucket archive reads back. Any failed check fails
# the drill (exit 1).
#   sudo bash deploy/vm/restore-drill.sh           # fast DB-only drill (container restore + counts + blob archive check)
#   sudo bash deploy/vm/restore-drill.sh --full    # full-stack drill in an isolated project (pet-restore-drill,
#                                                  # loopback only): restores 3 DBs + blob volume, runs migrate and
#                                                  # core-db-roles (verifies core_app least-privilege grants), boots the
#                                                  # full stack, serves the restored bucket, runs smoke checks, measures
#                                                  # full RTO, and cleans up. Pass SMOKE_PASSWORD (and optional
#                                                  # SMOKE_USERNAME) to also verify login, 3-service lists, and restored
#                                                  # presigned medical-image downloads.
set -euo pipefail
cd "$(dirname "$0")/../.."
. deploy/vm/lib.sh
in_repo_root
[ "$(id -u)" = 0 ] || fail "run with sudo."

MODE=fast
while [ $# -gt 0 ]; do
  case "$1" in
    --full) MODE=full; shift ;;
    -h|--help) sed -n '2,13p' deploy/vm/restore-drill.sh; exit 0 ;;
    *) fail "unknown argument: $1 (supported: --full)" ;;
  esac
done

BACKUP_DIR=${BACKUP_DIR:-/var/backups/pet-healthcare}
SRC=${BACKUP:-}
if [ -z "$SRC" ]; then
  for d in "$BACKUP_DIR"/[0-9]*Z; do [ -f "$d/SHA256SUMS" ] && SRC=$d; done   # stamps sort by time; .partial never matches
fi
SRC=${SRC%/}
[ -n "$SRC" ] && [ -f "$SRC/SHA256SUMS" ] || fail "no complete backup found in $BACKUP_DIR; run deploy/vm/backup.sh first."
echo "== drill ($MODE) on $SRC"
AGE=$(( $(date +%s) - $(stat -c %Y "$SRC/SHA256SUMS") ))
[ "$AGE" -le 7200 ] || echo "WARN newest complete backup is $((AGE / 3600)) h old: is the hourly cron running?"

FAILED=0
if ( cd "$SRC" && sha256sum -c --quiet SHA256SUMS ); then echo "ok   sha256 of every file"; else echo "FAIL sha256"; FAILED=1; fi
# More than the archive's own "./" entry: an empty volume (a wrong name makes docker create one) is not a backup.
if ENTRIES=$(tar tzf "$SRC/blob.tgz" | wc -l) && [ "$ENTRIES" -gt 1 ]; then echo "ok   image bucket archive readable ($ENTRIES entries)"
else echo "FAIL image bucket archive"; FAILED=1; fi

check_counts() { # name exec_fn...
  local name=$1 db=$2 user=$3 runner=$4; shift 4
  for table in "$@"; do
    local got range lo hi
    got=$($runner psql -U "$user" -d "$db" -tAc "SELECT count(*) FROM $table")
    range=$(python3 -I -c 'import json,sys; a=json.load(open(sys.argv[1]))[sys.argv[3]][sys.argv[4]]; b=json.load(open(sys.argv[2]))[sys.argv[3]][sys.argv[4]]; print(min(a,b), max(a,b))' \
      "$SRC/counts-before.json" "$SRC/counts-after.json" "$name" "$table")
    read -r lo hi <<<"$range"
    if [ "$got" -ge "$lo" ] && [ "$got" -le "$hi" ]; then echo "ok   $name.$table $got rows (recorded $lo..$hi)"
    else echo "FAIL $name.$table $got rows, recorded $lo..$hi"; FAILED=1; fi
  done
}

if [ "$MODE" = fast ]; then
  trap 'docker rm -f pet-restore-drill-core pet-restore-drill-clinic pet-restore-drill-notification >/dev/null 2>&1 || true' EXIT
  T0=$(date +%s)
  restore_fast() { # name db user tables...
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
    exec_fast() { docker exec "$c" "$@"; }
    check_counts "$name" "$db" "$user" exec_fast "$@"
    docker rm -f "$c" >/dev/null 2>&1 || true
  }
  restore_fast core nipopeto nipopeto branches users pets hotel_bookings invoices
  restore_fast clinic nipopeto_clinic clinic appointments medical_records medical_images
  restore_fast notification nipopeto_notification notification notifications
  SECONDS_DB=$(( $(date +%s) - T0 ))
  echo "restore of the three databases took $SECONDS_DB s (container start included)"
  [ "$FAILED" = 0 ] || fail "drill FAILED"
  echo "drill PASS"
  exit 0
fi

# ---- --full: isolated Compose stack (pet-restore-drill) on loopback ports only -------------------------------------
DRILL_PROJECT=pet-restore-drill
DRILL_ENV=.vm-private/.env.restore-drill
DRILL_TOKEN=$PWD/.vm-private/observability-$DRILL_PROJECT.token
DRILL_PREFIX=${DRILL_NET_PREFIX:-10.231.251}
DRILL_WEB_PORT=${DRILL_WEB_PORT:-18080}
DRILL_IMAGE_PORT=${DRILL_IMAGE_PORT:-18333}
DRILL_DB_PORT=${DRILL_DB_PORT:-55433}
DRILL_GRAFANA_PORT=${DRILL_GRAFANA_PORT:-13002}
DRILL_BASE="http://127.0.0.1:$DRILL_WEB_PORT"
DRILL_IMAGES="http://127.0.0.1:$DRILL_IMAGE_PORT"

[ "$DRILL_PROJECT" = pet-restore-drill ] || fail "refusing unexpected drill project $DRILL_PROJECT"
if command -v ip >/dev/null 2>&1 && ip -4 route | grep -v "br-" | grep -q "^${DRILL_PREFIX}\."; then
  fail "the drill subnet ${DRILL_PREFIX}.0/24 overlaps a route on this VM; set DRILL_NET_PREFIX."
fi

cleanup_full() {
  (cd / && docker compose -p "$DRILL_PROJECT" down -v --remove-orphans) >/dev/null 2>&1 || true
  rm -f "$DRILL_ENV" "$DRILL_TOKEN" 2>/dev/null || true
}
trap cleanup_full EXIT

# Clear any leftovers from an interrupted drill without touching pet-demo.
cleanup_full

mkdir -p .vm-private && chmod 700 .vm-private
rand_hex() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
T0=$(date +%s)

( umask 077
  PW=$(rand_hex)
  cat > "$DRILL_ENV" <<EOF
# Throwaway full restore drill env, removed automatically on exit.
POSTGRES_PASSWORD='$PW'
DATABASE_URL='postgresql://nipopeto:$PW@postgres:5432/nipopeto?schema=public'
JWT_SECRET='$(rand_hex)'
PORT=5000
CORE_DB_PORT=$DRILL_DB_PORT
PET_NET_PREFIX=$DRILL_PREFIX
FRONTEND_BIND=127.0.0.1
FRONTEND_PORT=$DRILL_WEB_PORT
BLOB_PUBLIC_PORT=$DRILL_IMAGE_PORT
GRAFANA_PORT=$DRILL_GRAFANA_PORT
CORS_ORIGIN=$DRILL_BASE
BLOB_PUBLIC_ENDPOINT=$DRILL_IMAGES
VNPAY_RETURN_URL=$DRILL_BASE/owner/billing
VNPAY_ENABLED=false
BANK_TRANSFER_DEMO=true
CORE_API_REPLICAS=1
CLINIC_API_REPLICAS=1
GRAFANA_ADMIN_PASSWORD='$(rand_hex)'
EOF
)
chmod 600 "$DRILL_ENV"

ENV_ABS=$(cd "$(dirname "$DRILL_ENV")" && pwd)/$(basename "$DRILL_ENV")
docker run --rm --user "$(id -u):$(id -g)" \
  --mount "type=bind,source=$(host_path "$PWD")/tools,target=/work/tools,readonly" \
  --mount "type=bind,source=$(host_path "$(dirname "$ENV_ABS")"),target=/env" \
  --workdir /work node:24-bookworm-slim node tools/docker/prepare-phase2.mjs "/env/$(basename "$ENV_ABS")" >/dev/null
chmod 600 "$DRILL_ENV"

export PROJECT="$DRILL_PROJECT" ENV_FILE="$DRILL_ENV" EXTRA_COMPOSE=
( umask 022; env_get OBSERVABILITY_TOKEN | tr -d '\n' > "$DRILL_TOKEN" )
[ -s "$DRILL_TOKEN" ] || fail "OBSERVABILITY_TOKEN missing in $DRILL_ENV"
env_set OBSERVABILITY_TOKEN_FILE "$DRILL_TOKEN"

echo "== starting isolated databases ($DRILL_PROJECT)"
compose up -d --wait --wait-timeout 120 postgres clinic-postgres notification-postgres >/dev/null

restore_into_drill() { # service name db user tables...
  local svc=$1 name=$2 db=$3 user=$4; shift 4
  if ! compose exec -T "$svc" pg_restore -U "$user" -d "$db" --no-owner --no-acl --exit-on-error < "$SRC/$name.dump"; then
    echo "FAIL $name: pg_restore"; FAILED=1; return
  fi
  exec_drill() { compose exec -T "$svc" "$@"; }
  check_counts "$name" "$db" "$user" exec_drill "$@"
}
restore_into_drill postgres core nipopeto nipopeto branches users pets hotel_bookings invoices
restore_into_drill clinic-postgres clinic nipopeto_clinic clinic appointments medical_records medical_images
restore_into_drill notification-postgres notification nipopeto_notification notification notifications

echo "== restoring medical-image bucket volume"
docker volume create \
  --label "com.docker.compose.project=$DRILL_PROJECT" \
  --label "com.docker.compose.volume=phase2_blob" \
  "${DRILL_PROJECT}_phase2_blob" >/dev/null
if docker run --rm -i -v "${DRILL_PROJECT}_phase2_blob:/data" alpine:3.20 tar xzf - -C /data < "$SRC/blob.tgz"; then
  echo "ok   image bucket volume extracted"
else
  echo "FAIL image bucket volume extract"; FAILED=1
fi
SECONDS_DATA=$(( $(date +%s) - T0 ))

echo "== booting full restored stack (migrate, core-db-roles, 3 services, bucket, gateway)"
if compose up -d --wait --wait-timeout 600 >/dev/null; then
  echo "ok   restored stack healthy"
else
  echo "FAIL restored stack did not become healthy"; FAILED=1
fi
SECONDS_FULL=$(( $(date +%s) - T0 ))

# Verify G4 least-privilege role core_app was recreated by core-db-roles (password works over TCP) and still refuses
# legacy clinical tables.
CORE_APP_PW=$(env_get CORE_RUNTIME_DB_PASSWORD)
if [ -n "$CORE_APP_PW" ]; then
  if PGPASSWORD="$CORE_APP_PW" compose exec -T -e PGPASSWORD postgres psql -h 127.0.0.1 -U core_app -d nipopeto -tAc "SELECT count(*) FROM users" >/dev/null 2>&1; then
    echo "ok   core_app authenticates over TCP and reads Core tables on restored DB"
  else
    echo "FAIL core_app cannot authenticate or read Core tables"; FAILED=1
  fi
  DENY_OUT=$(PGPASSWORD="$CORE_APP_PW" compose exec -T -e PGPASSWORD postgres psql -h 127.0.0.1 -U core_app -d nipopeto -tAc "SELECT count(*) FROM appointments" 2>&1 || true)
  if grep -qi "permission denied" <<<"$DENY_OUT"; then
    echo "ok   core_app refused on legacy clinical table (G4 grants intact)"
  else
    echo "FAIL core_app was not refused on appointments: $DENY_OUT"; FAILED=1
  fi
else
  echo "FAIL CORE_RUNTIME_DB_PASSWORD missing in $DRILL_ENV"; FAILED=1
fi

# Verify restored gateway, hidden paths, bucket proxy, and (when SMOKE_PASSWORD is set) staff login + 3-service lists +
# presigned medical-image round-trip & existing restored images.
SMOKE_ARGS=("$DRILL_BASE")
if [ -n "${SMOKE_PASSWORD:-}" ]; then SMOKE_ARGS+=(--image); fi
if docker run --rm --network host \
  ${SMOKE_PASSWORD:+-e SMOKE_PASSWORD} ${SMOKE_USERNAME:+-e SMOKE_USERNAME} \
  --mount "type=bind,source=$(host_path "$PWD/deploy/vm/smoke.mjs"),target=/smoke.mjs,readonly" \
  node:24-bookworm-slim node /smoke.mjs "${SMOKE_ARGS[@]}"; then
  echo "ok   smoke checks passed on restored stack"
else
  echo "FAIL smoke checks on restored stack"; FAILED=1
fi

IMG_STATUS=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$DRILL_IMAGES/medical-images/" || true)
if [ "$IMG_STATUS" = 403 ]; then
  echo "ok   restored bucket endpoint reachable via gateway ($DRILL_IMAGES/medical-images/ -> 403)"
else
  echo "FAIL restored bucket endpoint returned $IMG_STATUS (want 403)"; FAILED=1
fi

if [ -n "${SMOKE_PASSWORD:-}" ]; then
  RESTORED_ACTIVE_IMGS=$(compose exec -T clinic-postgres psql -U clinic -d nipopeto_clinic -tAc \
    "SELECT count(*) FROM medical_images WHERE storage_key IS NOT NULL AND deleted_at IS NULL" 2>/dev/null || echo 0)
  if [ "${RESTORED_ACTIVE_IMGS:-0}" -gt 0 ]; then
    SAMPLE_ROW=$(compose exec -T clinic-postgres psql -U clinic -d nipopeto_clinic -tAc \
      "SELECT id || '|' || pet_id || '|' || coalesce(sha256, '') FROM medical_images WHERE storage_key IS NOT NULL AND deleted_at IS NULL LIMIT 1")
    IFS='|' read -r SAMPLE_ID SAMPLE_PET SAMPLE_SHA256 <<<"$SAMPLE_ROW"
    if docker run --rm --network host \
      -e SMOKE_PASSWORD ${SMOKE_USERNAME:+-e SMOKE_USERNAME} \
      -e DRILL_BASE="$DRILL_BASE" -e SAMPLE_ID="$SAMPLE_ID" -e SAMPLE_PET="$SAMPLE_PET" -e SAMPLE_SHA256="$SAMPLE_SHA256" \
      node:24-bookworm-slim node -e '
        const { createHash } = require("node:crypto");
        (async () => {
          const base = process.env.DRILL_BASE;
          const login = await fetch(base + "/api/auth/admin/login", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ username: process.env.SMOKE_USERNAME || "dev_admin", password: process.env.SMOKE_PASSWORD }),
          });
          if (login.status !== 200) throw new Error("login " + login.status);
          const { token } = await login.json();
          const list = await fetch(base + "/api/medical-records/images?petId=" + encodeURIComponent(process.env.SAMPLE_PET), {
            headers: { Authorization: "Bearer " + token },
          });
          if (list.status !== 200) throw new Error("images list " + list.status);
          const item = (await list.json()).items?.find(i => i.id === process.env.SAMPLE_ID && typeof i.url === "string");
          if (!item) throw new Error("no presigned url returned for restored image " + process.env.SAMPLE_ID);
          const img = await fetch(item.url);
          const buf = Buffer.from(await img.arrayBuffer());
          if (img.status !== 200 || buf.length === 0) throw new Error("restored image fetch " + img.status + " bytes=" + buf.length);
          const gotSha = createHash("sha256").update(buf).digest("hex");
          if (process.env.SAMPLE_SHA256 && gotSha !== process.env.SAMPLE_SHA256)
            throw new Error("sha256 mismatch: got " + gotSha + " want " + process.env.SAMPLE_SHA256);
          console.log("ok   restored medical image downloaded via Valet Key (" + buf.length + " bytes, sha256 verified)");
        })().catch(err => { console.error("FAIL " + err.message); process.exit(1); });
      '; then
      :
    else
      FAILED=1
    fi
  else
    echo "ok   no active pre-existing medical images in backup to download (upload/download verified via smoke --image)"
  fi
else
  echo "note pass SMOKE_PASSWORD=<dev-seed-password> to also verify staff login, 3-service lists, and restored image downloads"
fi

echo "full restore drill timing: data restore ${SECONDS_DATA} s, full stack healthy ${SECONDS_FULL} s"
[ "$FAILED" = 0 ] || fail "full drill FAILED"
echo "full drill PASS"
