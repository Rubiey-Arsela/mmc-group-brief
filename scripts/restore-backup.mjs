#!/usr/bin/env node
// Turn a daily backup snapshot (backups/auto/YYYY-MM-DD/mmc-group-brief-db.json.gz in R2) into SQL.
//   1. Download it:  npx wrangler r2 object get mmc-group-brief-files/backups/auto/2026-12-23/mmc-group-brief-db.json.gz --remote --file snap.json.gz
//   2. Convert:      node scripts/restore-backup.mjs snap.json.gz restore.sql
//   3. Check restore.sql, then load it into a database, for example a fresh one:
//                    npx wrangler d1 execute <database> --remote --file restore.sql
// Each table's rows are replaced by the snapshot's rows. Tables are created if missing.
// The output holds every record (emails, notes, hashed codes): keep it private and delete it after use.
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const [, , input, output] = process.argv
if (!input || !output) { console.error('Usage: node scripts/restore-backup.mjs <snapshot.json.gz> <out.sql>'); process.exit(1) }
const snap = JSON.parse(gunzipSync(readFileSync(input)).toString('utf8'))
if (snap.app !== 'mmc-group-brief' || snap.format !== 1) { console.error('Not an MMC Group Brief snapshot (format 1).'); process.exit(1) }

const lit = (v) => {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL'
  if (typeof v === 'boolean') return v ? '1' : '0'
  if (Array.isArray(v)) return `X'${Buffer.from(v).toString('hex')}'` // BLOB
  return `'${String(v).replace(/'/g, "''")}'`
}
const id = (n) => `"${String(n).replace(/"/g, '""')}"`
const out = [`-- MMC Group Brief restore from snapshot of ${snap.created_at}`, 'PRAGMA defer_foreign_keys = TRUE;']
let rows = 0
for (const [name, t] of Object.entries(snap.tables)) {
  out.push(t.sql.replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?/i, 'CREATE TABLE IF NOT EXISTS ') + ';')
  out.push(`DELETE FROM ${id(name)};`)
  const cols = t.columns.map(id).join(', ')
  for (const r of t.rows) { out.push(`INSERT INTO ${id(name)} (${cols}) VALUES (${r.map(lit).join(', ')});`); rows++ }
}
for (const sql of snap.indexes || []) out.push(sql.replace(/^CREATE (UNIQUE )?INDEX\s+(IF NOT EXISTS\s+)?/i, (m, u) => `CREATE ${u || ''}INDEX IF NOT EXISTS `) + ';')
writeFileSync(output, out.join('\n') + '\n')
console.log(`${Object.keys(snap.tables).length} tables, ${rows} rows → ${output}`)
