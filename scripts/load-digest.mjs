#!/usr/bin/env node
// Adds a wider business news digest (PDF or text) to existing daily editions through
// the admin API, then (with --publish) submits, approves and publishes them.
//   MMCB_EMAIL=… MMCB_ADMIN_CODE=… node scripts/load-digest.mjs --base URL --file seed/local/digest.pdf [--publish]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const opt = (k, d = '') => { const i = process.argv.indexOf('--' + k); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : d }
const base = opt('base', 'http://127.0.0.1:8788').replace(/\/$/, '')
const file = opt('file')
const code = process.env.MMCB_ADMIN_CODE, email = process.env.MMCB_EMAIL
if (!file || !code || !email) { console.error('Usage: MMCB_EMAIL=… MMCB_ADMIN_CODE=… node scripts/load-digest.mjs --base <url> --file <pdf|txt> [--publish]'); process.exit(1) }

let cookie = ''
async function call(path, body) {
  const isForm = body instanceof FormData
  const r = await fetch(base + path, { method: 'POST', headers: { 'x-requested-with': 'mmcb', cookie, ...(isForm ? {} : { 'content-type': 'application/json' }) }, body: isForm ? body : JSON.stringify(body || {}) })
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]
  return r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }))
}
const li = await call('/api/login', { name: 'Digest loader (script)', email, code })
if (!li.ok) { console.error('Sign-in failed:', li.error); process.exit(1) }
const form = (mode) => { const f = new FormData(); f.append('file', new Blob([readFileSync(file)]), basename(file)); f.append('mode', mode); return f }
const pv = await call('/api/admin/daily/digest', form('preview'))
if (!pv.ok) { console.error('Preview failed:', pv.error); process.exit(1) }
console.log(`${pv.preview.stats.items} items over ${pv.preview.stats.days} days`)
pv.preview.flags.forEach((f) => console.log(`  ${f.level.toUpperCase()} ${f.where}: ${f.message}`))
pv.preview.plan.forEach((p) => console.log(`  ${p.date}: ${p.items} items — ${p.action}`))
const sv = await call('/api/admin/daily/digest', form('save'))
if (!sv.ok) { console.error('Save failed:', sv.error); process.exit(1) }
console.log('Saved to', sv.saved.join(', '))
if (process.argv.includes('--publish')) {
  for (const id of sv.saved) {
    for (const a of ['submit', 'approve', 'publish']) {
      const r = await call(`/api/admin/edition/${id}/${a}`)
      if (!r.ok) { console.error(`  ${id} ${a} failed — ${r.error}`); break }
    }
  }
  console.log('Published.')
}
await call('/api/logout')
