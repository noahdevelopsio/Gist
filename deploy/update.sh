#!/usr/bin/env bash
# Deploy the latest main branch to the VPS. Run as root.
set -euo pipefail

cd /opt/gist
git fetch origin main
git reset --hard origin/main
npm ci --omit=dev --workspace server
bash deploy/update-country-db.sh || echo "Country database refresh failed; continuing with existing data."
install -m 644 deploy/gist.service /etc/systemd/system/gist.service
systemctl daemon-reload
systemctl restart gist

sleep 2
curl -fsS http://127.0.0.1:8787/health && echo " - Gist is running $(git rev-parse --short HEAD)"
