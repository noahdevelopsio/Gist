#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 VPS for the Gist server. Run as root.
# Safe to run again: steps that are already done are skipped.
set -euo pipefail

REPO="${REPO:-https://github.com/noahdevelopsio/Gist.git}"
NODE_MAJOR="${NODE_MAJOR:-24}"

apt-get update
apt-get install -y curl git ca-certificates gnupg ufw unattended-upgrades

if ! node --version 2>/dev/null | grep -q "^v${NODE_MAJOR}\."; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
fi

if ! command -v cloudflared >/dev/null; then
  mkdir -p --mode=0755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
    > /etc/apt/sources.list.d/cloudflared.list
  apt-get update
  apt-get install -y cloudflared
fi

id gist >/dev/null 2>&1 || useradd --system --home /opt/gist --shell /usr/sbin/nologin gist
install -d -o gist -g gist -m 750 /var/lib/gist
install -d -m 755 /etc/gist

if [ ! -d /opt/gist/.git ]; then
  git clone "$REPO" /opt/gist
fi
cd /opt/gist
npm ci --omit=dev --workspace server
bash deploy/update-country-db.sh || echo "Country database refresh failed; continuing without new country data."

if [ ! -f /etc/gist/gist.env ]; then
  install -m 600 deploy/gist.env.example /etc/gist/gist.env
  echo ">>> Created /etc/gist/gist.env. Fill it in, then run: systemctl restart gist"
fi

install -m 644 deploy/gist.service /etc/systemd/system/gist.service
systemctl daemon-reload
systemctl enable gist

# Cloudflare Tunnel connects outwards, so only SSH needs to be open.
ufw allow OpenSSH
ufw --force enable

echo
echo "Done. Next:"
echo "  1. Edit /etc/gist/gist.env and run: systemctl restart gist"
echo "  2. Check it: curl http://127.0.0.1:8787/health   (should print ok)"
echo "  3. Install the tunnel with the token from the Cloudflare dashboard:"
echo "       cloudflared service install <TOKEN>"
