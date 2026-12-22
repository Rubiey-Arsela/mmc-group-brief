# MMC Group Brief

The Daily Brief (GSC media monitoring) and the Weekly Brief (strategic intelligence) for MMC Group and the Albukhary Group, in one access-controlled web app. The MMC logo is the brand mark, and the app is powered by Arsela.

This app stands alone. It has its own Cloudflare Pages project, D1 database and R2 bucket. It reads nothing from the Maida Vale Weekly Brief and writes nothing to it. Two Maida Vale editions (W36, W37) serve as *representative* weekly content, labelled that way in the app. They are kept out of this repository, in the git-ignored `seed/local/`, and load into local databases only.

## What is in it

| Area | Notes |
|---|---|
| Daily Brief | Calendar and previous/next navigation. Executive summary, plus a full report with GSC's 8 sections (MMC first). Card, table and wording views. "What changed since the previous edition", related earlier coverage, and grouped repeat coverage (every source record is kept). Missing media tables show as *not supplied*, never as zero. |
| Weekly Brief | Week selector. MMC-at-a-glance, executive summary, ranked speed read, sector heat, MMC-first sections, regulatory changes, Macro Pulse with validated series, and the watchlist. |
| Ask / Search | Retrieval only. Every answer quotes approved editions, with the edition date and source; nothing is generated. Thin evidence returns "not enough information". |
| Trends | Stories per edition by group, most-covered companies, recurring weekly developments. Charts have legends, tooltips and table views. |
| Admin | Import daily reports (paste, .txt/.eml/.html/.pdf) with a preview and checks before saving. Weekly PDF upload into the template, as a draft (needs an OpenAI-compatible key). Workflow: draft → submit → approve → publish, plus withdraw, restore and revert. Also: company taxonomy, allowed email domains, access codes and sessions, reader analytics with a search-topic word cloud, and the audit log. |
| Exports | Word (summary/full), print/PDF, and protected share links (WhatsApp, Telegram, email, copy). A share link always needs sign-in. |

## Access model

* **Sign-in = work email + access code.** The email must be on an allowed domain. These start as `arselaresources.com.au` and `mmc.com.my`, and a platform admin can change them in Admin → Access codes. Any other domain is refused, even with a valid code.
* Email addresses are **self-declared, not verified.** The domain rule limits who can use a code; it does not prove identity. For staff this is handled by **personal codes**: a code bound to one email works only with that address. Staff codes are always generated (12 characters). A *chosen* short code, such as a shared reader PIN, is limited to reader access, unless a platform admin explicitly allows a short code bound to one email (`create-code.mjs --allow-short-staff --email …`).
* Every API checks entitlements on the server: report content, search, Ask, exports, attachments and share links are filtered by the code's companies (MMC / Albukhary), report types and roles. Codes and session tokens are stored only as SHA-256 hashes. Revoking or rotating a code ends its sessions immediately. Sign-in is rate-limited, and every sign-in, failure, export and change is audited.
* Roles: reader, GSC editor, GSC approver/publisher, Maida Vale editor/publisher, workspace admin, platform admin.

## Project layout

```
src/index.ts          routes (Hono) — pages, reader API, admin API
src/lib/              auth, editions (filtering/views), ask, importer, weeklyPdf, export, util, types
src/ui/               login.html, app.html (shells)
public/static/        app.js (client), app.css (Arsela tokens), MMC + Arsela logos, fonts (OFL)
migrations/           0001 schema · 0002 taxonomy · 0003 (empty: demo content now in seed/local/) · 0004 email domains
seed/                 taxonomy.mjs, daily-demo.mjs (placeholders/illustrative)
seed/local/           git-ignored — real GSC text, the representative weekly editions and demo.sql; never commit
scripts/              build-seed, create-code, load-gsc, load-digest, restore-backup, deploy-worker, e2e
```

## Local development

```bash
npm install
```

```bash
cp .dev.vars.example .dev.vars   # set BOOTSTRAP_ADMIN_CODE (12+ characters); optional OPENAI_* keys
```

```bash
npm run build && npm run db:migrate:local
```

```bash
npx wrangler pages dev dist --port 8788
```

The bootstrap admin code works only until a real platform-admin code exists. To load real GSC text kept in `seed/local/` (one or more reports, newest first):

```bash
MMCB_EMAIL=you@arselaresources.com.au MMCB_ADMIN_CODE=... node scripts/load-gsc.mjs --base http://127.0.0.1:8788 --file seed/local/gsc.txt --dates 2026-12-18,2026-12-17 --publish
```

Loading the wider business news digest works the same way: `node scripts/load-digest.mjs --base <url> --file seed/local/digest.pdf --publish`. In a cloud session, set `NODE_USE_ENV_PROXY=1` so Node's fetch uses the proxy.

Tests (the server must be running; this creates and then revokes throw-away codes):

```bash
MMCB_ADMIN_CODE=... node scripts/e2e.mjs --shots ./shots
```

```bash
npm run typecheck
```

## Changing seed content

`migrations/0002` is generated: edit `seed/*.mjs` and run `npm run seed:build`. The same command writes `seed/local/demo.sql` (demo daily editions, plus the representative weekly editions if `seed/local/maida-vale-w36-w37.json` is present). It is for local databases only: `npx wrangler d1 execute mmc-group-brief-db --local --file seed/local/demo.sql`. Once a database has applied a migration, add a **new** migration for later changes rather than editing it.

## Deployment (Cloudflare)

1. Create the resources (one-time):

```bash
npx wrangler d1 create mmc-group-brief-db
```

```bash
npx wrangler r2 bucket create mmc-group-brief-files
```

```bash
npx wrangler pages project create mmc-group-brief --production-branch main
```

2. Put the D1 `database_id` into `wrangler.jsonc`, set `APP_ENV` (`demo` or `production`), then apply the migrations:

```bash
npm run db:migrate:remote
```

3. Secrets. These stay server-side and are never in the repo:

```bash
npx wrangler pages secret put BOOTSTRAP_ADMIN_CODE --project-name mmc-group-brief
```

Optional: `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL` (weekly PDF extraction and Brief/Insight drafting) and `GEMINI_API_KEY`.

4. Issue the first codes straight into D1. Each code is printed once:

```bash
node scripts/create-code.mjs --remote --config wrangler.worker.json --label "Platform admin — <name>" --roles platform_admin --email <work email>
```

```bash
node scripts/create-code.mjs --remote --config wrangler.worker.json --label "MMC Daily Brief readers" --roles reader --types daily --code <chosen code>
```

5. Deploy. The live review site is a Worker with static files embedded: `CLOUDFLARE_ACCOUNT_ID=... ./scripts/deploy-worker.sh`. It creates or reuses its own D1 and R2, applies migrations and deploys to `https://mmc-group-brief.<subdomain>.workers.dev`. For Pages instead: `npm run deploy`. In Claude cloud sessions `wrangler pages deploy` fails at the asset upload step, because the network proxy replaces the upload token. There, upload the built `_worker.js` with static files embedded through the Pages deployments API instead.

Rollback: Pages keeps previous deployments, so you can promote an older one from the dashboard. Editions keep every published version: use Admin → Editions → Restore.

## Backups

The Worker backs up the whole database every day at 02:30 MYT (cron `30 18 * * *` UTC, set in `scripts/deploy-worker.sh`). Each snapshot is one gzipped JSON file in the app's private R2 bucket, at `backups/auto/YYYY-MM-DD/mmc-group-brief-db.json.gz`. Snapshots older than 30 days are deleted. Every run is written to the audit log. Platform admins can list snapshots (`GET /api/admin/backups`) or run one now (`POST /api/admin/backups/run`). D1's own point-in-time recovery (Time Travel) is also available.

To restore, download a snapshot and turn it into SQL, check it, then load it:

```bash
npx wrangler r2 object get mmc-group-brief-files/backups/auto/2026-12-23/mmc-group-brief-db.json.gz --remote --config wrangler.worker.json --file snap.json.gz
```

```bash
node scripts/restore-backup.mjs snap.json.gz restore.sql
```

```bash
npx wrangler d1 execute <database> --remote --config wrangler.worker.json --file restore.sql
```

The SQL replaces each table's rows with the snapshot's. It holds every record (emails, notes, hashed codes): keep it private, never commit it, and delete it after use.

## To confirm before production

* **Isentia links**: GSC's highlights link to licensed Isentia articles. Readers may need a subscription, and the links can expire. Redistribution rights need GSC's confirmation. The app labels these links "Isentia · licensed".
* **Group membership**: MMC companies follow mmc.com.my as checked on 18 Dec 2026; for example, Kontena Nasional is under MMC Ports & Logistics there. MMC Land still needs confirmation, and so does the Albukhary list (Boustead Plantations under Tradewinds, and others). Companies marked "to confirm" can be edited in Admin → Companies.
* **Identity**: email + code is a demo-grade control. For production, use Microsoft Entra / Google sign-in for MMC, or "Sign in with Arsela" once mmc.com.my is an approved domain there.
* Weekly content is Maida Vale's. Confirm how it may be shown to MMC readers, and who publishes it.
* The sample analytics events are flagged as samples and can be purged from Admin → Reader analytics.
