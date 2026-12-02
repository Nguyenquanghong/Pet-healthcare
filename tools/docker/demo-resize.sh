# Shared by deploy/vm/install.sh and the local Bash-mock resize test.
# The caller supplies compose(), has set -euo pipefail, and creates the private state directory.
demo_upstream_membership() {
  local core clinic
  core=$(compose ps -q api | LC_ALL=C sort) || return
  clinic=$(compose ps -q clinic-api | LC_ALL=C sort) || return
  if [ -z "$core" ] || [ -z "$clinic" ]; then
    echo "demo resize: Core or Clinic has no running container after up --wait" >&2
    return 1
  fi
  printf 'api\n%s\nclinic-api\n%s\n' "$core" "$clinic"
}

demo_apply_update() {
  local state_file=$1 desired confirmed temporary
  compose up --build -d --wait --wait-timeout 900 || return
  desired=$(demo_upstream_membership) || return

  # Persist only a completely refreshed pool. A failed refresh must be retried even
  # when the next install sees the already-scaled containers unchanged.
  if [ -f "$state_file" ] && [ "$(cat -- "$state_file")" = "$desired" ]; then
    echo "== Core/Clinic containers unchanged; proxy refresh already completed"
    return 0
  fi

  # max_fails=0 deliberately remains in clinic-gateway: passive failure marking
  # previously excluded a healthy, restarted replica. Flush old DNS peers and
  # keepalive sockets here instead. These restarts can interrupt requests.
  echo "== refreshing Clinic upstreams, then the frontend (brief interruption possible)"
  compose restart --no-deps clinic-gateway || return
  compose up -d --no-deps --no-recreate --wait --wait-timeout 90 clinic-gateway || return
  compose restart --no-deps frontend || return
  compose up -d --no-deps --no-recreate --wait --wait-timeout 90 frontend || return

  confirmed=$(demo_upstream_membership) || return
  if [ "$confirmed" != "$desired" ]; then
    echo "demo resize: Core/Clinic containers changed during proxy refresh; rerun install" >&2
    return 1
  fi
  temporary="$state_file.tmp.$$"
  (umask 077; printf '%s\n' "$desired" > "$temporary") || return
  mv -f -- "$temporary" "$state_file" || return
}
