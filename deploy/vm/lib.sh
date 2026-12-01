# Shared by deploy/vm/*.sh (sourced, not run). Expects to be sourced from the repository root.
PROJECT=${PROJECT:-pet-demo}
ENV_FILE=${ENV_FILE:-.env.docker}

fail() { echo "deploy/vm: $*" >&2; exit 1; }

# Docker Desktop on Windows (Git Bash, used only to test these scripts) needs D:/... paths and no MSYS rewriting.
export MSYS_NO_PATHCONV=1
host_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }

# Value of KEY in the env file, without the single quotes prepare-phase2.mjs writes. Never printed by the scripts.
env_get() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | sed "s/^'\(.*\)'\$/\1/"; }

# Set a non-secret KEY in the env file in place (or append it). Values here never contain '|'.
env_set() {
  if grep -q "^$1=" "$ENV_FILE"; then sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"; else printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"; fi
}

# EXTRA_COMPOSE: more overlays (space-separated paths), used only by the load project (deploy/vm/load/run.sh).
# TLS_DOMAIN in the env file (install.sh --public-url https://...) adds the HTTPS overlay.
compose() {
  local tls= f extra=()
  [ -f "$ENV_FILE" ] && [ -n "$(env_get TLS_DOMAIN)" ] && tls=deploy/vm/docker-compose.tls.yml
  for f in ${EXTRA_COMPOSE:-}; do extra+=(-f "$f"); done
  docker compose -p "$PROJECT" --env-file "$ENV_FILE" \
    -f docker-compose.yml -f docker-compose.phase2.yml -f deploy/vm/docker-compose.vm.yml \
    ${tls:+-f "$tls"} ${extra[@]+"${extra[@]}"} "$@"
}

in_repo_root() {
  [ -f docker-compose.yml ] && [ -f docker-compose.phase2.yml ] && [ -f deploy/vm/docker-compose.vm.yml ] \
    || fail "run from the repository root (the folder with docker-compose.yml)."
}

# HTTPS certificates live in a Docker volume owned by the frontend's container user (uid/gid 101), not on the host
# filesystem: on the VM gid 101 is the host group lxd (user ubuntu is in it), so a host directory readable by gid 101
# would hand the private key to that group. Only root (docker) and the container read the volume.
TLS_VOLUME=pet-tls-certs
# tls_install_volume <fullchain.pem> <privkey.pem>: copy (following symlinks) into the volume, key mode 600.
tls_install_volume() {
  docker volume create "$TLS_VOLUME" >/dev/null
  docker run --rm -v "$TLS_VOLUME:/tls" \
    -v "$(readlink -f "$1"):/src/fullchain.pem:ro" -v "$(readlink -f "$2"):/src/privkey.pem:ro" alpine:3.20 \
    sh -c 'cp /src/fullchain.pem /tls/fullchain.pem.new && cp /src/privkey.pem /tls/privkey.pem.new \
      && chown 101:101 /tls/*.new && chmod 644 /tls/fullchain.pem.new && chmod 600 /tls/privkey.pem.new \
      && mv /tls/fullchain.pem.new /tls/fullchain.pem && mv /tls/privkey.pem.new /tls/privkey.pem'
}
tls_volume_has_cert() { docker run --rm -v "$TLS_VOLUME:/tls:ro" alpine:3.20 test -s /tls/fullchain.pem 2>/dev/null; }
# Values written into a root cron line: letters, digits and _ . / - only, so a quote, %, or newline cannot change the
# command cron runs.
cron_safe() { local v; for v in "$@"; do [[ "$v" =~ ^[A-Za-z0-9_./-]+$ ]] || fail "unsafe value for a cron line: '$v'"; done; }
