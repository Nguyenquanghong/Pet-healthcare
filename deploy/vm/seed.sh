#!/usr/bin/env bash
# Demo data (tools/phase2/dev-seed.mjs) for the VM demo stack started by deploy/vm/install.sh:
#   sudo bash deploy/vm/seed.sh
# On a fresh stack it first marks the Core database (dev-seed refuses a database that already has accounts or pets),
# then seeds; a rerun adds nothing. It runs inside the image of the `migrate` job (it has node_modules and
# backend/dist) on the host network, so the database and the API are on 127.0.0.1 as dev-seed requires.
# Account names and the shared password are printed and kept in .vm-private/dev-seed/ (mode 700, not in Git).
set -euo pipefail
cd "$(dirname "$0")/../.."
. deploy/vm/lib.sh
in_repo_root
[ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing; run deploy/vm/install.sh first."
IMAGE="$PROJECT-migrate"
docker image inspect "$IMAGE" >/dev/null 2>&1 || fail "image $IMAGE is missing; run deploy/vm/install.sh first."

PW=$(env_get POSTGRES_PASSWORD)
DB_PORT=$(env_get CORE_DB_PORT); DB_PORT=${DB_PORT:-5432}
FRONTEND_PORT=$(env_get FRONTEND_PORT)
[ -n "$PW" ] && [ -n "$FRONTEND_PORT" ] || fail "POSTGRES_PASSWORD or FRONTEND_PORT missing in $ENV_FILE."
# With HTTPS, plain HTTP only redirects: seed through 443 on loopback. dev-seed requires a loopback host, and the
# certificate names the public domain, so certificate checking is off in this one container (the hop is local).
TLS_DOMAIN=$(env_get TLS_DOMAIN)
API_URL=$([ -n "$TLS_DOMAIN" ] && echo "https://127.0.0.1" || echo "http://127.0.0.1:$FRONTEND_PORT")
[[ "$PW" =~ ^[A-Za-z0-9_-]+$ ]] || fail "POSTGRES_PASSWORD is not URL-safe; seed this stack by hand (README, dev:seed)."

OUT=.vm-private/dev-seed
mkdir -p "$OUT"
chmod 700 .vm-private "$OUT"

MARKED=$(compose exec -T postgres psql -U nipopeto -d nipopeto -tAc "SELECT to_regclass('public.dev_seed_marker') IS NOT NULL")
# Passed by name (-e NAME), so the password is not on the docker command line (ps shows command lines).
export DEV_SEED_DATABASE_URL="postgresql://nipopeto:$PW@127.0.0.1:$DB_PORT/nipopeto?schema=public"
run_seed() {
  docker run --rm --network host \
    -e DEV_SEED_DATABASE_URL \
    -e DEV_SEED_API_URL="$API_URL" ${TLS_DOMAIN:+-e NODE_TLS_REJECT_UNAUTHORIZED=0} \
    ${DEV_SEED_PASSWORD:+-e DEV_SEED_PASSWORD} \
    --mount "type=bind,source=$(host_path "$PWD/tools/phase2/dev-seed.mjs"),target=/work/tools/phase2/dev-seed.mjs,readonly" \
    --mount "type=bind,source=$(host_path "$PWD/$OUT"),target=/work/test-results/dev-seed" \
    "$IMAGE" node tools/phase2/dev-seed.mjs "$@"
}
if [ "$MARKED" != t ]; then run_seed --mark; fi
run_seed
chmod -R go-rwx "$OUT"
echo "Credentials file on this machine: $PWD/$OUT/ (the /work/... path above is inside the container)"
