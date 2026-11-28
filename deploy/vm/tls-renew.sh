#!/usr/bin/env bash
# Let's Encrypt for the HTTPS demo: obtains the certificate of TLS_DOMAIN, or renews it when under 30 days are left,
# through the webroot the frontend serves on port 80 (/etc/pet-tls/acme), installs it into the frontend's certificate
# volume and reloads nginx. No e-mail is sent to Let's Encrypt. install.sh runs it and installs it as a daily cron.
#   sudo bash deploy/vm/tls-renew.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
. deploy/vm/lib.sh
in_repo_root
[ "$(id -u)" = 0 ] || fail "run with sudo."
DOMAIN=$(env_get TLS_DOMAIN)
[ -n "$DOMAIN" ] || fail "TLS_DOMAIN is empty in $ENV_FILE (the demo runs plain HTTP)."
LOG=$(mktemp)
trap 'rm -f "$LOG"' EXIT
if ! docker run --rm -v /etc/letsencrypt:/etc/letsencrypt -v /etc/pet-tls/acme:/var/www/acme certbot/certbot:v2.11.0 \
     certonly --webroot -w /var/www/acme -d "$DOMAIN" --agree-tos --register-unsafely-without-email \
     --non-interactive --keep-until-expiring > "$LOG" 2>&1; then
  tail -n 15 "$LOG"
  fail "Let's Encrypt failed for $DOMAIN (is port 80 reachable from the Internet, does the name resolve here?)"
fi
tls_install_volume "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" "/etc/letsencrypt/live/$DOMAIN/privkey.pem"
compose exec -T frontend nginx -s reload
echo "$(date -u +%FT%TZ) certificate for $DOMAIN installed, $(openssl x509 -noout -enddate -in "/etc/letsencrypt/live/$DOMAIN/fullchain.pem")"
