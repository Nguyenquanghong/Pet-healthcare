#!/usr/bin/env bash
# Off-VM copy of the backups (deploy/vm/backup.sh), run on a machine other than the VM (Git Bash or Linux):
#   bash deploy/vm/pull-backups.sh <ssh key> <user@host> <local directory> [how many, default 3]
# Copies the newest complete backups (those with SHA256SUMS) not here yet and checks every copy's sha256 here; a copy
# that does not verify is deleted and the script fails, so a broken copy is never mistaken for a good one later.
# With this, the loss of the VM's disk costs at most the time since the last pull. The copies hold the demo
# databases (password hashes included): keep the local directory private and out of Git.
set -euo pipefail
KEY=${1:?ssh key}; HOST=${2:?user@host}; LOCAL=${3:?local directory}; N=${4:-3}
REMOTE_DIR=/var/backups/pet-healthcare
ssh_vm() { ssh -i "$KEY" -o BatchMode=yes "$HOST" "$@"; }
mkdir -p "$LOCAL"
# A failing ssh (key, host down, sudo asking for a password) stops the script here instead of copying nothing.
LIST=$(ssh_vm "sudo sh -c 'for d in $REMOTE_DIR/*/; do [ -f \"\$d/SHA256SUMS\" ] && basename \"\$d\"; done' | sort | tail -n $N")
[ -n "$LIST" ] || { echo "no complete backup on the VM" >&2; exit 1; }
for stamp in $LIST; do
  [[ "$stamp" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || continue
  if [ -f "$LOCAL/$stamp/SHA256SUMS" ]; then echo "have $stamp"; continue; fi
  rm -rf "${LOCAL:?}/$stamp"
  # One tar stream over ssh, read by root on the VM (the backups are root only), unpacked here.
  ssh_vm "sudo tar cf - -C $REMOTE_DIR $stamp" > "$LOCAL/$stamp.tar"
  tar xf "$LOCAL/$stamp.tar" -C "$LOCAL"
  rm -f "$LOCAL/$stamp.tar"
  if ( cd "$LOCAL/$stamp" && sha256sum -c --quiet SHA256SUMS ); then
    echo "pulled $stamp (sha256 ok)"
  else
    rm -rf "${LOCAL:?}/$stamp"
    echo "copy of $stamp does not verify; deleted" >&2
    exit 1
  fi
done
