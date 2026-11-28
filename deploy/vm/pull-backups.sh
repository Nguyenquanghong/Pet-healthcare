#!/usr/bin/env bash
# Off-VM copy of the backups (deploy/vm/backup.sh), run on a machine other than the VM (Git Bash or Linux):
#   bash deploy/vm/pull-backups.sh <ssh key> <user@host> <local directory> [how many, default 3]
# Copies the newest backups the VM does not have locally yet, then checks every copy's sha256 here. With this the
# loss of the VM's disk costs at most the time since the last pull. The copies hold the demo databases (password
# hashes included): keep the local directory private and out of Git.
set -euo pipefail
KEY=${1:?ssh key}; HOST=${2:?user@host}; LOCAL=${3:?local directory}; N=${4:-3}
REMOTE_DIR=/var/backups/pet-healthcare
ssh_vm() { ssh -i "$KEY" -o BatchMode=yes "$HOST" "$@"; }
mkdir -p "$LOCAL"
for stamp in $(ssh_vm "sudo ls -1 $REMOTE_DIR | sort | tail -n $N"); do
  [[ "$stamp" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || continue
  if [ -f "$LOCAL/$stamp/SHA256SUMS" ]; then echo "have $stamp"; continue; fi
  mkdir -p "$LOCAL/$stamp"
  # One tar stream over ssh, read by root on the VM (the backups are root only), unpacked here.
  ssh_vm "sudo tar cf - -C $REMOTE_DIR $stamp" > "$LOCAL/$stamp.tar"
  tar xf "$LOCAL/$stamp.tar" -C "$LOCAL" && rm -f "$LOCAL/$stamp.tar"
  ( cd "$LOCAL/$stamp" && sha256sum -c --quiet SHA256SUMS ) && echo "pulled $stamp (sha256 ok)"
done
