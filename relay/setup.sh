#!/usr/bin/env bash
# Sets up (or updates) the VOD relay on an Ubuntu or Debian VPS. Safe to run again.
#   sudo bash setup.sh relay.example.com provider.com[,other-provider.com]
#   sudo bash setup.sh relay.example.com '*'      (every provider)
set -euo pipefail
set -f # a provider of * means every provider, not the files here
cd "$(dirname "$0")"

domain="${1:-}"
providers="${2:-}"
origins="${ALLOWED_ORIGINS:-https://tvwebplayer.com,https://www.tvwebplayer.com}"

if [ -z "$domain" ] || [ -z "$providers" ]; then
    echo "Usage: sudo bash setup.sh <relay address> <provider address>[,<another>]"
    echo "   e.g. sudo bash setup.sh relay.tvwebplayer.com provider.com"
    echo "   or, for every provider: sudo bash setup.sh relay.tvwebplayer.com '*'"
    exit 1
fi
[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
domain="${domain#https://}"; domain="${domain%%/*}"

# The certificate can only be issued once the name points here
here="$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')"
points_to="$(getent ahostsv4 "$domain" | awk 'NR==1 {print $1}' || true)"
if [ "$points_to" != "$here" ]; then
    echo "$domain points to ${points_to:-nothing yet}, but this server is $here."
    echo "Add a DNS A record for $domain -> $here (on Cloudflare: \"DNS only\", grey cloud),"
    echo "wait a few minutes, then run this again."
    exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
    echo "Installing Docker…"
    curl -fsSL https://get.docker.com | sh
fi

# Keep the secret between runs, so links already playing go on working
secret="$(sed -n 's/^RELAY_SECRET=//p' .env 2>/dev/null || true)"
agent="$(sed -n 's/^UPSTREAM_USER_AGENT=//p' .env 2>/dev/null || true)"
umask 077
cat > .env <<EOF
RELAY_DOMAIN=$domain
PROVIDER_HOSTS=$providers
ALLOWED_ORIGINS=$origins
RELAY_SECRET=${secret:-$(openssl rand -hex 32)}
UPSTREAM_USER_AGENT=$agent
EOF
chmod 644 server.mjs Caddyfile # read by the containers' own users

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
    ufw allow 80/tcp >/dev/null
    ufw allow 443/tcp >/dev/null
fi

docker compose pull --quiet
docker compose up -d --force-recreate

echo "Waiting for https://$domain …"
for _ in $(seq 1 30); do
    if curl -fsS -m 5 "https://$domain/" 2>/dev/null | grep -q '"ok":true'; then
        echo
        echo "The relay is running. On Vercel, set VITE_VOD_RELAY_URL=https://$domain and redeploy."
        echo "To see who uses it: sudo bash $PWD/usage.sh"
        for provider in ${providers//,/ }; do
            [ "$provider" = "*" ] && continue
            provider="${provider#http*://}"; provider="${provider%%/*}"
            code="$(curl -s -m 10 -o /dev/null -w '%{http_code}' "https://$provider/player_api.php" || true)"
            case "$code" in
                000) echo "Warning: $provider can't be reached from this server. It may block data centres." ;;
                *) echo "$provider answers this server (HTTP $code)." ;;
            esac
        done
        exit 0
    fi
    sleep 3
done

echo "It didn't come up. What the two parts say:"
docker compose logs --tail 20
exit 1
