// Daily database backup to R2.
// Runs from the Worker's cron trigger (and from Admin, to check it on demand). Each table is read in
// raw form (column names once, then rows as arrays) to keep processing time low on the free plan,
// then the whole snapshot is gzipped into one object:
//   backups/auto/YYYY-MM-DD/mmc-group-brief-db.json.gz
// Restore with scripts/restore-backup.mjs, which turns a snapshot back into SQL for `wrangler d1 execute`.
// Snapshots older than KEEP_DAYS are deleted. Sign-in attempts (short-lived rate-limit rows) are left out.
import type { Bindings } from './types'
import { audit } from './auth'

const PREFIX = 'backups/auto/'
const KEEP_DAYS = 30
const SKIP = new Set(['login_attempts', '_cf_KV', 'sqlite_sequence'])
const PAGE = 500

export async function backupDatabase(env: Bindings, actor = 'scheduled backup') {
  const started = Date.now()
  const day = new Date().toISOString().slice(0, 10)
  const objects = (await env.DB.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type DESC, name").all<{ type: string; name: string; tbl_name: string; sql: string }>()).results
  const tables: Record<string, { sql: string; columns: string[]; rows: unknown[][] }> = {}
  const indexes: string[] = []
  let rows = 0
  for (const o of objects) {
    if (SKIP.has(o.tbl_name)) continue
    if (o.type === 'index') { indexes.push(o.sql); continue }
    if (o.type !== 'table') continue
    const t = { sql: o.sql, columns: [] as string[], rows: [] as unknown[][] }
    for (let off = 0; ; off += PAGE) {
      const [cols, ...data] = await env.DB.prepare(`SELECT * FROM "${o.name.replace(/"/g, '""')}" LIMIT ${PAGE} OFFSET ${off}`).raw({ columnNames: true })
      if (cols) t.columns = cols as string[]
      t.rows.push(...(data as unknown[][]))
      if (data.length < PAGE) break
    }
    rows += t.rows.length
    tables[o.name] = t
  }
  const body = JSON.stringify({ app: 'mmc-group-brief', format: 1, created_at: new Date().toISOString(), tables, indexes })
  const gz = await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  const key = `${PREFIX}${day}/mmc-group-brief-db.json.gz`
  await env.R2.put(key, gz, {
    httpMetadata: { contentType: 'application/gzip' },
    customMetadata: { tables: String(Object.keys(tables).length), rows: String(rows), bytes: String(body.length) },
  })

  // Keep the last KEEP_DAYS days.
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString().slice(0, 10)
  let removed = 0
  let cursor: string | undefined
  do {
    const page = await env.R2.list({ prefix: PREFIX, cursor })
    const old = page.objects.filter((x) => x.key.slice(PREFIX.length, PREFIX.length + 10) < cutoff).map((x) => x.key)
    if (old.length) { await env.R2.delete(old); removed += old.length }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)

  const result = { key, tables: Object.keys(tables).length, rows, bytes: body.length, gzip_bytes: gz.byteLength, removed, ms: Date.now() - started }
  await audit(env.DB, actor, 'backup', key, `${result.tables} tables, ${rows} rows, ${Math.round(gz.byteLength / 1024)} KB gzipped${removed ? `, ${removed} old snapshot(s) removed` : ''}`)
  return result
}

export async function listBackups(env: Bindings) {
  const out: { key: string; size: number; uploaded: string; rows?: string }[] = []
  let cursor: string | undefined
  do {
    const page = await env.R2.list({ prefix: PREFIX, cursor, include: ['customMetadata'] } as R2ListOptions)
    for (const o of page.objects) out.push({ key: o.key, size: o.size, uploaded: o.uploaded.toISOString(), rows: o.customMetadata?.rows })
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return out.sort((a, b) => b.key.localeCompare(a.key))
}
