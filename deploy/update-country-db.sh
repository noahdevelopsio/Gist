#!/usr/bin/env bash
# Fetch DB-IP Country Lite into a temporary file and validate before replacing it.
# Failure is non-fatal to deployment; an existing database stays in place.
set -euo pipefail

cd /opt/gist/server
target=/var/lib/gist/country.mmdb
month=$(date -u +%Y-%m)
if [[ -s "$target" && "$(date -u -r "$target" +%Y-%m)" == "$month" ]]; then
  exit 0
fi

tmp=$(mktemp /var/lib/gist/country.mmdb.XXXXXX)
trap 'rm -f -- "$tmp"' EXIT
url="https://download.db-ip.com/free/dbip-country-lite-${month}.mmdb.gz"
curl -fsSL --connect-timeout 10 --max-time 90 "$url" | gzip -dc > "$tmp"
node --input-type=module -e 'import { readFileSync } from "node:fs"; import { Reader } from "maxmind"; const db = new Reader(readFileSync(process.argv[1])); if (!db.get("8.8.8.8")?.country?.iso_code) throw Error("Invalid country database");' "$tmp"
chmod 644 "$tmp"
mv -f -- "$tmp" "$target"
echo "Country database refreshed ($month)"
