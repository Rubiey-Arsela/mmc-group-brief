#!/usr/bin/env bash
# MMC Group Brief: deploy as a Cloudflare Worker (static files embedded). Safe to run again.
# Creates its own D1 database and R2 bucket if missing (never touches other apps' resources),
# applies migrations, and deploys. Needs a Cloudflare API token with Workers, D1 and R2 edit:
#   - in a Claude cloud session the proxy supplies it (a dummy value is used here), or
#   - on a computer: export CLOUDFLARE_API_TOKEN=... first.
set -euo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_SEND_METRICS=false
export CLOUDFLARE_API_TOKEN="${CLOUDFLARE_API_TOKEN:-proxy-supplied-token}"
ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:?set CLOUDFLARE_ACCOUNT_ID}"
export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID"
NAME="${WORKER_NAME:-mmc-group-brief}"
DB="${D1_NAME:-mmc-group-brief-db}"
BUCKET="${R2_NAME:-mmc-group-brief-files}"
API=https://api.cloudflare.com/client/v4
cf() { curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'content-type: application/json' "$@"; }
js() { node -e "const j=JSON.parse(require('fs').readFileSync(0));$1"; }

DB_ID=$(cf "$API/accounts/$ACCOUNT_ID/d1/database?name=$DB" | js "const d=(j.result||[]).find(x=>x.name==='$DB');console.log(d?d.uuid:'')")
if [ -z "$DB_ID" ]; then
  DB_ID=$(cf -X POST "$API/accounts/$ACCOUNT_ID/d1/database" --data "{\"name\":\"$DB\"}" | js "if(!j.success){console.error(JSON.stringify(j.errors));process.exit(1)}console.log(j.result.uuid)")
fi
echo "D1 $DB: $DB_ID"
if ! cf "$API/accounts/$ACCOUNT_ID/r2/buckets/$BUCKET" | js "process.exit(j.success?0:1)"; then
  cf -X POST "$API/accounts/$ACCOUNT_ID/r2/buckets" --data "{\"name\":\"$BUCKET\"}" | js "if(!j.success){console.error(JSON.stringify(j.errors));process.exit(1)}"
fi
echo "R2 $BUCKET: ready"

cat > wrangler.worker.json <<JSON
{
  "name": "$NAME",
  "main": "dist/_worker.js",
  "no_bundle": true,
  "compatibility_date": "2026-01-01",
  "compatibility_flags": ["nodejs_compat"],
  "workers_dev": true,
  "d1_databases": [{ "binding": "DB", "database_name": "$DB", "database_id": "$DB_ID", "migrations_dir": "migrations" }],
  "r2_buckets": [{ "binding": "R2", "bucket_name": "$BUCKET" }],
  "ai": { "binding": "AI" },
  "triggers": { "crons": ["30 18 * * *"] },
  "vars": { "APP_ENV": "${APP_ENV:-demo}" }
}
JSON

node scripts/embed-static.mjs
trap 'node scripts/embed-static.mjs --clear' EXIT
npx vite build --logLevel warn
npx wrangler d1 migrations apply "$DB" --remote --config wrangler.worker.json
npx wrangler deploy --config wrangler.worker.json
SUB=$(cf "$API/accounts/$ACCOUNT_ID/workers/subdomain" | js "console.log(j.result&&j.result.subdomain||'')")
echo "Link: https://$NAME.$SUB.workers.dev"
