#!/usr/bin/env bash
# Stepped load test of the deployed stack on this VM, in its own Compose project (pet-load, own volumes, loopback
# only), never against the demo. Run from the repository root on the VM:
#   sudo bash deploy/vm/load/run.sh                          # 50,100,200,400,800 users, 180 s each
#   sudo bash deploy/vm/load/run.sh --stages 5,10 --stage-seconds 40     # quick dry run of the pipeline
#   sudo bash deploy/vm/load/run.sh --scenario tet           # Tết hotel rush (incl. multi-night overlaps): tet-rush.mjs
#   sudo bash deploy/vm/load/run.sh --scenario vaccine       # free rabies vaccination day: Clinic slots (vaccine-rush.mjs)
#   sudo bash deploy/vm/load/run.sh --scenario failover      # peak (2 Core): stop 1 Core replica mid-load, measure recovery
#   sudo bash deploy/vm/load/run.sh --scenario multi         # two branches at once (multi-branch-rush.mjs, MB_* env)
#   sudo bash deploy/vm/load/run.sh --scenario capacity-race # live capacity changes vs bookings/cancels/reschedules (CAP_* env)
#                                                            # then database invariants checked with SQL (TET_* env)
#   sudo LOAD_BRANCHES=4 bash deploy/vm/load/run.sh --stages 800  # the same users spread over main, cn2..cn4
#   sudo VAX_BRANCHES=4 bash deploy/vm/load/run.sh --scenario vaccine   # the same rush spread over 4 branches
#   sudo bash deploy/vm/load/run.sh --scenario hotspot       # a rush at main: is cn2 slowed? (branch-hotspot.mjs, HOT_* env)
#   sudo bash deploy/vm/load/run.sh --scenario spillover     # main full: refused owners booked at cn2 (branch-spillover.mjs, SPILL_* env)
#   sudo bash deploy/vm/load/run.sh --route clinic-direct --clinic 3   # A/B of the Core hop: Clinic's prefixes go from the
#                                                            # gateway straight to the Clinic balancer (frontend.clinic-direct.conf.template);
#                                                            # --clinic N (1-4) sets the Clinic instances, Core stays at --size
#   sudo LOCAL_READ_AUTH=1 bash deploy/vm/load/run.sh --route clinic-direct   # Clinic decides reads from its directory
#                                                            # replica (CLINIC_LOCAL_READ_AUTH, ADR-P18; code that has it)
# The demo (pet-demo) is stopped for the run, so the two do not share CPUs, and started again at the end, also on
# failure. Every run starts pet-load on fresh volumes (its previous load data is deleted; the demo's never is). Results (with the fixture's tokens, so private) go to .vm-private/load/<UTC stamp>/.
# The generator (Locust) and the resource sampler run on CPU 0; every container of pet-load on the other CPUs.
set -euo pipefail
cd "$(dirname "$0")/../../.."

STAGES=50,100,200,400,800
STAGE_SECONDS=180
SPAWN_RATE=20
SCENARIO=steps
SIZE=peak
SERVER_CPUS_ARG=
ARCH=split
FAULT=none
ROUTE=core
CLINIC_N=
while [ $# -gt 0 ]; do
  case "$1" in
    --scenario) SCENARIO=${2:-}; shift 2 ;;
    --arch) ARCH=${2:-}; shift 2 ;;
    --route) ROUTE=${2:-}; shift 2 ;;
    --clinic) CLINIC_N=${2:-}; shift 2 ;;
    --fault) FAULT=${2:-}; shift 2 ;;
    --size) SIZE=${2:-}; shift 2 ;;
    --server-cpus) SERVER_CPUS_ARG=${2:-}; shift 2 ;;
    --stages) STAGES=${2:-}; shift 2 ;;
    --stage-seconds) STAGE_SECONDS=${2:-}; shift 2 ;;
    --spawn-rate) SPAWN_RATE=${2:-}; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ "$STAGES" =~ ^[0-9]+(,[0-9]+)*$ ]] && [[ "$STAGE_SECONDS" =~ ^[0-9]+$ ]] && [ "$STAGE_SECONDS" -ge 40 ] \
  || { echo "--stages like 50,100,200 and --stage-seconds >= 40" >&2; exit 2; }
[[ "$SCENARIO" =~ ^(steps|tet|vaccine|failover|multi|capacity-race|hotspot|spillover)$ ]] || { echo "--scenario steps|tet|vaccine|failover|multi|capacity-race|hotspot|spillover" >&2; exit 2; }
USERS=$(tr ',' '\n' <<<"$STAGES" | sort -n | tail -n 1)
# Branch scaling: the same load over main, cn2..cnN (steps: LOAD_BRANCHES, vaccine: VAX_BRANCHES); default 1 branch.
LOAD_BRANCHES=${LOAD_BRANCHES:-1} VAX_BRANCHES=${VAX_BRANCHES:-1}
for n in "$LOAD_BRANCHES" "$VAX_BRANCHES"; do
  [[ "$n" =~ ^([1-9]|1[0-6])$ ]] || { echo "LOAD_BRANCHES and VAX_BRANCHES must be 1..16" >&2; exit 2; }
done
# Architecture comparison (steps only): --arch legacy runs Core alone with the clinical routes (the monolith
# baseline, docker-compose.legacy.yml); --fault makes the clinical part fail mid-load in the same way on both:
#   clinic-lock    the clinical tables (appointments, medical_records) locked ACCESS EXCLUSIVE for FAULT_SECONDS, in
#                  the database that holds them (split: Clinic's; legacy: Core's, shared with everything else)
#   clinic-restart the processes that serve the clinical routes restarted one by one (split: clinic-api; legacy: api)
# starting FAULT_AT seconds into the load; fault-report.py then compares the clinical and the other requests.
FAULT_AT=${FAULT_AT:-240} FAULT_SECONDS=${FAULT_SECONDS:-30}
[[ "$ARCH" =~ ^(split|legacy)$ ]] && [[ "$FAULT" =~ ^(none|clinic-lock|clinic-restart)$ ]] \
  && [[ "$FAULT_AT" =~ ^[0-9]+$ ]] && [[ "$FAULT_SECONDS" =~ ^[0-9]+$ ]] \
  || { echo "--arch split|legacy, --fault none|clinic-lock|clinic-restart, FAULT_AT/FAULT_SECONDS seconds" >&2; exit 2; }
[ "$SCENARIO" = steps ] || [ "$ARCH$FAULT" = splitnone ] || { echo "--arch legacy and --fault are for the steps run only" >&2; exit 2; }
[ "$ARCH" = split ] || [ "$LOAD_BRANCHES" = 1 ] || { echo "--arch legacy has no branch capacity: use LOAD_BRANCHES=1" >&2; exit 2; }
# The Core-hop A/B (02/12/2026): --route clinic-direct takes Core out of the clinical path only; --clinic N changes the
# Clinic instances alone. Both are for the split architecture (legacy has no Clinic).
[[ "$ROUTE" =~ ^(core|clinic-direct)$ ]] || { echo "--route core|clinic-direct" >&2; exit 2; }
[ -z "$CLINIC_N" ] || [[ "$CLINIC_N" =~ ^[1-4]$ ]] || { echo "--clinic 1..4" >&2; exit 2; }
[ "$ARCH" = split ] || [ "$ROUTE$CLINIC_N" = core ] || { echo "--route and --clinic are for --arch split" >&2; exit 2; }

EXTRA=deploy/vm/load/docker-compose.load.yml
[ "$ARCH" = legacy ] && EXTRA="$EXTRA deploy/vm/load/docker-compose.legacy.yml"
[ "$ROUTE" = clinic-direct ] && EXTRA="$EXTRA deploy/vm/load/docker-compose.clinic-direct.yml"
export PROJECT=pet-load ENV_FILE=.env.load CORE_DB_PORT=55432 PET_NET_PREFIX=10.231.250 FRONTEND_BIND=127.0.0.1 \
  EXTRA_COMPOSE="$EXTRA" GRAFANA_PORT=3001   # the demo's Grafana keeps 3000
. deploy/vm/lib.sh
in_repo_root
[ "$(id -u)" = 0 ] || fail "run with sudo."
NCPU=$(nproc)
[ "$NCPU" -ge 4 ] || fail "needs at least 4 vCPU, found $NCPU."
# One generator process (CPU 0) below 16 vCPU; two (CPUs 0-1) from 16 on, where one core would cap the load first.
if [ "$NCPU" -ge 16 ]; then GEN_PROCS=2; GEN_CPUS=0-1; SERVER_CPUS="2-$((NCPU - 1))"; else GEN_PROCS=1; GEN_CPUS=0; SERVER_CPUS="1-$((NCPU - 1))"; fi
GEN_PROCS=${LOAD_GEN_PROCS:-$GEN_PROCS}   # override, e.g. to try the multi-process path on a smaller VM
# --server-cpus 1-4: pin the stack to these CPUs only, to measure a smaller VM on this one (CPU only: memory, disk and
# network stay this machine's). The generator keeps its own CPUs.
if [ -n "$SERVER_CPUS_ARG" ]; then
  [[ "$SERVER_CPUS_ARG" =~ ^[0-9]+(-[0-9]+)?(,[0-9]+(-[0-9]+)?)*$ ]] || fail "--server-cpus like 1-4"
  SERVER_CPUS=$SERVER_CPUS_ARG
  # Refuse before anything is stopped: a stack CPU shared with the generator, or one this VM does not have.
  expand_cpus() { local part a b; for part in ${1//,/ }; do a=${part%-*}; b=${part#*-}; seq "$a" "$b"; done; }
  for c in $(expand_cpus "$SERVER_CPUS"); do
    [ "$c" -lt "$NCPU" ] || fail "--server-cpus $SERVER_CPUS: CPU $c does not exist (this VM has 0-$((NCPU - 1)))"
    expand_cpus "$GEN_CPUS" | grep -qx "$c" && fail "--server-cpus $SERVER_CPUS overlaps the generator's CPUs ($GEN_CPUS)"
  done
fi
[[ "$SIZE" =~ ^(small|peak)$ ]] || fail "--size small|peak"
BASE=http://127.0.0.1:8080
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT=$PWD/.vm-private/load/$STAMP
mkdir -p "$OUT"
chmod 700 .vm-private .vm-private/load "$OUT"
LOAD_DIR=$PWD/deploy/vm/load

demo() { PROJECT=pet-demo ENV_FILE=.env.docker EXTRA_COMPOSE= compose "$@"; }
DEMO_RUNNING=$(docker ps -q --filter label=com.docker.compose.project=pet-demo | wc -l)
SAMPLER=
FAULT_PID=
finish() {
  status=$?
  [ -n "$SAMPLER" ] && kill "$SAMPLER" 2>/dev/null || true
  [ -n "$FAULT_PID" ] && kill "$FAULT_PID" 2>/dev/null || true   # a run stopped before its fault
  docker rm -f pet-load-gen pet-load-failover >/dev/null 2>&1 || true
  echo "== stopping pet-load (volumes kept)"
  compose stop >/dev/null 2>&1 || true
  if [ "$DEMO_RUNNING" -gt 0 ]; then
    echo "== starting the demo again"
    demo start >/dev/null 2>&1 || { echo "FAIL could not restart pet-demo: run deploy/vm/compose.sh start"; status=1; }
  fi
  echo "results: $OUT"
  exit $status
}
trap finish EXIT

if [ "$DEMO_RUNNING" -gt 0 ]; then echo "== stopping the demo for the run"; demo stop >/dev/null; fi

# Fresh databases for every run, as the bridge study gave every member: a previous fixture fills the same visit
# slots and hotel nights (capacity 2 per slot, 10 rooms per night) and would make the runs incomparable. Only the
# load project's own volumes; the demo's are never touched.
[ "$PROJECT" = pet-load ] || fail "refusing to reset project $PROJECT"
if [ -n "$(docker ps -aq --filter label=com.docker.compose.project=pet-load)$(docker volume ls -q --filter label=com.docker.compose.project=pet-load)" ]; then
  echo "== resetting pet-load volumes (load data only)"
  # By project name from another directory, so an env file from an older version (missing a newer required
  # variable) cannot block the reset; install.sh below completes the env file.
  (cd / && docker compose -p "$PROJECT" down -v --remove-orphans) > "$OUT/reset.log" 2>&1
fi

echo "== pet-load stack"
bash deploy/vm/install.sh --public-url "$BASE" --size "$SIZE" --image-port 8334 --skip-docker-install > "$OUT/install.log" 2>&1 \
  || { tail -n 30 "$OUT/install.log"; fail "pet-load did not start; see $OUT/install.log"; }
grep -E '^(ok|FAIL)' "$OUT/install.log"
# ADR-P18 (prototype): LOCAL_READ_AUTH=1 lets Clinic decide reads from its directory replica. Set explicitly on every run,
# so a value left in .env.load by an earlier run never leaks into this one.
LOCAL_READ_AUTH=${LOCAL_READ_AUTH:-0}
[[ "$LOCAL_READ_AUTH" =~ ^[01]$ ]] || fail "LOCAL_READ_AUTH 0|1"
RESTACK=
if [ "$(env_get CLINIC_LOCAL_READ_AUTH | grep . || echo 0)" != "$LOCAL_READ_AUTH" ]; then
  env_set CLINIC_LOCAL_READ_AUTH "$LOCAL_READ_AUTH"; RESTACK=1
fi
# How long a replica record stays usable without a new confirmation (ADR-P18: 2000 ms default, 100-10000).
LOCAL_READ_MAX_AGE_MS=${LOCAL_READ_MAX_AGE_MS:-2000}
[[ "$LOCAL_READ_MAX_AGE_MS" =~ ^[0-9]+$ ]] || fail "LOCAL_READ_MAX_AGE_MS in ms"
if [ "$(env_get CLINIC_LOCAL_READ_MAX_AGE_MS | grep . || echo 2000)" != "$LOCAL_READ_MAX_AGE_MS" ]; then
  env_set CLINIC_LOCAL_READ_MAX_AGE_MS "$LOCAL_READ_MAX_AGE_MS"; RESTACK=1
fi
[ -n "$CLINIC_N" ] && { env_set CLINIC_API_REPLICAS "$CLINIC_N"; RESTACK=1; }
if [ -n "$RESTACK" ]; then
  # Only the Clinic instances and the flag change; Core keeps the count of --size. --wait: every instance healthy first.
  echo "== $(env_get CLINIC_API_REPLICAS) Clinic instance(s), $(env_get CORE_API_REPLICAS) Core, local read auth $LOCAL_READ_AUTH (max age $LOCAL_READ_MAX_AGE_MS ms)"
  compose up -d --wait --wait-timeout 300 >> "$OUT/install.log" 2>&1 || fail "the stack did not settle after the change; see $OUT/install.log"
  # clinic-gateway re-reads Docker's DNS only every 10 s and never marks an instance down (max_fails=0): after a scale-in
  # it still sent requests to the removed instance, and Core answered 502 (fixture, 02/12/2026). Restarted, it resolves
  # the instances that exist now. The gateway (frontend) is restarted after it for the same reason: it caches
  # clinic-gateway's address (clinic-direct route) and answered 502 until its own 10 s ran out (route probe, 02/12).
  { compose restart clinic-gateway && compose up -d --wait clinic-gateway \
      && compose restart frontend && compose up -d --wait frontend; } >> "$OUT/install.log" 2>&1 \
    || fail "clinic-gateway or the gateway did not come back after scaling; see $OUT/install.log"
fi
docker update --cpuset-cpus "$SERVER_CPUS" $(docker ps -q --filter label=com.docker.compose.project=pet-load) >/dev/null
if [ "$ARCH" = legacy ]; then
  # Core already serves the clinical routes; the Clinic containers only had to start for the dependency chain. Stopped,
  # they cannot be in the path (a request that still reached Clinic would fail) nor use CPU.
  echo "== legacy: Core serves the clinical routes; stopping the Clinic containers (and core-billing, which calls Clinic)"
  compose stop core-billing clinic-gateway clinic-api clinic-worker clinic-postgres >/dev/null
fi

# Before any load and any scenario: on --route clinic-direct, the same requests through the gateway (Clinic direct) and
# through Core, from inside the network (Core is not published). A wrong answer on the new route stops the run: nothing
# is measured on a broken path.
if [ "$ROUTE" = clinic-direct ]; then
  echo "== route probe (gateway vs Core)"
  docker run --rm --network "${PROJECT}_default" --cpuset-cpus "$GEN_CPUS" \
    --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" \
    -e PROBE_REVOCATION_GRACE_MS="$([ "$LOCAL_READ_AUTH" = 1 ] && echo 5000 || echo 0)" \
    node:24-bookworm-slim node /load/route-probe.mjs http://frontend:8080 "http://api:$(env_get PORT | grep . || echo 5000)" \
    > "$OUT/route-probe.txt" 2>&1 || { cat "$OUT/route-probe.txt"; fail "route probe failed; see $OUT/route-probe.txt"; }
  tail -n 1 "$OUT/route-probe.txt"
fi

# Scenario knobs set in the caller's environment (TET_*, VAX_*) reach the generator container.
scenario_env() { local v; for v in "$@"; do [ -n "${!v:-}" ] && printf '%s\n' -e "$v"; done; return 0; }
# The verdict lines; a scenario whose verdict has a FAIL ends with exit 1. Checks marked "(the database enforces it)"
# hold by a CHECK or a unique key whatever the application does; the others are what can catch an application bug.
verdict() { [ "$2" = "$3" ] && echo "PASS $1 ($2)" || echo "FAIL $1 (got $2, want $3)"; }
end_scenario() { if grep -q '^FAIL' "$1"; then echo "scenario FAILED"; exit 1; fi; echo "scenario PASS"; exit 0; }
# Branch scaling (LOAD_BRANCHES for steps, VAX_BRANCHES for vaccine): the same load spread over main, cn2..cnN. The
# branches are made through the API by the load admin, created straight in Core's database as for --scenario multi.
branch_list() { local k list=main; for k in $(seq 2 "$1"); do list="$list cn$k"; done; echo "$list"; }
ensure_branches() {
  [ "$1" -gt 1 ] || return 0
  MB_PASSWORD=$(openssl rand -hex 16); export MB_PASSWORD
  docker run --rm --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" -e MB_PASSWORD \
    node:24-bookworm-slim node /load/multi-branch-rush.mjs --admin-sql \
    | compose exec -T postgres psql -U nipopeto -d nipopeto -v ON_ERROR_STOP=1 -q >/dev/null \
    || fail "could not create the load admin"
  docker run --rm --network host --cpuset-cpus "$GEN_CPUS" \
    --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" -e MB_PASSWORD \
    node:24-bookworm-slim node /load/branches.mjs "$BASE" "$1" /out/branches.json \
    || fail "could not create the branches main..cn$1"
}

if [ "$SCENARIO" = tet ]; then
  TET_NIGHTS=${TET_NIGHTS:-2027-02-04,2027-02-05,2027-02-06}
  echo "== Tết hotel rush (nights $TET_NIGHTS)"
  docker run --rm --network host --cpuset-cpus "$GEN_CPUS" \
    --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
    -e TET_NIGHTS="$TET_NIGHTS" $(scenario_env TET_USERS TET_BURST_SECONDS TET_DOUBLE TET_RETRY TET_RELEASE TET_REFILL TET_MULTI_NIGHT_PCT) \
    node:24-bookworm-slim node /load/tet-rush.mjs "$BASE" /out > "$OUT/tet.log" 2>&1 \
    || { tail -n 20 "$OUT/tet.log"; fail "tet-rush.mjs failed; see $OUT/tet.log"; }
  head -n 1 "$OUT/tet.log"
  # Database invariants, read straight from Core's database after the rush.
  NIGHTS_SQL="ARRAY['${TET_NIGHTS//,/\',\'}']::date[]"
  ACTIVE="('pending','confirmed','in_stay')"
  q() { compose exec -T postgres psql -U nipopeto -d nipopeto -tAc "$1"; }
  q "SELECT room_type, night, booked, capacity FROM hotel_room_nights WHERE branch_id = 'main' AND night = ANY($NIGHTS_SQL) ORDER BY night, room_type" > "$OUT/tet-nights.txt"
  OVER=$(q "SELECT count(*) FROM hotel_room_nights WHERE booked > capacity")
  ROWS=$(q "SELECT count(*) FROM hotel_room_nights WHERE branch_id = 'main' AND night = ANY($NIGHTS_SQL)")
  NOT_FULL=$(q "SELECT count(*) FROM hotel_room_nights WHERE branch_id = 'main' AND night = ANY($NIGHTS_SQL) AND booked < capacity")
  DRIFT=$(q "SELECT count(*) FROM hotel_room_nights n WHERE n.branch_id = 'main' AND n.night = ANY($NIGHTS_SQL) AND n.booked <> (SELECT count(*) FROM hotel_bookings b WHERE b.branch_id = n.branch_id AND b.room_type = n.room_type AND b.status IN $ACTIVE AND b.check_in <= n.night AND b.check_out > n.night)")
  DUP=$(q "SELECT count(*) FROM (SELECT pet_id FROM hotel_bookings WHERE status IN $ACTIVE GROUP BY pet_id HAVING count(*) > 1) x")
  BOOKED=$(q "SELECT coalesce(sum(booked), 0) FROM hotel_room_nights WHERE branch_id = 'main' AND night = ANY($NIGHTS_SQL)")
  BOOKINGS_DB=$(q "SELECT count(*) FROM hotel_bookings WHERE branch_id = 'main' AND status IN $ACTIVE")
  CAPACITY=$(q "SELECT coalesce(sum(capacity), 0) FROM hotel_room_nights WHERE branch_id = 'main' AND night = ANY($NIGHTS_SQL)")
  {
    verdict "no room-night above capacity (the database enforces it)" "$OVER" 0
    verdict "trigger count equals active bookings (the database enforces it)" "$DRIFT" 0
    verdict "no pet with two Tết stays (the database enforces it)" "$DUP" 0
    verdict "room-night rows present (3 room types x nights)" "$ROWS" "$(( 3 * $(tr ',' '\n' <<<"$TET_NIGHTS" | wc -l) ))"
    verdict "every Tết room-night sold out (demand far above supply)" "$NOT_FULL/$BOOKED" "0/$CAPACITY"
    python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); r=s["release"]; m=s["multi_night"]; db_nights=int(sys.argv[2]); db_bookings=int(sys.argv[3])
v=lambda ok,t: print(("PASS " if ok else "FAIL ")+t)
v(s["server_errors"]==0, "no 5xx or transport error (%d)" % s["server_errors"])
v(s["accepted_wave1_room_nights"]==db_nights and s["accepted_wave1_bookings"]==db_bookings,
  "API answers agree with the database (%d bookings / %d room-nights, DB %d / %d)" % (s["accepted_wave1_bookings"], s["accepted_wave1_room_nights"], db_bookings, db_nights))
v(s["double_click"]["consistent"], "a double-click that got two 201 got one booking (%s)" % s["double_click"]["outcomes"])
v(r["cancelled"]>0 and r["refilled"]==r["cancelled"], "released rooms resold exactly (%d of %d)" % (r["refilled"], r["cancelled"]))
if m["requested"]>0:
  v(m["accepted"]>0, "overlapping multi-night Tết stays accepted (%d of %d requested)" % (m["accepted"], m["requested"]))
  v(m["overlap_retry_violations"]==0, "overlapping pet retry refused (%d violations)" % m["overlap_retry_violations"])' "$OUT/tet-summary.json" "$BOOKED" "$BOOKINGS_DB"
  } | tee "$OUT/tet-verdict.txt"
  cat "$OUT/tet-nights.txt"
  end_scenario "$OUT/tet-verdict.txt"
fi

if [ "$SCENARIO" = vaccine ]; then
  VAX_DAY=${VAX_DAY:-$(TZ=Asia/Ho_Chi_Minh date -d '+21 days' +%F)}   # a day ahead, so the date stays bookable
  echo "== free rabies vaccination day $VAX_DAY (Clinic slots, $VAX_BRANCHES branch(es))"
  ensure_branches "$VAX_BRANCHES"
  docker run --rm --network host --cpuset-cpus "$GEN_CPUS" \
    --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
    -e VAX_DAY="$VAX_DAY" -e VAX_BRANCHES="$VAX_BRANCHES" $(scenario_env VAX_USERS VAX_BURST_SECONDS VAX_DOUBLE VAX_RETRY VAX_RELEASE VAX_REFILL) \
    node:24-bookworm-slim node /load/vaccine-rush.mjs "$BASE" /out > "$OUT/vaccine.log" 2>&1 \
    || { tail -n 20 "$OUT/vaccine.log"; fail "vaccine-rush.mjs failed; see $OUT/vaccine.log"; }
  head -n 1 "$OUT/vaccine.log"
  # Clinic's own database: slot usage (trigger) against the active appointments of that day.
  q() { compose exec -T clinic-postgres psql -U clinic -d nipopeto_clinic -tAc "$1"; }
  ON_DAY="resource_group = 'exam' AND (slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = DATE '$VAX_DAY'"
  ACTIVE="status NOT IN ('cancelled', 'no_show')"
  q "SELECT branch_id, to_char(slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI'), booked, capacity FROM appointment_slot_usage WHERE $ON_DAY ORDER BY branch_id, slot_start" > "$OUT/vaccine-slots.txt"
  OVER=$(q "SELECT count(*) FROM appointment_slot_usage WHERE booked > capacity")
  # Drift and totals over every branch that day (with one branch only main has rows, as before).
  DRIFT=$(q "SELECT count(*) FROM appointment_slot_usage u WHERE $ON_DAY AND u.booked <> (SELECT count(*) FROM appointments a WHERE a.branch_id = u.branch_id AND a.$ACTIVE AND a.appointment_date = DATE '$VAX_DAY' AND a.appointment_time = to_char(u.slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI'))")
  DUP=$(q "SELECT count(*) FROM (SELECT pet_id FROM appointments WHERE $ACTIVE AND appointment_date = DATE '$VAX_DAY' GROUP BY pet_id HAVING count(*) > 1) x")
  TOTAL=$(q "SELECT coalesce(sum(booked), 0) FROM appointment_slot_usage WHERE $ON_DAY")
  BY_BRANCH=
  {
    verdict "no slot above capacity (the database enforces it)" "$OVER" 0
    verdict "trigger count equals active appointments (the database enforces it)" "$DRIFT" 0
    verdict "no pet booked twice that day (the database enforces it for the same slot only)" "$DUP" 0
    for B in $(branch_list "$VAX_BRANCHES"); do
      PFX=; [ "$VAX_BRANCHES" -gt 1 ] && PFX="[$B] "
      ROWS=$(q "SELECT count(*) FROM appointment_slot_usage WHERE branch_id = '$B' AND $ON_DAY")
      NOT_FULL=$(q "SELECT count(*) FROM appointment_slot_usage WHERE branch_id = '$B' AND $ON_DAY AND booked < capacity")
      BOOKED_B=$(q "SELECT coalesce(sum(booked), 0) FROM appointment_slot_usage WHERE branch_id = '$B' AND $ON_DAY")
      verdict "${PFX}every slot of the day filled (19 slots x 2 = 38)" "$NOT_FULL/$ROWS/$BOOKED_B" "0/19/38"
      BY_BRANCH="$BY_BRANCH$B=$BOOKED_B,"
    done
    python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); r=s["release"]; db=int(sys.argv[2])
dbb=dict(x.split("=") for x in sys.argv[3].strip(",").split(",")); dbb={k:int(n) for k,n in dbb.items()}
v=lambda ok,t: print(("PASS " if ok else "FAIL ")+t)
v(s["server_errors"]==0, "no 5xx or transport error (%d)" % s["server_errors"])
v(s["accepted_wave1_total"]==db, "API answers agree with the database (201 x %d, booked %d)" % (s["accepted_wave1_total"], db))
v(s["double_click"]["consistent"], "a double-click that got two 201 got one appointment (%s)" % s["double_click"]["outcomes"])
v(r["refilled"]==r["cancelled"], "released places rebooked exactly (%d of %d)" % (r["refilled"], r["cancelled"]))
if len(s["branches"])>1:
  # Cancel/refill move places within a branch only, so wave 1 per branch already equals the final booked per branch.
  v(s["accepted_wave1_by_branch"]==dbb, "API answers agree with the database per branch (%s, DB %s)" % (s["accepted_wave1_by_branch"], dbb))
  v(s["accepted_wrong_branch"]==0, "every 201 is at the branch asked for (%d elsewhere)" % s["accepted_wrong_branch"])
w=s["phases"]["wave1"]; print("INFO wave1 %d branch(es): %d requests, p50 %s ms, p95 %s ms, p99 %s ms, %s" % (len(s["branches"]), w["requests"], w["p50_ms"], w["p95_ms"], w["p99_ms"], w["status"]))' "$OUT/vaccine-summary.json" "$TOTAL" "$BY_BRANCH"
  } | tee "$OUT/vaccine-verdict.txt"
  end_scenario "$OUT/vaccine-verdict.txt"
fi

# Effect of the branches (phase2-plan/multi-branch-effect-prereg-20261202.md, B and C): two branches, main and cn2.
if [ "$SCENARIO" = hotspot ] || [ "$SCENARIO" = spillover ]; then
  BDAY=$(TZ=Asia/Ho_Chi_Minh date -d '+22 days' +%F)   # a day ahead, so the date stays bookable
  ensure_branches 2
  q() { compose exec -T clinic-postgres psql -U clinic -d nipopeto_clinic -tAc "$1"; }
  ON_DAY="resource_group = 'exam' AND (slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = DATE '$BDAY'"
  ACTIVE="status NOT IN ('cancelled', 'no_show')"
  booked_at() { q "SELECT coalesce(sum(booked), 0) FROM appointment_slot_usage WHERE branch_id = '$1' AND $ON_DAY"; }
  OVER=$(q "SELECT count(*) FROM appointment_slot_usage WHERE booked > capacity")
fi

if [ "$SCENARIO" = hotspot ]; then
  echo "== rush at main on $BDAY while owners of main and cn2 keep using the system"
  docker run --rm --network host --cpuset-cpus "$GEN_CPUS" \
    --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
    -e HOT_DAY="$BDAY" $(scenario_env HOT_BG HOT_USERS HOT_AT HOT_BURST HOT_SECONDS) \
    node:24-bookworm-slim node /load/branch-hotspot.mjs "$BASE" /out > "$OUT/hotspot.log" 2>&1 \
    || { tail -n 20 "$OUT/hotspot.log"; fail "branch-hotspot.mjs failed; see $OUT/hotspot.log"; }
  cat "$OUT/hotspot-report.txt"
  OVER=$(q "SELECT count(*) FROM appointment_slot_usage WHERE booked > capacity")
  MAIN=$(booked_at main); CN2=$(booked_at cn2)
  {
    verdict "no slot above capacity (the database enforces it)" "$OVER" 0
    verdict "the rush filled the day at main (19 slots x 2 = 38)" "$MAIN" 38
    verdict "the rush booked nothing at cn2 that day" "$CN2" 0
    GROUP=$(sed -n 's/^GROUP cn2 //p' "$OUT/hotspot-report.txt")
    # An ineffective rush makes the run INVALID (prereg B), never a pass.
    if [ "$MAIN" != 38 ]; then echo "RESULT INVALID (the rush did not fill the day at main)"; else echo "RESULT $GROUP"; fi
  } | tee "$OUT/hotspot-verdict.txt"
  grep -q '^FAIL' "$OUT/hotspot-verdict.txt" && { echo "scenario FAILED"; exit 1; }
  echo "scenario done (the RESULT line is the verdict)"; exit 0
fi

if [ "$SCENARIO" = spillover ]; then
  echo "== main full on $BDAY: refused owners book at cn2 (${SPILL_USERS:-60} owners)"
  docker run --rm --network host --cpuset-cpus "$GEN_CPUS" \
    --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
    -e SPILL_DAY="$BDAY" $(scenario_env SPILL_USERS SPILL_BURST) \
    node:24-bookworm-slim node /load/branch-spillover.mjs "$BASE" /out > "$OUT/spillover.log" 2>&1 \
    || { tail -n 20 "$OUT/spillover.log"; fail "branch-spillover.mjs failed; see $OUT/spillover.log"; }
  OVER=$(q "SELECT count(*) FROM appointment_slot_usage WHERE booked > capacity")
  MAIN=$(booked_at main); CN2=$(booked_at cn2)
  # One active appointment per pet that day over both branches (each owner has one pet).
  DUP=$(q "SELECT count(*) FROM (SELECT pet_id FROM appointments WHERE $ACTIVE AND appointment_date = DATE '$BDAY' GROUP BY pet_id HAVING count(*) > 1) x")
  {
    verdict "no slot above capacity (the database enforces it)" "$OVER" 0
    verdict "main full (19 slots x 2 = 38)" "$MAIN" 38
    verdict "no owner holds two appointments that day, over both branches" "$DUP" 0
    python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); main=int(sys.argv[2]); cn2=int(sys.argv[3])
v=lambda ok,t: print(("PASS " if ok else "FAIL ")+t)
ref, res = s["refused_main"], s["rescued_cn2"]
if ref <= 38: v(res == ref, "every owner refused by main was booked at cn2 (%d of %d)" % (res, ref))
else: v(cn2 == 38 and res == 38, "cn2 filled by refused owners (cn2 booked %d, rescued %d, want 38 and 38)" % (cn2, res))
api = s["accepted_by_branch"]
v(api.get("main", 0) == main and api.get("cn2", 0) == cn2, "API answers agree with the database per branch (API %s, DB main=%d cn2=%d)" % (api, main, cn2))
v(s["server_errors"] == 0, "no 5xx or transport error (%d)" % s["server_errors"])
v(not s["other_main_status"], "main answered only 201 or 409 (%s)" % s["other_main_status"])
print("INFO %d owners: main took %d, refused %d, cn2 rescued %d (%s %%), rescue time p50 %s ms p95 %s ms, cn2 tries %s, stopped %s" % (s["users"], s["accepted_main"], ref, res, s["rescued_pct"], s["rescue_ms"]["p50"], s["rescue_ms"]["p95"], s["cn2_tries"], s["stopped"]))' "$OUT/spillover-summary.json" "$MAIN" "$CN2"
  } | tee "$OUT/spillover-verdict.txt"
  end_scenario "$OUT/spillover-verdict.txt"
fi

if [ "$SCENARIO" = failover ]; then
  [ "$SIZE" = peak ] || fail "--scenario failover requires --size peak (2 Core replicas)"
  mapfile -t CORE_IDS < <(compose ps -q api)
  [ "${#CORE_IDS[@]}" -ge 2 ] || fail "--scenario failover expected >= 2 Core containers, found ${#CORE_IDS[@]}"
  VICTIM=${CORE_IDS[0]}
  FAILOVER_KILL_AT=${FAILOVER_KILL_AT:-6}
  echo "== Core replica failover (stopping 1 of ${#CORE_IDS[@]} Core replicas mid-load)"
  docker rm -f pet-load-failover >/dev/null 2>&1 || true
  docker run --rm --name pet-load-failover --network host --cpuset-cpus "$GEN_CPUS" \
    --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
    $(scenario_env FAILOVER_SECONDS FAILOVER_CONCURRENCY FAILOVER_PETS) \
    node:24-bookworm-slim node /load/failover-rush.mjs "$BASE" /out > "$OUT/failover.log" 2>&1 &
  PROBE_PID=$!
  WAITED=0
  until [ -f "$OUT/failover.ready" ]; do
    kill -0 "$PROBE_PID" 2>/dev/null || { tail -n 20 "$OUT/failover.log"; fail "failover-rush.mjs exited before ready"; }
    sleep 0.5; WAITED=$((WAITED + 1))
    [ "$WAITED" -lt 60 ] || fail "failover-rush.mjs did not become ready in 30 s"
  done
  sleep "$FAILOVER_KILL_AT"
  python3 -I -c 'import time; print(int(time.time() * 1000))' > "$OUT/failover.killed"
  docker stop -t 0 "$VICTIM" >/dev/null
  wait "$PROBE_PID" || { tail -n 20 "$OUT/failover.log"; fail "failover-rush.mjs failed; see $OUT/failover.log"; }
  SURVIVING=$(compose ps --status running -q api | wc -l)
  DB_BOOKINGS=$(compose exec -T postgres psql -U nipopeto -d nipopeto -tAc "SELECT count(*) FROM hotel_bookings")
  {
    verdict "surviving Core replica still running (1 of ${#CORE_IDS[@]})" "$SURVIVING" "$(( ${#CORE_IDS[@]} - 1 ))"
    python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); db=int(sys.argv[2]); w=s["writes"]
v=lambda ok,t: print(("PASS " if ok else "FAIL ")+t)
v(s["before_kill"]["requests"]>0 and s["before_kill"]["errors"]==0, "before-kill baseline had 0 errors (%d reqs)" % s["before_kill"]["requests"])
v(s["after_kill"]["recovery_seconds"]<=15.0, "failover recovered within 15 s (measured %.1f s, %d errors: %s)" % (s["after_kill"]["recovery_seconds"], s["after_kill"]["errors"], s["after_kill"]["status_counts"]))
v(s["tail_10s"]["requests"]>0 and s["tail_10s"]["errors"]==0, "final 10 s on surviving Core replica had 0 errors (%d reqs)" % s["tail_10s"]["requests"])
v(w["succeeded"]>0 and w["client_duplicate_ids"]==0 and w["unique_booking_ids"]==db,
  "idempotent writes under failover created 0 duplicates (client=%d unique, DB=%d, retried=%d)" % (w["unique_booking_ids"], db, w["retried_after_5xx"]))' "$OUT/failover-summary.json" "$DB_BOOKINGS"
  } | tee "$OUT/failover-verdict.txt"
  end_scenario "$OUT/failover-verdict.txt"
fi

if [ "$SCENARIO" = multi ]; then
  MB_BRANCH2=${MB_BRANCH2:-cn2}
  MB_PASSWORD=$(openssl rand -hex 16); export MB_PASSWORD
  echo "== multi-branch rush (main + $MB_BRANCH2)"
  # The load project has no staff accounts: create an admin and a doctor straight in Core's database (same pbkdf2 as Core).
  docker run --rm --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" -e MB_PASSWORD \
    node:24-bookworm-slim node /load/multi-branch-rush.mjs --admin-sql \
    | compose exec -T postgres psql -U nipopeto -d nipopeto -v ON_ERROR_STOP=1 -q >/dev/null \
    || fail "could not create the load admin and doctor"
  docker run --rm --network host --cpuset-cpus "$GEN_CPUS" \
    --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
    -e MB_PASSWORD -e MB_BRANCH2="$MB_BRANCH2" \
    $(scenario_env MB_USERS MB_BURST_SECONDS MB_WAVE_CROSS_PCT MB_CAP_STANDARD MB_CAP_DELUXE MB_CAP_VIP MB_CAP_EXAM MB_SLOTS MB_RACE_PAIRS MB_RACE_STAY_NIGHTS MB_DOCTOR_PAIRS MB_FULL_EXTRA MB_READ_SECONDS MB_READ_CONCURRENCY MB_READ_SLEEP_MS MB_ADMIN_WRITE_BUDGET MB_SETUP_CONCURRENCY MB_NIGHTS MB_DAY MB_RACE_START MB_RACE_DAY MB_DOCTOR_DAY MB_FULL_NIGHT MB_FULL_DAY) \
    node:24-bookworm-slim node /load/multi-branch-rush.mjs "$BASE" /out > "$OUT/multi.log" 2>&1 \
    || { tail -n 20 "$OUT/multi.log"; fail "multi-branch-rush.mjs failed; see $OUT/multi.log"; }
  head -n 1 "$OUT/multi.log"
  S="$OUT/multi-summary.json"
  pyj() { python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); print(eval(sys.argv[2]))' "$S" "$1"; }
  NIGHTS=$(pyj "','.join(s['windows']['hotel_nights'])"); DAYS=$(pyj "','.join(s['windows']['exam_days'])")
  NIGHTS_SQL="ARRAY['${NIGHTS//,/\',\'}']::date[]"; DAYS_SQL="ARRAY['${DAYS//,/\',\'}']::date[]"
  H_ACTIVE="('pending','confirmed','in_stay')"; A_ACTIVE="status NOT IN ('cancelled', 'no_show')"
  q()  { compose exec -T postgres psql -U nipopeto -d nipopeto -tAc "$1"; }
  cq() { compose exec -T clinic-postgres psql -U clinic -d nipopeto_clinic -tAc "$1"; }
  ON_DAYS="resource_group = 'exam' AND (slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = ANY($DAYS_SQL)"
  EXAM_CAP=$(pyj "s['capacity']['exam_places_per_slot']['main']")
  {
    verdict "both branches exist and are active" "$(q "SELECT count(*) FROM branches WHERE id IN ('main','$MB_BRANCH2') AND is_active")" 2
    for B in main "$MB_BRANCH2"; do
      # Core: per branch, the API's 201s against the rows and the trigger counters
      verdict "[$B] hotel bookings: API 201 = DB active rows" "$(q "SELECT count(*) FROM hotel_bookings WHERE branch_id = '$B' AND status IN $H_ACTIVE AND check_in = ANY($NIGHTS_SQL)")" "$(pyj "s['accepted']['by_branch']['$B']['hotel_bookings']")"
      verdict "[$B] room-nights: API = booked (trigger)" "$(q "SELECT coalesce(sum(booked),0) FROM hotel_room_nights WHERE branch_id = '$B' AND night = ANY($NIGHTS_SQL)")" "$(pyj "s['accepted']['by_branch']['$B']['hotel_room_nights']")"
      verdict "[$B] no room-night above capacity (the database enforces it)" "$(q "SELECT count(*) FROM hotel_room_nights WHERE branch_id = '$B' AND booked > capacity")" 0
      verdict "[$B] booked = active bookings per night (no drift)" "$(q "SELECT count(*) FROM hotel_room_nights n WHERE n.branch_id = '$B' AND n.night = ANY($NIGHTS_SQL) AND n.booked <> (SELECT count(*) FROM hotel_bookings b WHERE b.branch_id = n.branch_id AND b.room_type = n.room_type AND b.status IN $H_ACTIVE AND b.check_in <= n.night AND b.check_out > n.night)")" 0
      verdict "[$B] room-night capacity follows the branch's capacity row" "$(q "SELECT count(*) FROM hotel_room_nights n JOIN hotel_room_capacity c ON c.branch_id = n.branch_id AND c.room_type = n.room_type WHERE n.branch_id = '$B' AND n.night = ANY($NIGHTS_SQL) AND n.capacity <> c.capacity")" 0
      # Clinic: per branch
      verdict "[$B] appointments: API 201 = DB active rows" "$(cq "SELECT count(*) FROM appointments WHERE branch_id = '$B' AND $A_ACTIVE AND appointment_date = ANY($DAYS_SQL)")" "$(pyj "s['accepted']['by_branch']['$B']['appointments']")"
      verdict "[$B] slot usage: API = booked (trigger)" "$(cq "SELECT coalesce(sum(booked),0) FROM appointment_slot_usage WHERE branch_id = '$B' AND $ON_DAYS")" "$(pyj "s['accepted']['by_branch']['$B']['appointments']")"
      verdict "[$B] no slot above capacity (the database enforces it)" "$(cq "SELECT count(*) FROM appointment_slot_usage WHERE branch_id = '$B' AND booked > capacity")" 0
      verdict "[$B] slot capacity is the configured $EXAM_CAP" "$(cq "SELECT count(*) FROM appointment_slot_usage WHERE branch_id = '$B' AND $ON_DAYS AND capacity <> $EXAM_CAP")" 0
      verdict "[$B] booked = active appointments per slot (no drift)" "$(cq "SELECT count(*) FROM appointment_slot_usage u WHERE u.branch_id = '$B' AND $ON_DAYS AND u.booked <> (SELECT count(*) FROM appointments a WHERE a.branch_id = u.branch_id AND a.$A_ACTIVE AND a.appointment_date = (u.slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AND a.appointment_time = to_char(u.slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI'))")" 0
    done
    # Chain-wide rules, whatever the branch
    verdict "no pet with overlapping active stays across the chain (the database enforces it)" "$(q "SELECT count(*) FROM hotel_bookings a JOIN hotel_bookings b ON a.pet_id = b.pet_id AND a.id < b.id WHERE a.status IN $H_ACTIVE AND b.status IN $H_ACTIVE AND a.check_in < b.check_out AND b.check_in < a.check_out")" 0
    verdict "no pet booked twice in one slot, any branch" "$(cq "SELECT count(*) FROM (SELECT 1 FROM appointments WHERE $A_ACTIVE AND appointment_date = ANY($DAYS_SQL) GROUP BY pet_id, appointment_date, appointment_time HAVING count(*) > 1) x")" 0
    verdict "no doctor in two places in one slot, any branch" "$(cq "SELECT count(*) FROM (SELECT 1 FROM appointments WHERE $A_ACTIVE AND doctor_id IS NOT NULL AND appointment_date = ANY($DAYS_SQL) GROUP BY doctor_id, appointment_date, appointment_time HAVING count(*) > 1) x")" 0
    python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); v=s["violations"]; r=s["race"]; f=s["main_full_second_open"]; c=s["wave_a"]["cross_branch_second_try"]
t=lambda ok,m: print(("PASS " if ok else "FAIL ")+m)
t(s["server_errors"]==0, "no 5xx or transport error (%d: %s)" % (s["server_errors"], s["server_error_samples"]))
t(s["setup"]["final_errors"]==0 and not s["phase_errors"], "setup and every phase ran to the end (%s)" % s["phase_errors"])
t(not s["notes"], "branches configured alike (%s)" % s["notes"])
for k in ("hotel","appointment","doctor"):
  p=r[k]
  if p["pairs"]: t(p["ok_one_201_one_409"]==p["pairs"] and p["both_accepted_violation"]==0, "cross-branch race %s: exactly one 201 and one 409 per pair (%d of %d, winners %s, other %s)" % (k, p["ok_one_201_one_409"], p["pairs"], p["winners"], p["other_combos"]))
for k in ("hotel","appointment"):
  t(bool(f.get(k)) and f[k]["ok"], "main full, second branch still open and filled to its own capacity (%s)" % k)
ca=c["after_accepted"]
t(ca["refused_409"]>0 and ca["accepted_violation"]==0 and ca["other"]==0, "second branch refused after an accepted booking (%s)" % ca)
w=s["wave_a"]; odd={"%s/%s" % (k,b): x["other"] for k in ("hotel","vaccine") for b,x in w[k].items() if x["other"]}
t(not odd and not c["after_refused"]["other"], "wave A answered only 201 or 409 (%s, cross after refused %s)" % (odd, c["after_refused"]["other"]))
rc=s["read_check"]
t(s["config"]["MB_READ_SECONDS"]<=0 or (rc["ok"]>0 and rc["doctor_ok"]>0), "reads answered 200 with a list (%d, scoped doctor %d)" % (rc["ok"], rc["doctor_ok"]))
t(not rc["bad_status"] and rc["bad_shape"]==0 and rc["empty_in_scope"]==0, "reads: no 4xx or 429, no wrong shape, no empty list in scope (%s, shape %d, empty %d)" % (rc["bad_status"], rc["bad_shape"], rc["empty_in_scope"]))
t(v["total"]==0, "client-side invariants (%s)" % v)
for k,x in s["latency"]["reads_by_scope"].items(): print("INFO read %s p50 %s ms p95 %s ms (%d req, %s)" % (k, x["p50_ms"], x["p95_ms"], x["requests"], x["status"]))' "$S"
  } | tee "$OUT/multi-verdict.txt"
  end_scenario "$OUT/multi-verdict.txt"
fi

if [ "$SCENARIO" = capacity-race ]; then
  CAP_BRANCH2=${CAP_BRANCH2:-cn2}
  CAP_PASSWORD=$(openssl rand -hex 16); export CAP_PASSWORD
  echo "== live capacity race (main + $CAP_BRANCH2)"
  docker run --rm --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" -e CAP_PASSWORD \
    node:24-bookworm-slim node /load/capacity-rush.mjs --admin-sql \
    | compose exec -T postgres psql -U nipopeto -d nipopeto -v ON_ERROR_STOP=1 -q >/dev/null \
    || fail "could not create capacity-race admin accounts"
  docker run --rm --network host --cpuset-cpus "$GEN_CPUS" \
    --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
    -e CAP_PASSWORD -e CAP_BRANCH2="$CAP_BRANCH2" \
    $(scenario_env CAP_USERS CAP_DURATION_SECONDS CAP_CONCURRENCY CAP_MUTATION_INTERVAL_MS CAP_PREBOOKED_MULTI CAP_PREBOOKED_CLINIC CAP_HOTEL_START_DAYS CAP_HOTEL_NIGHTS CAP_CLINIC_DAY_OFFSET CAP_SETUP_CONCURRENCY) \
    node:24-bookworm-slim node /load/capacity-rush.mjs "$BASE" /out > "$OUT/capacity.log" 2>&1 \
    || { tail -n 20 "$OUT/capacity.log"; fail "capacity-rush.mjs failed; see $OUT/capacity.log"; }
  head -n 1 "$OUT/capacity.log"
  S="$OUT/capacity-summary.json"
  pyj() { python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); print(eval(sys.argv[2]))' "$S" "$1"; }
  NIGHTS=$(pyj "','.join(s['windows']['hotel_nights'])")
  CLINIC_DAY=$(pyj "s['windows']['clinic_day']")
  NIGHTS_SQL="ARRAY['${NIGHTS//,/\',\'}']::date[]"
  H_ACTIVE="('pending','confirmed','in_stay')"
  A_ACTIVE="status NOT IN ('cancelled', 'no_show')"
  q()  { compose exec -T postgres psql -U nipopeto -d nipopeto -tAc "$1"; }
  cq() { compose exec -T clinic-postgres psql -U clinic -d nipopeto_clinic -tAc "$1"; }
  ON_DAY="resource_group = 'exam' AND (slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = DATE '$CLINIC_DAY'"
  ON_DAY_U="u.resource_group = 'exam' AND (u.slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = DATE '$CLINIC_DAY'"   # inside joins
  {
    for B in main "$CAP_BRANCH2"; do
      # Hotel invariants: capacity convergence (no phantom stale rows), no overbook, no trigger drift, API == DB
      verdict "[$B][hotel] no room-night above capacity (DB check)" "$(q "SELECT count(*) FROM hotel_room_nights WHERE branch_id = '$B' AND booked > capacity")" 0
      verdict "[$B][hotel] every room-night capacity matches hotel_room_capacity (no phantom race)" "$(q "SELECT count(*) FROM hotel_room_nights n JOIN hotel_room_capacity c ON c.branch_id = n.branch_id AND c.room_type = n.room_type WHERE n.branch_id = '$B' AND n.night = ANY($NIGHTS_SQL) AND n.capacity <> c.capacity")" 0
      verdict "[$B][hotel] trigger booked equals active hotel_bookings (no drift)" "$(q "SELECT count(*) FROM hotel_room_nights n WHERE n.branch_id = '$B' AND n.night = ANY($NIGHTS_SQL) AND n.booked <> (SELECT count(*) FROM hotel_bookings b WHERE b.branch_id = n.branch_id AND b.room_type = n.room_type AND b.status IN $H_ACTIVE AND b.check_in <= n.night AND b.check_out > n.night)")" 0
      verdict "[$B][hotel] API net active bookings equal DB active rows" "$(q "SELECT count(*) FROM hotel_bookings WHERE branch_id = '$B' AND status IN $H_ACTIVE AND check_in = ANY($NIGHTS_SQL)")" "$(pyj "s['hotel']['active_ledger_by_branch']['$B']")"

      # Clinic invariants: slot capacity convergence (no phantom stale slots), no overbook, no trigger drift, API == DB
      verdict "[$B][clinic] no slot above capacity (DB check)" "$(cq "SELECT count(*) FROM appointment_slot_usage WHERE branch_id = '$B' AND booked > capacity")" 0
      verdict "[$B][clinic] every slot capacity matches branch/default capacity (no phantom race)" "$(cq "SELECT count(*) FROM appointment_slot_usage u JOIN appointment_resource_groups g ON g.resource_group = u.resource_group LEFT JOIN appointment_branch_capacity bc ON bc.branch_id = u.branch_id AND bc.resource_group = u.resource_group WHERE u.branch_id = '$B' AND $ON_DAY_U AND u.capacity <> coalesce(bc.capacity, g.capacity)")" 0
      verdict "[$B][clinic] trigger booked equals active appointments (no drift)" "$(cq "SELECT count(*) FROM appointment_slot_usage u WHERE u.branch_id = '$B' AND $ON_DAY AND u.booked <> (SELECT count(*) FROM appointments a WHERE a.branch_id = u.branch_id AND a.$A_ACTIVE AND a.appointment_date = DATE '$CLINIC_DAY' AND a.appointment_time = to_char(u.slot_start AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI'))")" 0
      verdict "[$B][clinic] API net active appointments equal DB active rows" "$(cq "SELECT count(*) FROM appointments WHERE branch_id = '$B' AND $A_ACTIVE AND appointment_date = DATE '$CLINIC_DAY'")" "$(pyj "s['clinic']['active_ledger_by_branch']['$B']")"
    done

    python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); h=s["hotel"]; c=s["clinic"]
v=lambda ok,m: print(("PASS " if ok else "FAIL ")+m)
v(s["server_errors"]==0, "no 5xx, deadlock 40P01 or transport error (%d: %s)" % (s["server_errors"], s["server_error_samples"][:5]))
v(s["rate_limited_429"]==0, "no 429 rate-limit interference (%d)" % s["rate_limited_429"])
v(s["setup"]["final_errors"]==0 and not s["phase_errors"], "setup and phases completed cleanly (%s)" % s["phase_errors"])
v(h["mutations"]["accepted_200"]>0 and h["mutations"]["rejected_zero_409"]>0 and h["mutations"]["accepted_zero_violation"]==0,
  "hotel capacity mutations exercised both 200 and below-booked 409 (200=%d, zero409=%d, violations=%d)" % (h["mutations"]["accepted_200"], h["mutations"]["rejected_zero_409"], h["mutations"]["accepted_zero_violation"]))
v(c["mutations"]["accepted_200"]>0 and c["mutations"]["rejected_zero_409"]>0 and c["mutations"]["accepted_zero_violation"]==0,
  "clinic capacity mutations exercised both 200 and below-booked 409 (200=%d, zero409=%d, violations=%d)" % (c["mutations"]["accepted_200"], c["mutations"]["rejected_zero_409"], c["mutations"]["accepted_zero_violation"]))
v(h["bookings"]["accepted_201"]>0 and h["cancels"]["ok_200"]>0,
  "hotel wave actually raced bookings (%d) and cancels (%d)" % (h["bookings"]["accepted_201"], h["cancels"]["ok_200"]))
v(c["bookings"]["accepted_201"]>0 and c["cancels"]["ok_200"]>0 and c["reschedules"]["ok_200"]>0,
  "clinic wave actually raced bookings (%d), cancels (%d), reschedules (%d)" % (c["bookings"]["accepted_201"], c["cancels"]["ok_200"], c["reschedules"]["ok_200"]))
odd={k: o for k, o in (("hotel."+n, h[n]["other"]) for n in ("bookings","cancels","mutations")) if o}
odd.update({k: o for k, o in (("clinic."+n, c[n]["other"]) for n in ("bookings","cancels","reschedules","mutations")) if o})
v(not odd, "every call answered its success code, 409 or a counted error, no other status (%s)" % odd)
k=s["counters"]
v(k["branch_mismatch"]==0 and k["missing_id"]==0, "every 201 echoed its branch and an id (branch_mismatch %d, missing_id %d)" % (k["branch_mismatch"], k["missing_id"]))' "$S"
  } | tee "$OUT/capacity-verdict.txt"
  end_scenario "$OUT/capacity-verdict.txt"
fi

ensure_branches "$LOAD_BRANCHES"
echo "== fixture: $USERS owners through the API"
docker run --rm --network host --cpuset-cpus "$GEN_CPUS" \
  --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
  node:24-bookworm-slim node /load/fixture.mjs "$BASE" "$USERS" /out/fixture.json

docker image inspect pet-load-locust:2.44.4 >/dev/null 2>&1 || {
  echo "== building the generator image (Locust 2.44.4)"
  printf 'FROM python:3.12-slim\nRUN pip install --no-cache-dir locust==2.44.4\n' | docker build -q -t pet-load-locust:2.44.4 - >/dev/null
}

cat > "$OUT/manifest.json" <<EOF
{"stages":[$STAGES],"stage_seconds":$STAGE_SECONDS,"spawn_rate":$SPAWN_RATE,"users":$USERS,"branches":$LOAD_BRANCHES,
 "arch":"$ARCH","fault":"$FAULT","fault_at":$FAULT_AT,"fault_seconds":$FAULT_SECONDS,"user_groups":$([ "$FAULT" = none ] && echo false || echo true),
 "size":"$SIZE","route":"$ROUTE","local_read_auth":$LOCAL_READ_AUTH,"local_read_max_age_ms":$LOCAL_READ_MAX_AGE_MS,"core_replicas":$(env_get CORE_API_REPLICAS),"clinic_replicas":$(env_get CLINIC_API_REPLICAS),"generator_cpus":"$GEN_CPUS","generator_processes":$GEN_PROCS,"server_cpus":"$SERVER_CPUS","nproc":$NCPU,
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
# The fault (if any) runs beside the load; fault.json keeps its wall-clock window for fault-report.py.
wait_healthy() { local i; for i in $(seq 1 120); do [ "$(docker inspect -f '{{.State.Health.Status}}' "$1" 2>/dev/null)" = healthy ] && return 0; sleep 1; done; return 1; }
# The window is what actually happened, never when a command was issued: for the lock, from the moment the database
# granted it to the moment before COMMIT (clock_timestamp() inside the transaction; containers share the host clock);
# for the restart, from the first restart to the last replica healthy, each one checked to have a new start time. Any
# doubt sets detail to something other than "ok", and fault-report.py then marks the run INVALID.
fault_job() {
  local start=0 end=0 detail=ok id service db out before after n=0
  sleep "$FAULT_AT"
  case "$FAULT" in
    clinic-lock)
      if [ "$ARCH" = split ]; then db=(clinic-postgres psql -U clinic -d nipopeto_clinic); else db=(postgres psql -U nipopeto -d nipopeto); fi
      if out=$(compose exec -T "${db[@]}" -v ON_ERROR_STOP=1 -qtA -c "SET lock_timeout = '20s'" \
        -c "BEGIN; LOCK TABLE appointments, medical_records IN ACCESS EXCLUSIVE MODE; SELECT 'locked ' || extract(epoch FROM clock_timestamp()); SELECT pg_sleep($FAULT_SECONDS); SELECT 'release ' || extract(epoch FROM clock_timestamp()); COMMIT;" \
        2>"$OUT/fault.err"); then
        start=$(sed -n 's/^locked \([0-9.]*\)$/\1/p' <<<"$out"); end=$(sed -n 's/^release \([0-9.]*\)$/\1/p' <<<"$out")
        [ -n "$start" ] && [ -n "$end" ] || { detail="lock taken but its window was not read"; start=0; end=0; }
      else
        detail="lock failed: $(head -c 200 "$OUT/fault.err" | tr -d '"\n')"
      fi ;;
    clinic-restart)
      if [ "$ARCH" = split ]; then service=clinic-api; else service=api; fi
      start=$(date +%s.%N)
      for id in $(compose ps -q "$service"); do
        n=$((n + 1))
        before=$(docker inspect -f '{{.State.StartedAt}}' "$id")
        docker restart -t 10 "$id" >/dev/null && wait_healthy "$id" || { detail="$service $id did not come back healthy"; continue; }
        after=$(docker inspect -f '{{.State.StartedAt}}' "$id")
        [ "$after" != "$before" ] || detail="$service $id was not restarted"
      done
      end=$(date +%s.%N)
      [ "$n" -ge 2 ] || detail="expected at least 2 $service replicas, found $n" ;;
  esac
  printf '{"fault":"%s","arch":"%s","start":%s,"end":%s,"detail":"%s"}\n' "$FAULT" "$ARCH" "$start" "$end" "$detail" > "$OUT/fault.json"
}
if [ "$FAULT" != none ]; then fault_job & FAULT_PID=$!; fi
set +e
docker run --rm --name pet-load-gen --network host --cpuset-cpus "$GEN_CPUS" \
  --mount "type=bind,source=$LOAD_DIR,target=/load,readonly" --mount "type=bind,source=$OUT,target=/out" \
  -e LOAD_FIXTURE=/out/fixture.json -e LOAD_REQUESTS=/out/requests.csv -e LOAD_START_FILE=/out/start.txt \
  -e LOAD_STAGES="$STAGES" -e LOAD_STAGE_SECONDS="$STAGE_SECONDS" -e LOAD_SPAWN_RATE="$SPAWN_RATE" -e LOAD_GEN_PROCS="$GEN_PROCS" \
  -e LOAD_BRANCHES="$LOAD_BRANCHES" -e LOAD_USER_GROUPS="$([ "$FAULT" = none ] && echo 0 || echo 1)" \
  pet-load-locust:2.44.4 locust -f /load/locustfile.py --headless --host "$BASE" --only-summary $([ "$GEN_PROCS" -gt 1 ] && echo --processes "$GEN_PROCS") > "$OUT/locust.log" 2>&1
echo "locust exit $? (non-zero when any request failed)" >> "$OUT/locust.log"
[ -n "$FAULT_PID" ] && wait "$FAULT_PID"
FAULT_PID=
set -e
kill "$SAMPLER" 2>/dev/null || true; SAMPLER=

echo "== report"
python3 -I "$LOAD_DIR/analyze.py" "$OUT" | tee "$OUT/summary.txt"
# How much the clinical path still leans on Core when the gateway skips it: Core's /internal calls (Clinic's directory
# checks, and any other service call) against Clinic's requests over the load window, from Prometheus.
if [ "$ARCH" = split ]; then
  WINDOW=$(( $(date +%s) - $(cut -d. -f1 "$OUT/start.txt") ))
  prom() {
    compose exec -T prometheus wget -qO- "http://127.0.0.1:9090/api/v1/query?query=$(python3 -I -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "$1")" 2>/dev/null       | python3 -I -c 'import json,sys;r=json.load(sys.stdin)["data"]["result"];print(round(float(r[0]["value"][1])) if r else 0)' 2>/dev/null || echo n/a
  }
  {
    echo "INFO route $ROUTE, $(env_get CORE_API_REPLICAS) Core + $(env_get CLINIC_API_REPLICAS) Clinic"
    echo "INFO Core /internal calls during the load: $(prom "sum(increase(pet_http_duration_seconds_count{job=\"core\",route=\"/internal/:scope\"}[${WINDOW}s]))")"
    echo "INFO Clinic requests during the load: $(prom "sum(increase(pet_http_duration_seconds_count{job=\"clinic\",route!~\"/health.*|/metrics\"}[${WINDOW}s]))")"
    if [ "$LOCAL_READ_AUTH" = 1 ]; then
      echo "INFO Clinic reads decided locally: $(prom "sum(increase(pet_local_read_authorizations_total{job=\"clinic\"}[${WINDOW}s]))"), sent to Core: $(prom "sum(increase(pet_local_read_fallbacks_total{job=\"clinic\"}[${WINDOW}s]))")"
    fi
  } | tee -a "$OUT/summary.txt"
fi
# Where the load's bookings (the 2099+ grid) landed, per branch, and whether any slot went above its capacity.
if [ "$ARCH" = split ]; then
  compose exec -T clinic-postgres psql -U clinic -d nipopeto_clinic -tA -F ' ' -c \
    "SELECT 'INFO branch ' || branch_id || ': ' || count(*) || ' appointments booked by the load' FROM appointments WHERE appointment_date >= DATE '2099-01-01' GROUP BY branch_id ORDER BY branch_id" \
    | tee -a "$OUT/summary.txt" || true
  compose exec -T clinic-postgres psql -U clinic -d nipopeto_clinic -tA -c \
    "SELECT 'INFO slots above capacity: ' || count(*) FROM appointment_slot_usage WHERE booked > capacity" | tee -a "$OUT/summary.txt" || true
else
  # Legacy: the bookings are in Core's database; a reply from Clinic here would mean Clinic was still in the path.
  compose exec -T postgres psql -U nipopeto -d nipopeto -tA -c \
    "SELECT 'INFO legacy: ' || count(*) || ' appointments booked by the load in Core''s database' FROM appointments WHERE appointment_date >= DATE '2099-01-01'" \
    | tee -a "$OUT/summary.txt" || true
fi
if [ "$FAULT" != none ]; then
  echo "== fault report ($FAULT, $ARCH)"
  # The verdict is the RESULT line (ISOLATED, NOT ISOLATED or INVALID); a run is not a failure of this script.
  python3 -I "$LOAD_DIR/fault-report.py" "$OUT" | tee "$OUT/fault-report.txt" || true
  # Where the failed requests came from, so a fault run explains itself: Core's circuit transitions (fixed fields,
  # with time), the clinic-gateway's upstream errors and the 503 answers per instance. No request data is kept.
  {
    echo "== circuit transitions (api, core-billing)"
    compose logs -t --no-color api core-billing 2>/dev/null | grep -E '"code":"CIRCUIT_' || true
    echo "== clinic-gateway upstream errors"
    compose logs --no-color --no-log-prefix clinic-gateway 2>/dev/null \
      | grep -oE 'connect\(\) failed \([0-9]+: [^)]*\)|upstream prematurely closed connection|upstream timed out \([0-9]+: [^)]*\)|no live upstreams' \
      | sort | uniq -c || true
    echo "== 503 answers per instance (api, clinic-api)"
    compose logs --no-color --no-log-prefix api clinic-api 2>/dev/null | grep -F '"status":503' \
      | grep -oE '"instance":"[^"]*"' | sort | uniq -c || true
  } > "$OUT/fault-logs.txt"
  cat "$OUT/fault-logs.txt"
fi
