#!/usr/bin/env bash
# Stepped load test of the deployed stack on this VM, in its own Compose project (pet-load, own volumes, loopback
# only), never against the demo. Run from the repository root on the VM:
#   sudo bash deploy/vm/load/run.sh                          # 50,100,200,400,800 users, 180 s each
#   sudo bash deploy/vm/load/run.sh --stages 5,10 --stage-seconds 40     # quick dry run of the pipeline
# The demo (pet-demo) is stopped for the run, so the two do not share CPUs, and started again at the end, also on
# failure. Every run starts pet-load on fresh volumes (its previous load data is deleted; the demo's never is). Results (with the fixture's tokens, so private) go to .vm-private/load/<UTC stamp>/.
# The generator (Locust) and the resource sampler run on CPU 0; every container of pet-load on the other CPUs.
set -euo pipefail
cd "$(dirname "$0")/../../.."

STAGES=50,100,200,400,800
STAGE_SECONDS=180
SPAWN_RATE=20
while [ $# -gt 0 ]; do
  case "$1" in
    --stages) STAGES=${2:-}; shift 2 ;;
    --stage-seconds) STAGE_SECONDS=${2:-}; shift 2 ;;
    --spawn-rate) SPAWN_RATE=${2:-}; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ "$STAGES" =~ ^[0-9]+(,[0-9]+)*$ ]] && [[ "$STAGE_SECONDS" =~ ^[0-9]+$ ]] && [ "$STAGE_SECONDS" -ge 40 ] \
  || { echo "--stages like 50,100,200 and --stage-seconds >= 40" >&2; exit 2; }
USERS=$(tr ',' '\n' <<<"$STAGES" | sort -n | tail -n 1)

export PROJECT=pet-load ENV_FILE=.env.load CORE_DB_PORT=55432 PET_NET_PREFIX=10.231.250 FRONTEND_BIND=127.0.0.1 \
  EXTRA_COMPOSE=deploy/vm/load/docker-compose.load.yml
. deploy/vm/lib.sh
in_repo_root
[ "$(id -u)" = 0 ] || fail "run with sudo."
NCPU=$(nproc)
[ "$NCPU" -ge 4 ] || fail "needs at least 4 vCPU, found $NCPU."
# One generator process (CPU 0) below 16 vCPU; two (CPUs 0-1) from 16 on, where one core would cap the load first.
if [ "$NCPU" -ge 16 ]; then GEN_PROCS=2; GEN_CPUS=0-1; SERVER_CPUS="2-$((NCPU - 1))"; else GEN_PROCS=1; GEN_CPUS=0; SERVER_CPUS="1-$((NCPU - 1))"; fi
GEN_PROCS=${LOAD_GEN_PROCS:-$GEN_PROCS}   # override, e.g. to try the multi-process path on a smaller VM
BASE=http://127.0.0.1:8080
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT=$PWD/.vm-private/load/$STAMP
mkdir -p "$OUT"
chmod 700 .vm-private .vm-private/load "$OUT"
LOAD_DIR=$PWD/deploy/vm/load

demo() { PROJECT=pet-demo ENV_FILE=.env.docker EXTRA_COMPOSE= compose "$@"; }
DEMO_RUNNING=$(docker ps -q --filter label=com.docker.compose.project=pet-demo | wc -l)
SAMPLER=
finish() {
  status=$?
  [ -n "$SAMPLER" ] && kill "$SAMPLER" 2>/dev/null || true
  docker rm -f pet-load-gen >/dev/null 2>&1 || true
  echo "== stopping pet-load (volumes kept)"
  compose stop >/dev/null 2>&1 || true
  if [ "$DEMO_RUNNING" -gt 0 ]; then echo "== starting the demo again"; demo start >/dev/null 2>&1 || echo "could not restart pet-demo: run deploy/vm/compose.sh start"; fi
  echo "results: $OUT"
  exit $status
}
trap finish EXIT

if [ "$DEMO_RUNNING" -gt 0 ]; then echo "== stopping the demo for the run"; demo stop >/dev/null; fi

# Fresh databases for every run, as the bridge study gave every member: a previous fixture fills the same visit
# slots and hotel nights (capacity 2 per slot, 10 rooms per night) and would make the runs incomparable. Only the
# load project's own volumes; the demo's are never touched.
[ "$PROJECT" = pet-load ] || fail "refusing to reset project $PROJECT"
if [ -n "$(docker ps -aq --filter label=com.docker.compose.project=pet-load)" ]; then
  echo "== resetting pet-load volumes (load data only)"
  compose down -v --remove-orphans > "$OUT/reset.log" 2>&1
fi

echo "== pet-load stack"
bash deploy/vm/install.sh --public-url "$BASE" --image-port 8334 --skip-docker-install > "$OUT/install.log" 2>&1 \
  || { tail -n 30 "$OUT/install.log"; fail "pet-load did not start; see $OUT/install.log"; }
grep -E '^(ok|FAIL)' "$OUT/install.log"
docker update --cpuset-cpus "$SERVER_CPUS" $(docker ps -q --filter label=com.docker.compose.project=pet-load) >/dev/null

echo "== fixture: $USERS owners through the API"
docker run --rm --network host --cpuset-cpus "$GEN_CPUS" \
  --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
  node:24-bookworm-slim node /load/fixture.mjs "$BASE" "$USERS" /out/fixture.json

docker image inspect pet-load-locust:2.44.4 >/dev/null 2>&1 || {
  echo "== building the generator image (Locust 2.44.4)"
  printf 'FROM python:3.12-slim\nRUN pip install --no-cache-dir locust==2.44.4\n' | docker build -q -t pet-load-locust:2.44.4 - >/dev/null
}

cat > "$OUT/manifest.json" <<EOF
{"stages":[$STAGES],"stage_seconds":$STAGE_SECONDS,"spawn_rate":$SPAWN_RATE,"users":$USERS,
 "generator_cpus":"$GEN_CPUS","generator_processes":$GEN_PROCS,"server_cpus":"$SERVER_CPUS","nproc":$NCPU,
 "mem_mib":$(free -m | awk '/^Mem:/{print $2}'),"docker":"$(docker version --format '{{.Server.Version}}')",
 "bundle_sha256":"$(sha256sum ~/pet-demo.tar.gz 2>/dev/null | cut -d' ' -f1 || true)",
 "workload":"PCN mix with bridge booking grid (deploy/vm/load/locustfile.py)","limits":"per-IP and per-QR limits raised (docker-compose.load.yml); per-account limits default"}
EOF

echo "== sampling resources every 5 s"
(
  while :; do
    epoch=$(date +%s.%N)
    ps=$(awk '/^cpu[0-9]/{c=substr($1,4); printf "%s\"%s\":[%s,%s,%s,%s,%s,%s,%s,%s]", (n++?",":""), c,$2,$3,$4,$5,$6,$7,$8,$9}' /proc/stat)
    ids=$(docker ps -q --filter label=com.docker.compose.project=pet-load; docker ps -q --filter name=pet-load-gen)
    stats=$(docker stats --no-stream --format '{{json .}}' $ids 2>/dev/null | paste -sd, -)
    echo "{\"epoch\":$epoch,\"proc_stat\":{$ps},\"containers\":[$stats]}"
    sleep 5
  done >> "$OUT/resources.jsonl"
) &
SAMPLER=$!
taskset -cp "$GEN_CPUS" "$SAMPLER" >/dev/null 2>&1 || true

echo "== load: stages $STAGES users, $STAGE_SECONDS s each (about $(( $(tr ',' '\n' <<<"$STAGES" | wc -l) * STAGE_SECONDS / 60 )) min)"
set +e
docker run --rm --name pet-load-gen --network host --cpuset-cpus "$GEN_CPUS" \
  --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
  -e LOAD_FIXTURE=/out/fixture.json -e LOAD_REQUESTS=/out/requests.csv -e LOAD_START_FILE=/out/start.txt \
  -e LOAD_STAGES="$STAGES" -e LOAD_STAGE_SECONDS="$STAGE_SECONDS" -e LOAD_SPAWN_RATE="$SPAWN_RATE" -e LOAD_GEN_PROCS="$GEN_PROCS" \
  pet-load-locust:2.44.4 locust -f /load/locustfile.py --headless --host "$BASE" --only-summary $([ "$GEN_PROCS" -gt 1 ] && echo --processes "$GEN_PROCS") > "$OUT/locust.log" 2>&1
echo "locust exit $? (non-zero when any request failed)" >> "$OUT/locust.log"
set -e
kill "$SAMPLER" 2>/dev/null || true; SAMPLER=

echo "== report"
python3 -I "$LOAD_DIR/analyze.py" "$OUT" | tee "$OUT/summary.txt"
