#!/usr/bin/env bash
# Off-VM copy of the backups (deploy/vm/backup.sh), run on a machine other than the VM (Git Bash or Linux):
#   bash deploy/vm/pull-backups.sh <ssh key> <user@host> <local directory> [how many, default 3]
# Copies the newest complete backups (those with SHA256SUMS) not here yet. Each copy is unpacked into <stamp>.partial
# and renamed only after its sha256 sums verify here, so a copy under its final name is always a verified one; a copy
# that does not verify is deleted and the script fails. With this, the loss of the VM's disk costs at most the time
# since the last pull. The copies hold the demo databases (password hashes included): keep the local directory
# private and out of Git.
set -euo pipefail
KEY=${1:?ssh key}; HOST=${2:?user@host}; LOCAL=${3:?local directory}; N=${4:-3}
[[ "$N" =~ ^[1-9][0-9]*$ ]] || { echo "how many must be a whole number >= 1" >&2; exit 2; }
REMOTE_DIR=/var/backups/pet-healthcare
ssh_vm() { ssh -i "$KEY" -o BatchMode=yes "$HOST" "$@"; }
mkdir -p "$LOCAL"
trap 'rm -rf "${LOCAL:?}"/*.partial "${LOCAL:?}"/*.tar' EXIT
# A failing ssh (key, host down, sudo asking for a password) stops the script here instead of copying nothing.
# Only names that look like stamps: an in-progress <stamp>.partial on the VM never matches.
ALL=$(ssh_vm "sudo sh -c 'for d in $REMOTE_DIR/[0-9]*Z; do [ -f \"\$d/SHA256SUMS\" ] && basename \"\$d\"; done; true'")
LIST=$(printf '%s\n' "$ALL" | grep -E '^[0-9]{8}T[0-9]{6}Z$' | sort | tail -n "$N" || true)
[ -n "$LIST" ] || { echo "no complete backup on the VM" >&2; exit 1; }
NEWEST=$(printf '%s\n' "$LIST" | tail -n 1)
for stamp in $LIST; do
  if [ -f "$LOCAL/$stamp/SHA256SUMS" ]; then echo "have $stamp"; continue; fi
  rm -rf "${LOCAL:?}/$stamp" "${LOCAL:?}/$stamp.partial"
  mkdir "$LOCAL/$stamp.partial"
  # One tar stream over ssh, read by root on the VM (the backups are root only), unpacked here.
  # --force-local: Git Bash's tar would otherwise read a "D:/..." path as a remote host.
  ssh_vm "sudo tar cf - -C $REMOTE_DIR/$stamp ." > "$LOCAL/$stamp.tar"
  tar --force-local -xf "$LOCAL/$stamp.tar" -C "$LOCAL/$stamp.partial"
  rm -f "$LOCAL/$stamp.tar"
  if ( cd "$LOCAL/$stamp.partial" && sha256sum -c --quiet SHA256SUMS ); then
    mv "$LOCAL/$stamp.partial" "$LOCAL/$stamp"
    echo "pulled $stamp (sha256 ok)"
  else
    echo "copy of $stamp does not verify; deleted" >&2
    exit 1
  fi
done
# The VM's newest complete backup should be at most about two hours old (hourly cron).
AGE_H=$(( ( $(date -u +%s) - $(date -u -d "$(sed -E 's/^(....)(..)(..)T(..)(..)(..)Z$/\1-\2-\3T\4:\5:\6Z/' <<<"$NEWEST")" +%s) ) / 3600 ))
[ "$AGE_H" -le 2 ] || echo "WARN the VM's newest complete backup is $AGE_H h old: is the hourly cron running?" >&2
