#!/usr/bin/env node
// Issues an access code directly into D1 (for first-time set-up, before any
// admin can sign in). The code is printed once and stored only as a hash.
// Names, emails and codes are passed on the command line and never written to
// the repository.
//
//   node scripts/create-code.mjs --remote --label "Platform admin" --roles platform_admin --email you@arselaresources.com.au
//   node scripts/create-code.mjs --remote --label "MMC readers" --roles reader --types daily --code 1234   (chosen code: readers only)
//
// Options: --local | --remote (required), --label, --roles r1,r2 (default reader),
//   --ws mmc,albukhary (default both), --types daily,weekly (default both),
//   --email (bind the code to one address), --code (chosen reader code), --days (expiry; default none),
//   --allow-short-staff (accept a short chosen staff code; needs --email)
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'

const argv = process.argv.slice(2)
const flag = (k) => argv.includes('--' + k)
const opt = (k, d = '') => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d }
const target = flag('remote') ? '--remote' : flag('local') ? '--local' : ''
if (!target) { console.error('Pass --local or --remote.'); process.exit(1) }

const ROLES = ['reader', 'gsc_editor', 'gsc_approver', 'mv_editor', 'workspace_admin', 'platform_admin']
const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean)
const roles = list(opt('roles', 'reader'))
const ws = list(opt('ws', 'mmc,albukhary'))
const types = list(opt('types', 'daily,weekly'))
const label = opt('label', 'Access code')
const email = opt('email').toLowerCase()
const days = parseInt(opt('days', '0'), 10) || 0
if (roles.some((r) => !ROLES.includes(r)) || ws.some((w) => !['mmc', 'albukhary'].includes(w)) || types.some((t) => !['daily', 'weekly'].includes(t))) {
  console.error('Unknown role, workspace or report type.'); process.exit(1)
}
const norm = (c) => c.toUpperCase().replace(/[^A-Z0-9]/g, '')
let code = opt('code')
if (code) {
  if (norm(code).length < 4) { console.error('A chosen code needs at least 4 letters or digits.'); process.exit(1) }
  // --allow-short-staff: the owner's explicit choice to accept a short staff code; it must be bound to one email.
  if (norm(code).length < 12 && roles.some((r) => r !== 'reader') && !(flag('allow-short-staff') && opt('email'))) { console.error('Staff codes must be generated: leave --code out (or pass --allow-short-staff with --email).'); process.exit(1) }
} else {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  code = [0, 1, 2].map(() => [...randomBytes(4)].map((b) => A[b % A.length]).join('')).join('-')
}
const hash = createHash('sha256').update('mmcb-code:' + norm(code)).digest('hex')
const hint = norm(code).length < 12 ? '' : code.slice(-3)
const q = (s) => `'${String(s).replace(/'/g, "''")}'`
const sql = `INSERT INTO access_codes (id, label, code_hash, code_hint, roles, workspaces, report_types, expires_at, created_by, bound_email) VALUES (${[
  q(randomUUID()), q(label), q(hash), q(hint), q(JSON.stringify(roles)), q(JSON.stringify(ws)), q(JSON.stringify(types)),
  days ? `datetime('now','+${days} days')` : 'NULL', q('create-code script'), q(email),
].join(', ')});`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'mmc-group-brief-db', target, ...(opt('config') ? ['--config', opt('config')] : []), '--command', sql], { stdio: ['ignore', 'ignore', 'inherit'] })
console.log(`Created "${label}" (${roles.join(', ')}; ${ws.join(' + ')}; ${types.join(' + ')}${email ? '; only for ' + email : ''}).`)
console.log(`Code: ${code}   — shown once; it is stored only as a hash.`)
