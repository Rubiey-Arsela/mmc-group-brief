#!/usr/bin/env node
// Loads GSC daily highlight text into a running MMC Group Brief through its own
// admin API (same parser, checks and audit trail as Admin → Import Daily).
//
//   node scripts/load-gsc.mjs --base http://127.0.0.1:8788 --file seed/local/gsc.txt \
//        --dates 2026-12-18,2026-12-17,2026-12-16,2026-12-15,2026-12-14 [--publish] [--name "GSC Loader"]
//
// The admin access code is read from the MMCB_ADMIN_CODE environment variable
// (never a command-line argument, so it stays out of shell history), and the
// sign-in email (on an allowed domain) from MMCB_EMAIL.
// The file holds one or more reports, newest first; a new report starts at each
// "A. Key highlights…" heading, or at a bare "Key highlights" heading that does
// not follow one. --dates gives the edition date of each report in file order.
// Real GSC content belongs in seed/local/ (git-ignored) and is never committed.
import { readFileSync } from 'node:fs'

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true])
  return acc
}, []))
const base = (args.base || 'http://127.0.0.1:8788').replace(/\/$/, '')
const code = process.env.MMCB_ADMIN_CODE
if (!args.file || !args.dates || !code) {
  console.error('Usage: MMCB_ADMIN_CODE=… node scripts/load-gsc.mjs --base <url> --file <txt> --dates d1,d2,… [--publish]')
  process.exit(1)
}

const lines = readFileSync(args.file, 'utf8').replace(/\r\n?/g, '\n').split('\n')
const blocks = []
let cur = null
for (const line of lines) {
  const t = line.trim()
  const grouped = /^A\.\s*Key highlights/i.test(t)
  const bare = /^Key highlights\s*$/i.test(t) && cur && cur.some((l) => /^[A-C]\.\s*Key highlights/i.test(l.trim()))
  if (!cur || grouped || bare) { cur = []; blocks.push(cur) }
  cur.push(line)
}
const reports = blocks.map((b) => b.join('\n').trim()).filter(Boolean)
const dates = String(args.dates).split(',').map((d) => d.trim())
if (reports.length !== dates.length) {
  console.error(`Found ${reports.length} report blocks but ${dates.length} dates. Nothing was imported.`)
  process.exit(1)
}

let cookie = ''
async function call(path, body, method = 'POST') {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'mmcb', cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]
  const j = await r.json().catch(() => ({}))
  return { status: r.status, ...j }
}

const li = await call('/api/login', { name: args.name || 'GSC loader (script)', email: process.env.MMCB_EMAIL || '', code })
if (!li.ok) { console.error('Sign-in failed:', li.error); process.exit(1) }

for (let i = 0; i < reports.length; i++) {
  const date = dates[i]
  const pv = await call('/api/admin/daily/import', { text: reports[i], edition_date: date, mode: 'preview' })
  if (!pv.ok) { console.error(`${date}: preview failed — ${pv.error}`); process.exit(1) }
  const errs = pv.preview.flags.filter((f) => f.level === 'error')
  const s = pv.preview.stats
  console.log(`${date}: ${s.highlights} highlights, ${s.mmc_table + s.others_table} media records, ${pv.preview.flags.length} checks (${errs.length} errors)`)
  if (errs.length) { errs.forEach((f) => console.log('   ERROR', f.where, f.message)); process.exit(1) }
  const sv = await call('/api/admin/daily/import', { text: reports[i], edition_date: date, mode: 'save', replace: true })
  if (!sv.ok) { console.error(`${date}: save failed — ${sv.error}`); process.exit(1) }
  console.log(`   saved ${sv.edition_id}${sv.unchanged ? ' (unchanged)' : ''}`)
  if (args.publish) {
    for (const a of ['submit', 'approve', 'publish']) {
      const r = await call(`/api/admin/edition/${sv.edition_id}/${a}`, {})
      if (!r.ok) { console.error(`   ${a} failed — ${r.error}${r.issues ? ': ' + r.issues.join('; ') : ''}`); break }
    }
    console.log('   published')
  }
}
await call('/api/logout', {})
