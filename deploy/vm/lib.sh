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

# EXTRA_COMPOSE: one more overlay, used only by the load project (deploy/vm/load/run.sh).
# TLS_DOMAIN in the env file (install.sh --public-url https://...) adds the HTTPS overlay.
compose() {
  local tls=
  [ -f "$ENV_FILE" ] && [ -n "$(env_get TLS_DOMAIN)" ] && tls=deploy/vm/docker-compose.tls.yml
  docker compose -p "$PROJECT" --env-file "$ENV_FILE" \
    -f docker-compose.yml -f docker-compose.phase2.yml -f deploy/vm/docker-compose.vm.yml \
    ${tls:+-f "$tls"} ${EXTRA_COMPOSE:+-f "$EXTRA_COMPOSE"} "$@"
}

in_repo_root() {
  [ -f docker-compose.yml ] && [ -f docker-compose.phase2.yml ] && [ -f deploy/vm/docker-compose.vm.yml ] \
    || fail "run from the repository root (the folder with docker-compose.yml)."
}
