// MMC Group Brief — Hono app on Cloudflare Pages (D1 + R2).
// Every /api route except sign-in requires a session; all report content is
// entitlement-filtered server-side before it is returned.

import { Hono } from 'hono'
import type { Context } from 'hono'
import type { AppEnv, Bindings, DailyData, DailyDigest, DigestItem, EditionRow, Indicator, ReportType, Role, Session, WeeklyData, Workspace } from './lib/types'
import { REPORT_TYPES, ROLES, WORKSPACES } from './lib/types'
import {
  audit, can, canEdit, canPublish, clearSessionCookie, isStaff, loadSession, login, originGuard, permissionsOf, requirePerm,
  requireSession, sessionCookie, hashCode, allowedDomains, emailDomainOk,
} from './lib/auth'
import {
  dailyView, resolveHighlightGroup, emptyDaily, emptyWeekly, filterDaily, loadTaxonomy, meta, publishedBody, readerEditions, validateForPublish, weeklyView,
  type Taxonomy,
} from './lib/editions'
import { ask, buildDocs, recognisedTerms, searchArchive } from './lib/ask'
import { parseGscReport, toPlainText } from './lib/importer'
import { parseDigest, byArticleDate, mergeDigest } from './lib/digest'
import { readLink, draftNews, type NewsSource } from './lib/newsReader'
import { backupDatabase, listBackups } from './lib/backup'
import { getTranslation, listenScript, speakEnglish, visibleTranslation, warmAudio } from './lib/i18n'
import { EMBEDDED, ASSET_VERSION } from './embedded-static'
import { jaccard, tokens } from './lib/util'
import { isIsentiaAlert, parseIsentiaAlert, rowKey, toMediaRows, unmappedIn } from './lib/isentia'
import { detectWeeklyDates, draftBriefInsight, extractWeekly, pdfToLines, pdfToText } from './lib/weeklyPdf'
import { exportDailyDocx, exportWeeklyDocx } from './lib/export'
import { b64, normaliseCode, dailyId, deviceFrom, generateAccessCode, nowSql, randomToken, safeJson, sha256Hex, weeklyId } from './lib/util'
// @ts-ignore — raw HTML imports (Vite)
import appHtml from './ui/app.html?raw'
// @ts-ignore
import loginHtml from './ui/login.html?raw'

const app = new Hono<AppEnv>()

// ------------------------------------------------------------- hardening
app.use('*', async (c, next) => {
  await next()
  c.header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'same-origin')
  c.header('X-Frame-Options', 'DENY')
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  c.header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
  if (!c.res.headers.get('Cache-Control')) c.header('Cache-Control', 'no-store')
})
app.use('/api/*', originGuard)

// Static files embedded in the Worker build (empty on Pages, where public/ is served directly).
app.get('*', async (c, next) => {
  const hit = EMBEDDED[new URL(c.req.url).pathname]
  if (!hit) return next()
  const bytes = Uint8Array.from(atob(hit[1]), (ch) => ch.charCodeAt(0))
  // Versioned links (?v=) can be cached for long; unversioned requests must revalidate.
  const u = new URL(c.req.url)
  const cache = u.searchParams.get('v') === ASSET_VERSION ? 'public, max-age=31536000, immutable' : /\.(css|js)$/.test(u.pathname) ? 'no-cache' : 'public, max-age=3600'
  return new Response(bytes, { headers: { 'Content-Type': hit[0], 'Cache-Control': cache } })
})

const html = (c: Context<AppEnv>, body: string) =>
  c.html(body.replace(/\/static\/app\.(css|js)"/g, `/static/app.$1?v=${ASSET_VERSION}"`), 200, { 'Cache-Control': 'no-store' })

// ------------------------------------------------------------------ pages
app.get('/login', (c) => html(c, loginHtml as string))
app.get('/', async (c) => {
  const s = await loadSession(c.env, c.req.raw)
  if (!s) return c.redirect('/login')
  return html(c, appHtml as string)
})
// Protected share link: resolves to a view, but never bypasses sign-in or entitlements.
app.get('/s/:token', async (c) => {
  const token = c.req.param('token')
  const s = await loadSession(c.env, c.req.raw)
  if (!s) return c.redirect(`/login?next=${encodeURIComponent('/s/' + token)}`)
  const link = await c.env.DB.prepare("SELECT * FROM share_links WHERE token = ? AND revoked = 0 AND expires_at > datetime('now')").bind(token).first<any>()
  if (!link) return c.redirect('/?notice=share_expired')
  const row = await c.env.DB.prepare('SELECT * FROM editions WHERE id = ?').bind(link.edition_id).first<EditionRow>()
  if (!row || !s.report_types.includes(row.type) || (!row.published_data && row.status !== 'placeholder') || row.withdrawn) return c.redirect('/?notice=share_no_access')
  return c.redirect(`/#/${row.type}/${row.id}/${encodeURIComponent(link.view || 'summary')}`)
})

// ------------------------------------------------------------------- auth
app.post('/api/login', async (c) => {
  const b = await c.req.json<any>().catch(() => ({}))
  const r = await login(c, b.name, b.code, b.email)
  if (!r.ok) return c.json({ ok: false, error: r.error }, r.status as 400)
  c.header('Set-Cookie', sessionCookie(r.token, r.maxAge))
  return c.json({ ok: true })
})
app.post('/api/logout', async (c) => {
  const s = await loadSession(c.env, c.req.raw)
  if (s) {
    await c.env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE id = ?').bind(s.id).run()
    await audit(c.env.DB, s.name, 'logout', '', '', s.id.slice(0, 12))
  }
  c.header('Set-Cookie', clearSessionCookie())
  return c.json({ ok: true })
})

const api = new Hono<AppEnv>()
api.use('*', requireSession())

async function settingJson<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>()
  return safeJson<T>(r?.value, fallback)
}
async function settingNum(db: D1Database, key: string, fallback: number) {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>()
  return parseInt(r?.value || '', 10) || fallback
}

api.get('/me', (c) => {
  const s = c.get('session')
  return c.json({ ok: true, name: s.name, email: s.email, roles: s.roles, workspaces: s.workspaces, report_types: s.report_types, permissions: permissionsOf(s), expires_at: s.expires_at, env: c.env.APP_ENV || 'demo' })
})

api.get('/bootstrap', async (c) => {
  const s = c.get('session')
  const tax = await loadTaxonomy(c.env.DB)
  const rows = await readerEditions(c.env.DB, s)
  return c.json({
    ok: true,
    companies: tax.companies.filter((x) => x.group_id !== 'external' && s.workspaces.includes(x.group_id as Workspace)).map(({ id, name, group_id, parent, sector, confirmed }) => ({ id, name, group: group_id, parent, sector, confirmed })),
    sectors: tax.sectors.filter((x) => s.workspaces.includes(x.group as Workspace)),
    editions: rows.map(meta),
    features: { tts: !!c.env.GEMINI_API_KEY, ai: !!c.env.OPENAI_API_KEY },
  })
})

async function previousPublished(db: D1Database, s: Session, row: EditionRow, n: number, tax: Taxonomy) {
  const prev = (await readerEditions(db, s, row.type)).filter((r) => r.edition_date < row.edition_date && r.published_data).slice(0, n)
  return prev.map((r) => ({ row: r, data: publishedBody(r, s, tax) as any }))
}

async function getReaderEdition(c: Context<AppEnv>, id: string): Promise<EditionRow | null> {
  const s = c.get('session')
  const row = await c.env.DB.prepare('SELECT * FROM editions WHERE id = ?').bind(id).first<EditionRow>()
  if (!row || row.withdrawn || !s.report_types.includes(row.type)) return null
  if (!row.published_data && row.status !== 'placeholder') return null
  return row
}

api.get('/edition/:id', async (c) => {
  const s = c.get('session')
  const row = await getReaderEdition(c, c.req.param('id'))
  if (!row) return c.json({ ok: false, error: 'Edition not found or not available to you.' }, 404)
  const m = meta(row)
  if (!row.published_data) return c.json({ ok: true, meta: m, view: null })
  const tax = await loadTaxonomy(c.env.DB)
  if (row.type === 'daily') {
    const prev = await previousPublished(c.env.DB, s, row, 3, tax)
    return c.json({ ok: true, meta: m, view: dailyView(publishedBody(row, s, tax) as DailyData, prev) })
  }
  const prev = await previousPublished(c.env.DB, s, row, 1, tax)
  const order = await settingJson<string[]>(c.env.DB, 'weekly_sections', [])
  return c.json({ ok: true, meta: m, view: weeklyView(tax, publishedBody(row, s, tax) as WeeklyData, order, prev[0] || null) })
})

// Bahasa Melayu version of a Daily edition: only the items this reader may see.
async function readerDaily(c: Context<AppEnv>) {
  const row = await getReaderEdition(c, c.req.param('id')!)
  if (!row || !row.published_data || row.type !== 'daily') return null
  const tax = await loadTaxonomy(c.env.DB)
  return { row, full: JSON.parse(row.published_data) as DailyData, visible: publishedBody(row, c.get('session'), tax) as DailyData }
}
api.get('/edition/:id/translation', async (c) => {
  const r = await readerDaily(c)
  if (!r) return c.json({ ok: false, error: 'The Bahasa Melayu version is available for published Daily editions only.' }, 404)
  try {
    const tr = await getTranslation(c.env, r.row.id, r.full)
    return c.json({ ok: true, lang: 'ms', translation: visibleTranslation(tr, r.visible) })
  } catch (e: any) { return c.json({ ok: false, error: e.message || 'Translation failed.' }, 503) }
})
const listenLang = (c: Context<AppEnv>) => (c.req.query('lang') === 'ms' ? 'ms' : 'en') as 'en' | 'ms'
async function scriptFor(c: Context<AppEnv>) {
  const r = await readerDaily(c)
  if (!r) return null
  const lang = listenLang(c)
  const tr = lang === 'ms' ? visibleTranslation(await getTranslation(c.env, r.row.id, r.full).catch(() => ({ items: {}, failed: [] })), r.visible) : undefined
  return listenScript(r.visible, r.row.edition_date, lang, tr)
}
api.get('/edition/:id/listen', async (c) => {
  const segs = await scriptFor(c)
  if (!segs) return c.json({ ok: false, error: 'Read to me is available for published Daily editions.' }, 404)
  // Start making the later parts now, so they are ready by the time the listener gets there.
  if (listenLang(c) === 'en' && c.env.AI) c.executionCtx.waitUntil(warmAudio(c.env, segs.slice(1), c.req.query('voice') === 'm' ? 'm' : 'f'))
  return c.json({ ok: true, lang: listenLang(c), segments: segs, server_voice: listenLang(c) === 'en' && !!c.env.AI })
})
api.get('/edition/:id/listen/:n', async (c) => {
  const segs = await scriptFor(c)
  const n = parseInt(c.req.param('n'), 10)
  if (!segs || !(n >= 0 && n < segs.length)) return c.json({ ok: false, error: 'Not found.' }, 404)
  if (listenLang(c) !== 'en') return c.json({ ok: false, error: 'Bahasa Melayu is read by the device voice.' }, 422)
  try {
    const { bytes, stream, model } = await speakEnglish(c.env, segs[n].text, c.req.query('voice') === 'm' ? 'm' : 'f', (p) => c.executionCtx.waitUntil(p))
    return new Response((stream || bytes) as unknown as BodyInit, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=86400', 'x-voice': model } })
  } catch (e: any) { return c.json({ ok: false, error: e.message || 'Voice not available.' }, 503) }
})

api.get('/trends', async (c) => {
  const s = c.get('session')
  const type = (c.req.query('type') || 'daily') as ReportType
  const tax = await loadTaxonomy(c.env.DB)
  const rows = (await readerEditions(c.env.DB, s, type)).filter((r) => r.published_data).reverse()
  if (type === 'daily') {
    const editions = rows.map((r) => {
      const d = publishedBody(r, s, tax) as DailyData
      const v = dailyView(d, [])
      return { id: r.id, edition_date: r.edition_date, is_demo: !!r.is_demo, stats: v.stats, company_counts: v.company_counts }
    })
    // Missing editions in the covered date range are listed, never shown as zero-news days.
    const missing: string[] = []
    if (editions.length > 1) {
      for (let t = Date.parse(editions[0].edition_date); t <= Date.parse(editions[editions.length - 1].edition_date); t += 864e5) {
        const d = new Date(t).toISOString().slice(0, 10)
        if (!editions.some((e) => e.edition_date === d)) missing.push(d)
      }
    }
    return c.json({ ok: true, type, editions, missing, companies: tax.companies.filter((x) => s.workspaces.includes(x.group_id as Workspace)).map((x) => ({ id: x.id, name: x.name, group: x.group_id })) })
  }
  const indicators = await settingJson<Indicator[]>(c.env.DB, 'macro_indicators', [])
  const trends = await settingJson<any[]>(c.env.DB, 'weekly_trends', [])
  return c.json({
    ok: true, type, indicators,
    trends: trends.filter((t) => !(t.entities || []).length || (t.entities || []).some((e: string) => s.workspaces.includes(tax.byId[e]?.group as Workspace))),
    editions: rows.map((r) => {
      const w = publishedBody(r, s, tax) as WeeklyData
      return { id: r.id, edition_date: r.edition_date, items: w.items.length, mmc: w.items.filter((i) => /^MMC Group/.test(i.section)).length, albukhary: w.items.filter((i) => /^Albukhary/i.test(i.section)).length }
    }),
  })
})

async function countTerms(c: Context<AppEnv>, terms: string[], type: string) {
  const day = new Date().toISOString().slice(0, 10)
  for (const term of terms) {
    await c.env.DB.prepare('INSERT INTO search_terms (day, report_type, term, count, is_sample) VALUES (?,?,?,1,0) ON CONFLICT(day, report_type, term, is_sample) DO UPDATE SET count = count + 1')
      .bind(day, type || 'all', term).run()
  }
}

async function docsFor(c: Context<AppEnv>, tax: Taxonomy) {
  const s = c.get('session')
  const rows = (await readerEditions(c.env.DB, s)).filter((r) => r.published_data)
  return buildDocs(tax, rows, s)
}

function filtersFrom(o: any, s: Session) {
  const rt = REPORT_TYPES.includes(o.report_type) ? o.report_type : ''
  const group = s.workspaces.includes(o.group) ? o.group : ''
  return { report_type: rt, group, company: typeof o.company === 'string' ? o.company.slice(0, 40) : '', from: /^\d{4}-\d{2}-\d{2}$/.test(o.from || '') ? o.from : '', to: /^\d{4}-\d{2}-\d{2}$/.test(o.to || '') ? o.to : '' }
}

api.post('/ask', async (c) => {
  const s = c.get('session')
  const b = await c.req.json<any>().catch(() => ({}))
  const tax = await loadTaxonomy(c.env.DB)
  const indicators = await settingJson<Indicator[]>(c.env.DB, 'macro_indicators', [])
  const f = filtersFrom(b.filters || {}, s)
  const result = ask(tax, await docsFor(c, tax), indicators, String(b.question || ''), f)
  await countTerms(c, result.terms, f.report_type)
  await c.env.DB.prepare('INSERT INTO events (session_id, report_type, action, detail, device) VALUES (?,?,?,?,?)').bind(s.id, f.report_type, 'ask', result.status, s.device).run()
  return c.json({ ok: true, result })
})

api.get('/search', async (c) => {
  const s = c.get('session')
  const tax = await loadTaxonomy(c.env.DB)
  const q = (c.req.query('q') || '').slice(0, 200)
  const f = filtersFrom(c.req.query(), s)
  const hits = searchArchive(await docsFor(c, tax), q, f, tax)
  if (q) {
    await countTerms(c, recognisedTerms(tax, await settingJson<Indicator[]>(c.env.DB, 'macro_indicators', []), q), f.report_type)
    await c.env.DB.prepare('INSERT INTO events (session_id, report_type, action, detail, device) VALUES (?,?,?,?,?)').bind(s.id, f.report_type, 'search', '', s.device).run()
  }
  return c.json({ ok: true, query: q, hits })
})

const TRACK: Record<string, RegExp> = {
  open_edition: /^$/,
  view_tab: /^(summary|report|ask|trends|indicators|archive|watchlist|admin)$/,
  filter_company: /^[a-z0-9_]{2,40}$/,
  filter_group: /^(all|mmc|albukhary)$/,
  view_mode: /^(cards|table|wording)$/,
  export: /^(docx_summary|docx_full|print)$/,
  share: /^(whatsapp|telegram|copy|email)$/,
  tour: /^(start|end_\d{1,2}_of_\d{1,2})$/,
  lang: /^(en|ms)$/,
  listen: /^(start_(en|ms)|done_(en|ms)|device_(en|ms))$/,
  guide: /^open$/,
}
api.post('/track', async (c) => {
  const s = c.get('session')
  const b = await c.req.json<any>().catch(() => ({}))
  const action = String(b.action || '')
  const detail = String(b.detail || '')
  if (!TRACK[action] || !TRACK[action].test(detail)) return c.json({ ok: false }, 400)
  const edition = /^[DW]-\d{4}-\d{2}(-\d{2})?$/.test(b.edition_id || '') ? b.edition_id : ''
  const rt = REPORT_TYPES.includes(b.report_type) ? b.report_type : ''
  await c.env.DB.prepare('INSERT INTO events (session_id, report_type, edition_id, action, detail, device) VALUES (?,?,?,?,?,?)').bind(s.id, rt, edition, action, detail, s.device).run()
  return c.json({ ok: true })
})

api.get('/export/:file', async (c) => {
  const s = c.get('session')
  const m = c.req.param('file').match(/^([DW]-[\d-]+)\.docx$/)
  if (!m) return c.json({ ok: false, error: 'unknown export' }, 404)
  const row = await getReaderEdition(c, m[1])
  if (!row || !row.published_data) return c.json({ ok: false, error: 'Edition not found or not available to you.' }, 404)
  const tax = await loadTaxonomy(c.env.DB)
  const mode = c.req.query('mode') === 'full' ? 'full' : 'summary'
  let bytes: Uint8Array
  if (row.type === 'daily') bytes = await exportDailyDocx(meta(row), publishedBody(row, s, tax) as DailyData, tax, mode)
  else {
    const order = await settingJson<string[]>(c.env.DB, 'weekly_sections', [])
    const v = weeklyView(tax, publishedBody(row, s, tax) as WeeklyData, order, null)
    bytes = await exportWeeklyDocx(meta(row), v.data, v.sections)
  }
  await audit(c.env.DB, s.name, 'export', row.id, `docx ${mode}`, s.id.slice(0, 12))
  await c.env.DB.prepare('INSERT INTO events (session_id, report_type, edition_id, action, detail, device) VALUES (?,?,?,?,?,?)').bind(s.id, row.type, row.id, 'export', `docx_${mode}`, s.device).run()
  return new Response(bytes as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="MMC-${row.type === 'daily' ? 'Daily' : 'Weekly'}-Brief-${row.id}${mode === 'full' ? '-full' : ''}.docx"`,
      'Cache-Control': 'private, no-store',
    },
  })
})

api.post('/share', async (c) => {
  const s = c.get('session')
  const b = await c.req.json<any>().catch(() => ({}))
  const row = await getReaderEdition(c, String(b.edition_id || ''))
  if (!row) return c.json({ ok: false, error: 'Edition not available.' }, 404)
  const view = /^(summary|report|ask|trends|indicators|archive|watchlist)$/.test(b.view) ? b.view : 'summary'
  const token = randomToken(12)
  await c.env.DB.prepare('INSERT INTO share_links (token, edition_id, view, created_by, expires_at) VALUES (?,?,?,?,?)').bind(token, row.id, view, s.name, nowSql(14 * 86400)).run()
  await audit(c.env.DB, s.name, 'share_link', row.id, view, s.id.slice(0, 12))
  return c.json({ ok: true, url: `${new URL(c.req.url).origin}/s/${token}`, expires_days: 14 })
})

api.get('/attachments/:id', async (c) => {
  const s = c.get('session')
  const a = await c.env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(c.req.param('id')).first<any>()
  if (!a) return c.json({ ok: false, error: 'not found' }, 404)
  const row = isStaff(s) ? await c.env.DB.prepare('SELECT * FROM editions WHERE id = ?').bind(a.edition_id).first<EditionRow>() : await getReaderEdition(c, a.edition_id)
  if (!row || !s.report_types.includes(row.type)) return c.json({ ok: false, error: 'not found' }, 404)
  if (!isStaff(s) && row.type === 'daily') {
    // An article file added with "Add news" opens only for readers who can see that story.
    const body = publishedBody(row, s, await loadTaxonomy(c.env.DB)) as DailyData | null
    const linked = await c.env.DB.prepare('SELECT 1 FROM editions WHERE id = ? AND published_data LIKE ?').bind(row.id, `%"source_attachment":"${a.id}"%`).first()
    if (linked && !(body?.highlights || []).some((h) => h.source_attachment === a.id)) return c.json({ ok: false, error: 'not found' }, 404)
  }
  const obj = await c.env.R2.get(a.r2_key)
  if (!obj) return c.json({ ok: false, error: 'file missing' }, 404)
  await audit(c.env.DB, s.name, 'attachment_open', a.id, a.name, s.id.slice(0, 12))
  return new Response(obj.body, { headers: { 'Content-Type': a.content_type, 'Content-Disposition': `inline; filename="${a.name.replace(/"/g, '')}"`, 'Cache-Control': 'private, no-store' } })
})

// ---- Private notes, feedback and highlights
// A reader sees only their own; admins (view_audit) can also see everyone's and who wrote them.
const NOTE_KINDS = ['note', 'feedback', 'highlight']
const NOTE_COLORS = ['yellow', 'green', 'pink', 'blue']
const noteAdmin = (s: Session) => can(s, 'view_audit')
const noteOwner = (s: Session) => (s.email || '').toLowerCase()

api.get('/notes', async (c) => {
  const s = c.get('session')
  const ed = c.req.query('edition') || ''
  const all = c.req.query('all') === '1' && noteAdmin(s)
  if (!ed || !(isStaff(s) || (await getReaderEdition(c, ed)))) return c.json({ ok: true, notes: [] })
  const q = all
    ? c.env.DB.prepare('SELECT * FROM reader_notes WHERE edition_id = ? ORDER BY created_at').bind(ed)
    : c.env.DB.prepare('SELECT * FROM reader_notes WHERE edition_id = ? AND author_email = ? ORDER BY created_at').bind(ed, noteOwner(s))
  const rows = (await q.all<any>()).results.map((n) => ({ ...n, mine: n.author_email === noteOwner(s), author_email: all ? n.author_email : undefined }))
  return c.json({ ok: true, notes: rows, can_see_all: noteAdmin(s) })
})

api.post('/notes', async (c) => {
  const s = c.get('session')
  if (!noteOwner(s)) return c.json({ ok: false, error: 'Sign in again with your work email to add notes.' }, 400)
  const b = await c.req.json<any>().catch(() => ({}))
  const ed = String(b.edition_id || '')
  if (!(isStaff(s) ? await c.env.DB.prepare('SELECT 1 FROM editions WHERE id = ?').bind(ed).first() : await getReaderEdition(c, ed))) return c.json({ ok: false, error: 'Edition not found.' }, 404)
  const kind = NOTE_KINDS.includes(b.kind) ? b.kind : 'note'
  const body = String(b.body || '').trim().slice(0, 2000)
  const quote = String(b.quote || '').trim().slice(0, 600)
  if (kind === 'highlight' ? !quote : !body) return c.json({ ok: false, error: kind === 'highlight' ? 'Select some text to highlight.' : 'Write something first.' }, 400)
  const n = (await c.env.DB.prepare('SELECT COUNT(*) n FROM reader_notes WHERE author_email = ?').bind(noteOwner(s)).first<{ n: number }>())!.n
  if (n >= 2000) return c.json({ ok: false, error: 'Note limit reached.' }, 429)
  const id = crypto.randomUUID()
  await c.env.DB.prepare('INSERT INTO reader_notes (id, edition_id, kind, anchor, quote, color, body, author_email, author_name) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(id, ed, kind, String(b.anchor || '').replace(/[^\w-]/g, '').slice(0, 80), quote, NOTE_COLORS.includes(b.color) ? b.color : 'yellow', body, noteOwner(s), s.name.slice(0, 80)).run()
  if (kind === 'feedback') await audit(c.env.DB, s.name, 'feedback', ed, body.slice(0, 120), s.id.slice(0, 12))
  return c.json({ ok: true, id })
})

api.put('/notes/:id', async (c) => {
  const s = c.get('session')
  const n = await c.env.DB.prepare('SELECT * FROM reader_notes WHERE id = ?').bind(c.req.param('id')).first<any>()
  if (!n || (n.author_email !== noteOwner(s) && !noteAdmin(s))) return c.json({ ok: false, error: 'Not found.' }, 404)
  const b = await c.req.json<any>().catch(() => ({}))
  const mine = n.author_email === noteOwner(s)
  const body = mine && typeof b.body === 'string' ? b.body.trim().slice(0, 2000) : n.body
  const color = mine && NOTE_COLORS.includes(b.color) ? b.color : n.color
  const status = noteAdmin(s) && ['open', 'done'].includes(b.status) ? b.status : n.status
  await c.env.DB.prepare("UPDATE reader_notes SET body = ?, color = ?, status = ?, updated_at = datetime('now') WHERE id = ?").bind(body, color, status, n.id).run()
  return c.json({ ok: true })
})

api.delete('/notes/:id', async (c) => {
  const s = c.get('session')
  const n = await c.env.DB.prepare('SELECT * FROM reader_notes WHERE id = ?').bind(c.req.param('id')).first<any>()
  if (!n || (n.author_email !== noteOwner(s) && !noteAdmin(s))) return c.json({ ok: false, error: 'Not found.' }, 404)
  await c.env.DB.prepare('DELETE FROM reader_notes WHERE id = ?').bind(n.id).run()
  if (n.author_email !== noteOwner(s)) await audit(c.env.DB, s.name, 'note_delete_admin', n.edition_id, `${n.kind} by ${n.author_name}`, s.id.slice(0, 12))
  return c.json({ ok: true })
})

// =================================================================== admin
const admin = new Hono<AppEnv>()
admin.use('*', requirePerm('admin_area'))

admin.get('/editions', async (c) => {
  const s = c.get('session')
  const types = REPORT_TYPES.filter((t) => canEdit(s, t) || canPublish(s, t))
  if (!types.length) return c.json({ ok: true, editions: [] })
  const rows = (await c.env.DB.prepare(`SELECT id, type, edition_date, title, owner, status, is_demo, demo_note, version, published_version, withdrawn, submitted_by, approved_by, published_at, updated_at, (published_data IS NOT NULL) AS has_published FROM editions WHERE type IN (${types.map(() => '?').join(',')}) ORDER BY edition_date DESC`).bind(...types).all()).results
  return c.json({ ok: true, editions: rows })
})

async function editableRow(c: Context<AppEnv>, id: string, needPublish = false) {
  const s = c.get('session')
  const row = await c.env.DB.prepare('SELECT * FROM editions WHERE id = ?').bind(id).first<EditionRow>()
  if (!row) return { error: c.json({ ok: false, error: 'Edition not found.' }, 404) }
  const allowed = needPublish ? canPublish(s, row.type) : canEdit(s, row.type) || canPublish(s, row.type)
  if (!allowed) return { error: c.json({ ok: false, error: 'You do not have permission for this edition.' }, 403) }
  return { row }
}

admin.get('/edition/:id', async (c) => {
  const r = await editableRow(c, c.req.param('id'))
  if (r.error) return r.error
  const revs = (await c.env.DB.prepare('SELECT id, version, status, action, actor, note, ts FROM edition_revisions WHERE edition_id = ? ORDER BY id DESC LIMIT 50').bind(r.row!.id).all()).results
  const atts = (await c.env.DB.prepare('SELECT id, name, size, content_type, ts FROM attachments WHERE edition_id = ?').bind(r.row!.id).all()).results
  const { published_data, ...rest } = r.row!
  return c.json({ ok: true, edition: { ...rest, data: safeJson(r.row!.data, {}), source_file: safeJson(r.row!.source_file, null) }, revisions: revs, attachments: atts, issues: validateForPublish(r.row!.type, safeJson(r.row!.data, r.row!.type === 'daily' ? emptyDaily() : emptyWeekly())) })
})

function shapeCheck(type: ReportType, d: any): string | null {
  if (!d || typeof d !== 'object') return 'Body must be a JSON object.'
  if (type === 'daily') {
    for (const k of ['highlights', 'front_page', 'mmc_table', 'others_table']) if (!Array.isArray(d[k])) return `"${k}" must be an array.`
  } else {
    for (const k of ['speed_read', 'pulse', 'items', 'watchlist']) if (!Array.isArray(d[k])) return `"${k}" must be an array.`
    if (typeof d.exec_summary !== 'string') return '"exec_summary" must be text.'
  }
  return null
}

async function writeWorking(c: Context<AppEnv>, row: EditionRow, data: any, action: string, note: string, extra: Partial<EditionRow> = {}) {
  const s = c.get('session')
  const json = JSON.stringify(data)
  const hash = await sha256Hex(json)
  const version = row.version + 1
  // Replacing demo content with real content takes the demo snapshot offline.
  const clearDemo = row.is_demo && action === 'import'
  await c.env.DB.prepare(
    `UPDATE editions SET data = ?, content_hash = ?, version = ?, status = 'draft', updated_at = datetime('now'), is_demo = ?, demo_note = ?,
     published_data = ?, published_version = ?, source_file = COALESCE(?, source_file), period_start = COALESCE(?, period_start), period_end = COALESCE(?, period_end) WHERE id = ?`,
  ).bind(json, hash, version, clearDemo ? 0 : row.is_demo, clearDemo ? '' : row.demo_note, clearDemo ? null : row.published_data, clearDemo ? null : row.published_version,
    (extra.source_file as string) ?? null, extra.period_start ?? null, extra.period_end ?? null, row.id).run()
  await c.env.DB.prepare('INSERT INTO edition_revisions (edition_id, version, status, data, action, actor, note) VALUES (?,?,?,?,?,?,?)').bind(row.id, version, 'draft', json, action, s.name, note.slice(0, 300)).run()
  await audit(c.env.DB, s.name, `edition_${action}`, row.id, note, s.id.slice(0, 12))
  return version
}

admin.put('/edition/:id', async (c) => {
  const r = await editableRow(c, c.req.param('id'))
  if (r.error) return r.error
  if (!canEdit(c.get('session'), r.row!.type)) return c.json({ ok: false, error: 'Editing requires an editor role.' }, 403)
  const b = await c.req.json<any>().catch(() => null)
  const err = shapeCheck(r.row!.type, b?.data)
  if (err) return c.json({ ok: false, error: err }, 400)
  const version = await writeWorking(c, r.row!, b.data, 'edit', String(b.note || 'Edited'))
  return c.json({ ok: true, version, issues: validateForPublish(r.row!.type, b.data) })
})

admin.post('/edition/:id/:action', async (c) => {
  const s = c.get('session')
  const action = c.req.param('action')
  const needPublish = ['approve', 'publish', 'withdraw', 'restore', 'revert'].includes(action)
  const r = await editableRow(c, c.req.param('id'), needPublish)
  if (r.error) return r.error
  const row = r.row!
  const data = safeJson<any>(row.data, {})
  const b = await c.req.json<any>().catch(() => ({}))
  const db = c.env.DB
  const rev = (status: string, d = row.data, v = row.version) =>
    db.prepare('INSERT INTO edition_revisions (edition_id, version, status, data, action, actor, note) VALUES (?,?,?,?,?,?,?)').bind(row.id, v, status, d, action, s.name, String(b.note || '').slice(0, 300)).run()
  const warnings: string[] = []
  if (action === 'submit') {
    const issues = validateForPublish(row.type, data)
    if (issues.length) return c.json({ ok: false, error: 'Resolve these issues before submitting.', issues }, 422)
    await db.prepare("UPDATE editions SET status = 'in_review', submitted_by = ?, updated_at = datetime('now') WHERE id = ?").bind(s.name, row.id).run()
    await rev('in_review')
  } else if (action === 'approve') {
    if (row.status !== 'in_review') return c.json({ ok: false, error: 'Only an edition in review can be approved.' }, 409)
    if (row.submitted_by && row.submitted_by.toLowerCase() === s.name.toLowerCase()) warnings.push('Approved by the same person who submitted it.')
    await db.prepare("UPDATE editions SET status = 'approved', approved_by = ?, updated_at = datetime('now') WHERE id = ?").bind(s.name, row.id).run()
    await rev('approved')
  } else if (action === 'publish') {
    if (row.status !== 'approved') return c.json({ ok: false, error: 'Approve the edition before publishing.' }, 409)
    const issues = validateForPublish(row.type, data)
    if (issues.length) return c.json({ ok: false, error: 'This edition cannot be published yet.', issues }, 422)
    await db.prepare("UPDATE editions SET status = 'published', published_data = data, published_version = version, withdrawn = 0, published_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").bind(row.id).run()
    await rev('published')
    // Prepare the Bahasa Melayu version in the background so the first reader doesn't wait.
    if (row.type === 'daily' && c.env.AI) {
      c.executionCtx.waitUntil(getTranslation(c.env, row.id, data as DailyData).catch(() => {}))
      // ...and the English audio, so "Listen" starts at once for the first reader.
      c.executionCtx.waitUntil(warmAudio(c.env, listenScript(data as DailyData, row.edition_date, 'en')))
    }
  } else if (action === 'withdraw') {
    await db.prepare("UPDATE editions SET withdrawn = 1, updated_at = datetime('now') WHERE id = ?").bind(row.id).run()
    await rev(row.status)
  } else if (action === 'restore') {
    await db.prepare("UPDATE editions SET withdrawn = 0, updated_at = datetime('now') WHERE id = ?").bind(row.id).run()
    await rev(row.status)
  } else if (action === 'revert') {
    const target = await db.prepare("SELECT * FROM edition_revisions WHERE edition_id = ? AND version = ? AND status = 'published' ORDER BY id DESC LIMIT 1").bind(row.id, Number(b.version)).first<any>()
    if (!target) return c.json({ ok: false, error: 'That version was never published, so it cannot be restored for readers.' }, 404)
    await db.prepare("UPDATE editions SET published_data = ?, published_version = ?, withdrawn = 0, updated_at = datetime('now') WHERE id = ?").bind(target.data, target.version, row.id).run()
    await rev('published', target.data, target.version)
  } else if (action === 'return') {
    await db.prepare("UPDATE editions SET status = 'draft', updated_at = datetime('now') WHERE id = ?").bind(row.id).run()
    await rev('draft')
  } else return c.json({ ok: false, error: 'Unknown action.' }, 400)
  await audit(db, s.name, `edition_${action}`, row.id, String(b.note || ''), s.id.slice(0, 12))
  return c.json({ ok: true, warnings })
})

// ---- Daily import (GSC report)
async function importDaily(c: Context<AppEnv>, text: string, b: { edition_date?: string; mode?: string; replace?: boolean }, sourceFile: string | null) {
  const s = c.get('session')
  if (!canEdit(s, 'daily')) return c.json({ ok: false, error: 'Daily import requires a GSC editor role.' }, 403)
  const tax = await loadTaxonomy(c.env.DB)
  const result = parseGscReport(text, tax, { editionDate: /^\d{4}-\d{2}-\d{2}$/.test(b.edition_date || '') ? b.edition_date : undefined })
  const id = result.edition_date ? dailyId(result.edition_date) : null
  const existing = id ? await c.env.DB.prepare('SELECT * FROM editions WHERE id = ?').bind(id).first<EditionRow>() : null
  const hash = await sha256Hex(JSON.stringify(result.data))
  const compare = existing ? (() => {
    const d = safeJson<DailyData>(existing.data, emptyDaily())
    return { id: existing.id, status: existing.status, is_demo: !!existing.is_demo, published: !!existing.published_data, identical: existing.content_hash === hash, counts: { highlights: d.highlights.length, front_page: d.front_page.length, mmc_table: d.mmc_table.length, others_table: d.others_table.length } }
  })() : null
  if (b.mode !== 'save') return c.json({ ok: true, preview: result, edition_id: id, existing: compare })
  if (!id || result.flags.some((f) => f.level === 'error')) return c.json({ ok: false, error: 'The import has blocking errors; nothing was saved.', preview: result }, 422)
  if (existing && existing.content_hash === hash) return c.json({ ok: true, unchanged: true, edition_id: id, message: 'Identical to the stored working copy — nothing changed.' })
  if (existing && !b.replace) return c.json({ ok: false, needs_confirmation: true, existing: compare, error: 'An edition for this date already exists. Confirm to replace its working copy.' }, 409)
  const period = { period_start: result.data.mmc_table.concat(result.data.others_table).reduce((m, r) => (!m || r.date < m ? r.date : m), ''), period_end: result.edition_date! }
  if (existing) {
    // A re-imported GSC report replaces GSC's content only: wider news and news added by
    // editors stay with the edition.
    const prevData = safeJson<DailyData>(existing.data, emptyDaily())
    if (prevData.digest && !result.data.digest) result.data.digest = prevData.digest
    // Records added from an Isentia alert stay unless the GSC report lists the same story; GSC
    // records and highlights without a link take the alert's link for the same story.
    const prevIs = [...(prevData.mmc_table || []), ...(prevData.others_table || [])].filter((r) => r.src === 'isentia')
    const isByKey = new Map(prevIs.map((r) => [rowKey(r), r]))
    for (const r of [...result.data.mmc_table, ...result.data.others_table]) if (!r.url && isByKey.get(rowKey(r))?.url) r.url = isByKey.get(rowKey(r))!.url
    for (const h of result.data.highlights) {
      if (h.url) continue
      const m = prevIs.find((r) => r.url && jaccard(tokens(r.headline), tokens(h.headline)) >= 0.6)
      if (m) h.url = m.url
    }
    for (const t of ['mmc_table', 'others_table'] as const) {
      const have = new Set([...result.data.mmc_table, ...result.data.others_table].map(rowKey))
      const keep = (prevData[t] || []).filter((r) => r.src === 'isentia' && !have.has(rowKey(r)))
      result.data[t].push(...keep)
    }
    const added = (prevData.highlights || []).filter((h) => h.added_by && !result.data.highlights.some((x) => x.id === h.id))
    if (added.length) result.data.highlights.push(...added)
    await writeWorking(c, existing, result.data, 'import', `Imported GSC report (${result.stats.highlights} highlights, ${result.stats.mmc_table + result.stats.others_table} media records)`, { source_file: sourceFile as any, ...period })
  } else {
    await c.env.DB.prepare(`INSERT INTO editions (id, type, edition_date, period_start, period_end, title, owner, status, data, content_hash, version, source_file, created_by) VALUES (?, 'daily', ?, ?, ?, 'MMC Group Daily Media Monitoring', 'GSC', 'draft', ?, ?, 1, ?, ?)`)
      .bind(id, result.edition_date, period.period_start, period.period_end, JSON.stringify(result.data), hash, sourceFile, s.name).run()
    await c.env.DB.prepare('INSERT INTO edition_revisions (edition_id, version, status, data, action, actor, note) VALUES (?,1,?,?,?,?,?)').bind(id, 'draft', JSON.stringify(result.data), 'import', s.name, 'Imported GSC report').run()
    await audit(c.env.DB, s.name, 'edition_import', id, 'new daily edition', s.id.slice(0, 12))
  }
  return c.json({ ok: true, edition_id: id, saved: true })
}

admin.post('/daily/import', async (c) => {
  const b = await c.req.json<any>().catch(() => ({}))
  if (typeof b.text !== 'string' || b.text.length > 400_000) return c.json({ ok: false, error: 'Paste the report text (max 400 KB).' }, 400)
  return importDaily(c, b.text, b, null)
})

admin.post('/daily/import-file', async (c) => {
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file') as File | null
  if (!file || typeof file === 'string') return c.json({ ok: false, error: 'Choose a file.' }, 400)
  if (file.size > 20 * 1024 * 1024) return c.json({ ok: false, error: 'File too large (20 MB max).' }, 413)
  const buf = await file.arrayBuffer()
  let text: string
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') text = (await pdfToLines(buf, { tables: true })).text
  else text = new TextDecoder().decode(buf)
  if (isIsentiaAlert(text)) return c.json({ ok: false, error: 'This is an Isentia news alert, not a GSC report. Use "Add an Isentia news alert" below.' }, 422)
  let sourceFile: string | null = null
  if (form!.get('mode') === 'save') {
    const key = `daily-source/${crypto.randomUUID()}-${file.name.replace(/[^A-Za-z0-9._-]/g, '_')}`
    await c.env.R2.put(key, buf, { httpMetadata: { contentType: file.type || 'application/octet-stream' } })
    sourceFile = JSON.stringify({ name: file.name, r2_key: key, size: file.size })
  }
  return importDaily(c, text, { edition_date: String(form!.get('edition_date') || ''), mode: String(form!.get('mode') || 'preview'), replace: form!.get('replace') === 'true' }, sourceFile)
})

// ---- Wider business news digest (AI-compiled; stored separately from GSC content)
admin.post('/daily/digest', async (c) => {
  const s = c.get('session')
  if (!canEdit(s, 'daily')) return c.json({ ok: false, error: 'Requires a daily editor role.' }, 403)
  let text = '', mode = 'preview', only = '', linksOnly = false // only: save into this one edition id; linksOnly: add article links, no new items
  if ((c.req.header('content-type') || '').includes('multipart/form-data')) {
    const form = await c.req.formData().catch(() => null)
    const file = form?.get('file') as File | null
    if (!file || typeof file === 'string') return c.json({ ok: false, error: 'Choose a file.' }, 400)
    if (file.size > 20 * 1024 * 1024) return c.json({ ok: false, error: 'File too large (20 MB max).' }, 413)
    const buf = await file.arrayBuffer()
    text = /\.pdf$/i.test(file.name) || file.type === 'application/pdf' ? (await pdfToLines(buf, { links: true })).text : toPlainText(new TextDecoder().decode(buf))
    mode = String(form!.get('mode') || 'preview')
    only = String(form!.get('only') || '')
    linksOnly = form!.get('links_only') === '1'
  } else {
    const b = await c.req.json<any>().catch(() => ({}))
    text = typeof b.text === 'string' ? toPlainText(b.text.slice(0, 2_000_000)) : ''
    mode = b.mode || 'preview'
    only = String(b.only || '')
    linksOnly = b.links_only === true || b.links_only === '1'
  }
  if (!text.trim()) return c.json({ ok: false, error: 'Paste the wider news, or choose a PDF, email (.eml), HTML or text file.' }, 400)
  const tax = await loadTaxonomy(c.env.DB)
  const raw = parseDigest(text, tax)
  const parsed = byArticleDate(raw)
  // Every date the file touches: day headings (which may lose their articles to an earlier
  // date) and article dates. A Brief left with no articles has its old section removed.
  const dates = [...new Set([...raw.days.map((d) => d.date), ...parsed.days.map((d) => d.date)])].sort()
  const byDate = new Map(parsed.days.map((d) => [d.date, d.digest]))
  const plan = [] as { date: string; edition_id: string; items: number; action: string }[]
  const work = [] as { row: EditionRow; digest: DailyDigest; added: number; linked?: number }[]
  // Resolve each article date to a Brief. A date with no Brief (a weekend or public holiday)
  // goes to the next Brief within three days, which covers it; the article keeps its own date.
  const targets = new Map<string, { row: EditionRow; digest: DailyDigest; dates: string[] }>()
  for (const date of dates) {
    const digest = byDate.get(date)
    const n = digest?.items.length || 0
    if (!n) continue
    let row = await c.env.DB.prepare('SELECT * FROM editions WHERE id = ?').bind(dailyId(date)).first<EditionRow>()
    if (!row || row.status === 'placeholder') {
      const limit = new Date(Date.parse(date + 'T00:00:00Z') + 3 * 86400000).toISOString().slice(0, 10)
      const next = await c.env.DB.prepare("SELECT * FROM editions WHERE id > ? AND id <= ? AND id LIKE 'D-%' AND status != 'placeholder' ORDER BY id LIMIT 1").bind(dailyId(date), dailyId(limit)).first<EditionRow>()
      if (!next) { plan.push({ date, edition_id: dailyId(date), items: n, action: 'skipped — no Brief for this date' + (row ? ' yet (import the GSC report first)' : '') }); continue }
      parsed.flags.push({ level: 'info', where: date, message: `${n} article(s) dated ${date}, a day with no Brief: shown in the ${next.id.slice(2)} Brief under their own date.` })
      row = next
    }
    const t = targets.get(row.id) || { row, digest: { ...digest!, items: [] as DigestItem[], watch: [] as string[], intro: '' }, dates: [] as string[] }
    t.digest.items.push(...digest!.items)
    t.digest.watch.push(...(digest!.watch || []))
    t.digest.intro = [t.digest.intro, digest!.intro].filter(Boolean).join(' ')
    t.dates.push(date)
    targets.set(row.id, t)
  }
  for (const { row, digest, dates: ds } of targets.values()) {
    const date = row.id.slice(2), n = digest.items.length
    // Merge with the wider news the edition already has; nothing is removed.
    const m = mergeDigest(safeJson<DailyData>(row.data, emptyDaily()).digest, digest, date, { linksOnly })
    const from = ds.length === 1 && ds[0] === date ? '' : ` (articles dated ${ds.join(', ')})`
    if (!m.added && !m.linked) { plan.push({ date, edition_id: row.id, items: n, action: 'no change — every item is already in this edition' + from }); continue }
    const linkNote = m.linked ? `${m.added ? ', ' : ''}add article links to ${m.linked} item(s) already there` : ''
    if (only && row.id !== only) { plan.push({ date, edition_id: row.id, items: n, action: `not saved — only ${only} was chosen` + from }); continue }
    plan.push({ date, edition_id: row.id, items: n, action: `${m.added ? `add ${m.added} new item(s)${m.already ? `, ${m.already} already there` : ''}` : ''}${linkNote} (new draft)${from}` })
    work.push({ row, digest: m.digest, added: m.added, linked: m.linked })
  }
  if (mode !== 'save') return c.json({ ok: true, preview: { ...parsed, plan } })
  if (parsed.flags.some((f) => f.level === 'error')) return c.json({ ok: false, error: 'The digest has blocking errors; nothing was saved.', preview: { ...parsed, plan } }, 422)
  const saved: string[] = []
  for (const { row, digest, added, linked } of work) {
    const data = safeJson<DailyData>(row.data, emptyDaily())
    data.digest = digest
    await writeWorking(c, row, data, 'digest', `Added ${added} wider news item(s)${linked ? ` and article links to ${linked}` : ''}, filed by article date (${digest.items.length} in total)`)
    saved.push(row.id)
  }
  return c.json({ ok: true, saved, plan })
})

// ---- Isentia daily news alert (.eml or .html): media records into each day's Brief tables.
// Preview first; saving writes a new draft only. Highlights stay GSC's to write.
admin.post('/daily/isentia', async (c) => {
  const s = c.get('session')
  if (!canEdit(s, 'daily')) return c.json({ ok: false, error: 'Requires a daily editor role.' }, 403)
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file') as File | null
  if (!file || typeof file === 'string') return c.json({ ok: false, error: 'Choose the Isentia alert email (.eml) or a saved HTML copy.' }, 400)
  if (file.size > 20 * 1024 * 1024) return c.json({ ok: false, error: 'File too large (20 MB max).' }, 413)
  if (/\.msg$/i.test(file.name)) return c.json({ ok: false, error: 'This is an Outlook .msg file, which cannot be read. In Outlook use File → Save As → "Outlook Message Format - Unicode" is not supported either: please save it as .eml (Outlook on the web or new Outlook: ⋯ → Download), or Save As → HTML.' }, 415)
  const raw = new TextDecoder().decode(await file.arrayBuffer())
  const mode = String(form!.get('mode') || 'preview')
  const withStake = form!.get('stakeholders') === '1'
  const tax = await loadTaxonomy(c.env.DB)
  const p = parseIsentiaAlert(raw, tax)
  if (!p.records.length) return c.json({ ok: false, error: isIsentiaAlert(raw) ? 'This looks like an Isentia alert, but no news records could be read from it. Nothing was saved.' : 'This does not look like an Isentia news alert. Nothing was saved.', preview: p }, 422)
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10) // Malaysia time
  const recs = p.records.filter((r) => withStake || r.section !== 'stakeholders')
  const stakeLeft = p.records.length - recs.length
  if (withStake) for (const [l, n] of Object.entries(unmappedIn(p.records.filter((r) => r.section === 'stakeholders')))) p.flags.push({ level: 'warning', where: l, message: `Company label "${l}" (${n} record(s)) is not in the company list — kept as Isentia wrote it, not reassigned.` })
  // Article date = Brief date. A weekend article goes to the next weekday's Brief and keeps its own date.
  const briefFor = (d: string) => {
    const t = new Date(d + 'T00:00:00Z'), w = t.getUTCDay()
    return w === 6 || w === 0 ? new Date(t.getTime() + (w === 6 ? 2 : 1) * 86400000).toISOString().slice(0, 10) : d
  }
  const groups = new Map<string, typeof recs>()
  for (const r of recs) { const b = briefFor(r.date); groups.set(b, [...(groups.get(b) || []), r]) }
  const plan = [] as { edition_id: string; date: string; records: number; add: number; already: number; mmc: number; albukhary: number; dates: string[]; action: string }[]
  const work = [] as { id: string; row: EditionRow | null; data: DailyData; add: number }[]
  for (const [date, list] of [...groups.entries()].sort()) {
    const id = dailyId(date)
    const dates = [...new Set(list.map((r) => r.date))].sort()
    if (date > today) { plan.push({ edition_id: id, date, records: list.length, add: 0, already: 0, mmc: 0, albukhary: 0, dates, action: 'skipped — the date is in the future' }); continue }
    const row = await c.env.DB.prepare('SELECT * FROM editions WHERE id = ?').bind(id).first<EditionRow>()
    const data = row ? safeJson<DailyData>(row.data, emptyDaily()) : emptyDaily()
    const have = new Set([...data.mmc_table, ...data.others_table].map(rowKey))
    const fresh = list.filter((r) => { const k = rowKey(r); if (have.has(k)) return false; have.add(k); return true })
    const base = Math.max(0, ...[...data.mmc_table, ...data.others_table].map((r) => +(r.id.match(/^i\d+-(\d+)$/)?.[1] || 0)))
    const rows = toMediaRows(fresh, tax, `i${date.replace(/-/g, '')}-`)
    for (const r of [...rows.mmc, ...rows.others]) r.id = r.id.replace(/-(\d+)$/, (_m, n) => '-' + (base + +n))
    const from = dates.length === 1 && dates[0] === date ? '' : ` (articles dated ${dates.join(', ')})`
    const entry = { edition_id: id, date, records: list.length, add: fresh.length, already: list.length - fresh.length, mmc: rows.mmc.length, albukhary: rows.others.length, dates, action: '' }
    if (!fresh.length) { entry.action = 'no change — every record is already in this Brief' + from; plan.push(entry); continue }
    entry.action = (row && row.status !== 'placeholder'
      ? `add ${fresh.length} media record(s)${entry.already ? `, ${entry.already} already there` : ''} (new draft${row.published_data ? '; the published Brief stays as it is until approved' : ''})`
      : `create a new draft Brief with ${fresh.length} media record(s) — GSC highlights still to be added`) + from
    plan.push(entry)
    data.mmc_table.push(...rows.mmc)
    data.others_table.push(...rows.others)
    // GSC records and stories that came without a link take the link of the same story in the alert.
    const alertByKey = new Map(list.filter((r) => r.url).map((r) => [rowKey(r), r.url]))
    for (const r of [...data.mmc_table, ...data.others_table]) if (!r.url && alertByKey.get(rowKey(r))) r.url = alertByKey.get(rowKey(r))!
    let linked = 0
    for (const h of data.highlights || []) {
      if (h.url) continue
      const m = list.find((r) => r.url && jaccard(tokens(r.headline), tokens(h.headline)) >= 0.6)
      if (m) { h.url = m.url; linked++ }
    }
    if (linked) entry.action += `; links ${linked} highlight(s) to the article`
    work.push({ id, row, data, add: fresh.length })
  }
  if (stakeLeft) p.flags.push({ level: 'info', where: 'Stakeholders News', message: `${stakeLeft} Stakeholders record(s) (e.g. TNB, MRT, Indah Water) are not Group companies and were left out. Tick "Include Stakeholders" to add them.` })
  const preview = { alert_date: p.alert_date, sender: p.sender, sections: p.sections, unmapped: p.unmapped, flags: p.flags, total: p.records.length, plan,
    sample: recs.slice(0, 400).map((r) => ({ section: r.section_label, date: r.date, headline: r.headline, company: r.company_id ? tax.byId[r.company_id]?.name : '', company_label: r.company_label, media: r.media, link: !!r.url })) }
  if (mode !== 'save') return c.json({ ok: true, preview })
  if (!p.ok) return c.json({ ok: false, error: 'The alert has blocking errors; nothing was saved.', preview }, 422)
  const saved: string[] = []
  for (const w of work) {
    const note = `Isentia alert${p.alert_date ? ' of ' + p.alert_date : ''}: added ${w.add} media record(s)`
    if (w.row) await writeWorking(c, w.row, w.data, 'isentia', note)
    else {
      const json = JSON.stringify(w.data), date = w.id.slice(2)
      const start = [...w.data.mmc_table, ...w.data.others_table].reduce((m, r) => (!m || r.date < m ? r.date : m), date)
      await c.env.DB.prepare(`INSERT INTO editions (id, type, edition_date, period_start, period_end, title, owner, status, data, content_hash, version, source_file, created_by) VALUES (?, 'daily', ?, ?, ?, 'MMC Group Daily Media Monitoring', 'GSC', 'draft', ?, ?, 1, NULL, ?)`)
        .bind(w.id, date, start, date, json, await sha256Hex(json), s.name).run()
      await c.env.DB.prepare('INSERT INTO edition_revisions (edition_id, version, status, data, action, actor, note) VALUES (?,1,?,?,?,?,?)').bind(w.id, 'draft', json, 'isentia', s.name, note).run()
      await audit(c.env.DB, s.name, 'edition_isentia', w.id, note, s.id.slice(0, 12))
    }
    saved.push(w.id)
  }
  return c.json({ ok: true, saved, preview })
})

// ---- Database backups (daily by cron; platform admins can list them or run one now)
admin.get('/backups', async (c) => {
  if (!c.get('session').roles.includes('platform_admin')) return c.json({ ok: false, error: 'Only a platform admin can see backups.' }, 403)
  return c.json({ ok: true, backups: await listBackups(c.env) })
})
admin.post('/backups/run', async (c) => {
  const s = c.get('session')
  if (!s.roles.includes('platform_admin')) return c.json({ ok: false, error: 'Only a platform admin can run a backup.' }, 403)
  return c.json({ ok: true, ...(await backupDatabase(c.env, s.name)) })
})

// ---- Weekly PDF upload
admin.post('/weekly/upload', async (c) => {
  const s = c.get('session')
  if (!canEdit(s, 'weekly')) return c.json({ ok: false, error: 'Weekly upload requires the weekly editor role.' }, 403)
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file') as File | null
  if (!file || typeof file === 'string' || !/\.pdf$/i.test(file.name)) return c.json({ ok: false, error: 'Choose a PDF file.' }, 400)
  if (file.size > 20 * 1024 * 1024) return c.json({ ok: false, error: 'PDF too large (20 MB max).' }, 413)
  const buf = await file.arrayBuffer()
  const { text, pages } = await pdfToText(buf)
  if (text.replace(/\s/g, '').length < 500) return c.json({ ok: false, error: 'The PDF has almost no extractable text (it may be scanned images). Nothing was saved.' }, 422)
  const dates = detectWeeklyDates(text)
  if (!dates.date) return c.json({ ok: false, error: 'No reporting date or period was found in the PDF text. Nothing was saved.', pages }, 422)
  let extracted
  try { extracted = await extractWeekly(c.env, text) } catch (e) { return c.json({ ok: false, error: (e as Error).message, detected: dates, pages }, 422) }
  const id = weeklyId(dates.date)
  const key = `weekly-source/${id}-${crypto.randomUUID()}.pdf`
  await c.env.R2.put(key, buf, { httpMetadata: { contentType: 'application/pdf' } })
  const sourceFile = JSON.stringify({ name: file.name, r2_key: key, size: file.size })
  const existing = await c.env.DB.prepare('SELECT * FROM editions WHERE id = ?').bind(id).first<EditionRow>()
  if (existing) await writeWorking(c, existing, extracted.data, 'import', `PDF re-extracted (${file.name})`, { source_file: sourceFile as any, period_start: dates.period_start, period_end: dates.period_end })
  else {
    const wk = id.split('-')[2]
    await c.env.DB.prepare(`INSERT INTO editions (id, type, edition_date, period_start, period_end, title, owner, status, data, content_hash, version, source_file, created_by) VALUES (?, 'weekly', ?, ?, ?, ?, 'Maida Vale', 'draft', ?, ?, 1, ?, ?)`)
      .bind(id, dates.date, dates.period_start, dates.period_end, `Weekly Brief — Week ${+wk}, ${id.split('-')[1]}`, JSON.stringify(extracted.data), await sha256Hex(JSON.stringify(extracted.data)), sourceFile, s.name).run()
    await c.env.DB.prepare('INSERT INTO edition_revisions (edition_id, version, status, data, action, actor, note) VALUES (?,1,?,?,?,?,?)').bind(id, 'draft', JSON.stringify(extracted.data), 'import', s.name, `PDF extracted (${file.name})`).run()
  }
  await audit(c.env.DB, s.name, 'weekly_upload', id, file.name, s.id.slice(0, 12))
  return c.json({ ok: true, edition_id: id, detected: dates, warnings: extracted.warnings, items: extracted.data.items.length })
})

admin.post('/attachments', async (c) => {
  const s = c.get('session')
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file') as File | null
  const editionId = String(form?.get('edition_id') || '')
  const r = await editableRow(c, editionId)
  if (r.error) return r.error
  if (!canEdit(s, r.row!.type)) return c.json({ ok: false, error: 'Editor role required.' }, 403)
  if (!file || typeof file === 'string') return c.json({ ok: false, error: 'Choose a file.' }, 400)
  if (file.size > 15 * 1024 * 1024 || !/^(image\/(png|jpeg|webp)|application\/pdf)$/.test(file.type)) return c.json({ ok: false, error: 'PNG, JPEG, WebP or PDF up to 15 MB.' }, 400)
  const id = crypto.randomUUID()
  const key = `attachments/${editionId}/${id}`
  await c.env.R2.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } })
  await c.env.DB.prepare('INSERT INTO attachments (id, edition_id, name, content_type, size, r2_key, uploaded_by) VALUES (?,?,?,?,?,?,?)').bind(id, editionId, file.name.slice(0, 120), file.type, file.size, key, s.name).run()
  await audit(c.env.DB, s.name, 'attachment_upload', editionId, file.name, s.id.slice(0, 12))
  return c.json({ ok: true, id })
})

// ---- Add one news item: read a link / PDF / screenshot / pasted text and draft a highlight
admin.post('/daily/news/read', async (c) => {
  const s = c.get('session')
  if (!canEdit(s, 'daily')) return c.json({ ok: false, error: 'Requires a daily editor role.' }, 403)
  const form = await c.req.formData().catch(() => null)
  if (!form) return c.json({ ok: false, error: 'Nothing was sent.' }, 400)
  const url = String(form.get('url') || '').trim()
  const pasted = String(form.get('text') || '').trim().slice(0, 60_000)
  const file = form.get('file') as File | null
  let src: NewsSource
  try {
    if (file && typeof file !== 'string' && file.size) {
      if (file.size > 15 * 1024 * 1024) return c.json({ ok: false, error: 'File too large (15 MB max).' }, 413)
      const buf = await file.arrayBuffer()
      if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
        src = { kind: 'pdf', url: '', title: '', publisher: '', date: '', text: (await pdfToLines(buf)).text }
      } else if (/^image\/(png|jpeg|webp)$/.test(file.type)) {
        if (file.size > 6 * 1024 * 1024) return c.json({ ok: false, error: 'Screenshot too large (6 MB max). Crop it to the article.' }, 413)
        src = { kind: 'screenshot', url: '', title: '', publisher: '', date: '', text: '', image: { b64: b64(buf), type: file.type } }
      } else return c.json({ ok: false, error: 'Upload a PDF, PNG, JPG or WebP file.' }, 400)
    } else if (url) src = await readLink(url)
    else if (pasted) src = { kind: 'text', url: '', title: '', publisher: '', date: '', text: pasted }
    else return c.json({ ok: false, error: 'Paste a link or article text, or choose a file.' }, 400)
    const tax = await loadTaxonomy(c.env.DB)
    const draft = await draftNews(c.env, src, tax)
    if (url && src.kind !== 'link') draft.url = url
    await audit(c.env.DB, s.name, 'news_read', '', `${src.kind}: ${draft.headline.slice(0, 80)}`, s.id.slice(0, 12))
    return c.json({ ok: true, draft })
  } catch (e) { return c.json({ ok: false, error: (e as Error).message || 'The article could not be read.' }, 422) }
})

admin.post('/daily/news/add', async (c) => {
  const s = c.get('session')
  if (!canEdit(s, 'daily')) return c.json({ ok: false, error: 'Requires a daily editor role.' }, 403)
  const form = await c.req.formData().catch(() => null)
  const b = safeJson<any>(String(form?.get('item') || ''), null)
  if (!b) return c.json({ ok: false, error: 'Nothing was sent.' }, 400)
  const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
  const date = str(b.article_date, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return c.json({ ok: false, error: 'Enter the article date.' }, 400)
  const headline = str(b.headline, 300), brief = str(b.brief, 1500)
  if (!headline || !brief) return c.json({ ok: false, error: 'A headline and a Brief are required.' }, 400)
  if (!b.reviewed) return c.json({ ok: false, error: 'Tick the box to confirm you have checked the draft against the article.' }, 400)
  // The article goes into the Brief of its own date — never into another day's Brief.
  const row = await c.env.DB.prepare('SELECT * FROM editions WHERE id = ?').bind(dailyId(date)).first<EditionRow>()
  if (!row) return c.json({ ok: false, error: `There is no Daily Brief for ${date}. Articles go into the Brief of the same date.` }, 404)
  const tax = await loadTaxonomy(c.env.DB)
  const company_ids = (Array.isArray(b.company_ids) ? b.company_ids : []).filter((id: string) => tax.byId[id] && tax.byId[id].group !== 'external').slice(0, 6)
  const groups = ['mmc', 'drb_hicom', 'tradewinds', 'other']
  const data = safeJson<DailyData>(row.data, emptyDaily())
  data.highlights = data.highlights || []
  const id = `n${Date.now().toString(36)}`
  let attachment: string | null = null
  const file = form!.get('file') as File | null
  if (file && typeof file !== 'string' && file.size && file.size <= 15 * 1024 * 1024 && /^(application\/pdf|image\/(png|jpeg|webp))$/.test(file.type)) {
    attachment = crypto.randomUUID()
    const key = `attachments/${row.id}/${attachment}`
    await c.env.R2.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } })
    await c.env.DB.prepare('INSERT INTO attachments (id, edition_id, name, content_type, size, r2_key, uploaded_by) VALUES (?,?,?,?,?,?,?)').bind(attachment, row.id, file.name.slice(0, 120) || 'article', file.type, file.size, key, s.name).run()
  }
  const h = {
    id, group: (groups.includes(b.group) ? b.group : resolveHighlightGroup({ group: 'other', company_ids } as any, tax)) as any,
    headline, lang: ['en', 'ms', 'zh'].includes(b.lang) ? b.lang : 'en', brief, insight: str(b.insight, 1000),
    publisher: str(b.publisher, 120), article_date: date, url: /^https?:\/\//.test(str(b.url, 1000)) ? str(b.url, 1000) : '',
    company_ids, source_company_label: company_ids.map((x: string) => tax.byId[x].name).join(', '),
    ai_draft: !!b.ai_draft, ai_reviewed: true, added_by: s.name, source_attachment: attachment,
  }
  data.highlights.push(h as any)
  const version = await writeWorking(c, row, data, 'add_news', `Added "${headline.slice(0, 80)}"${b.ai_draft ? ' (AI-assisted draft, checked by ' + s.name + ')' : ''}`)
  return c.json({ ok: true, edition_id: row.id, version, highlight_id: id })
})

admin.post('/daily/:id/highlight/:hid/remove', async (c) => {
  const r = await editableRow(c, c.req.param('id'))
  if (r.error) return r.error
  if (!canEdit(c.get('session'), 'daily') || r.row!.type !== 'daily') return c.json({ ok: false, error: 'Requires a daily editor role.' }, 403)
  const data = safeJson<DailyData>(r.row!.data, emptyDaily())
  const h = (data.highlights || []).find((x) => x.id === c.req.param('hid'))
  if (!h) return c.json({ ok: false, error: 'Highlight not found.' }, 404)
  data.highlights = data.highlights.filter((x) => x !== h)
  const version = await writeWorking(c, r.row!, data, 'remove_highlight', `Removed "${h.headline.slice(0, 80)}"`)
  return c.json({ ok: true, version })
})

admin.get('/notes', async (c) => {
  const s = c.get('session')
  if (!noteAdmin(s)) return c.json({ ok: false, error: 'Admins only.' }, 403)
  const kind = c.req.query('kind') || ''
  const rows = (await c.env.DB.prepare(`SELECT n.*, e.edition_date, e.type FROM reader_notes n LEFT JOIN editions e ON e.id = n.edition_id ${NOTE_KINDS.includes(kind) ? 'WHERE n.kind = ?' : ''} ORDER BY n.created_at DESC LIMIT 500`).bind(...(NOTE_KINDS.includes(kind) ? [kind] : [])).all()).results
  return c.json({ ok: true, notes: rows })
})

// ---- Macro indicators: editors add published values (never calculated or estimated)
admin.put('/indicators', async (c) => {
  const s = c.get('session')
  if (!(canEdit(s, 'daily') || canEdit(s, 'weekly'))) return c.json({ ok: false, error: 'Editor role required.' }, 403)
  const b = await c.req.json<any>().catch(() => null)
  if (!Array.isArray(b?.indicators)) return c.json({ ok: false, error: 'Nothing to save.' }, 400)
  const clean: Indicator[] = []
  for (const i of b.indicators.slice(0, 40)) {
    const id = String(i.id || '').replace(/[^a-z0-9_]/gi, '').slice(0, 40)
    const label = String(i.label || '').trim().slice(0, 80)
    if (!id || !label) return c.json({ ok: false, error: 'Every indicator needs a name.' }, 400)
    const series = (Array.isArray(i.series) ? i.series : [])
      .filter((p: any) => /^\d{4}-\d{2}-\d{2}$/.test(p?.date) && Number.isFinite(+p?.value) && String(p.value).trim() !== '')
      .map((p: any) => ({ date: p.date, value: +p.value, ...(p.display ? { display: String(p.display).slice(0, 80) } : {}) }))
      .sort((a: any, z: any) => a.date.localeCompare(z.date))
    const dates = new Set(series.map((p: any) => p.date))
    if (dates.size !== series.length) return c.json({ ok: false, error: `${label}: two values share a date.` }, 400)
    clean.push({ id, label, unit: String(i.unit || '').slice(0, 20), direction_bad: ['up', 'down'].includes(i.direction_bad) ? i.direction_bad : '', series: series.slice(-104), note: String(i.note || '').slice(0, 400), source: String(i.source || '').slice(0, 160), group: String(i.group || '').slice(0, 40) } as Indicator)
  }
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('macro_indicators', ?)").bind(JSON.stringify(clean)).run()
  await audit(c.env.DB, s.name, 'indicators_update', '', `${clean.length} indicators`, s.id.slice(0, 12))
  return c.json({ ok: true, count: clean.length })
})

admin.post('/ai/draft', async (c) => {
  const s = c.get('session')
  if (!canEdit(s, 'daily')) return c.json({ ok: false, error: 'Editor role required.' }, 403)
  const b = await c.req.json<any>().catch(() => ({}))
  try {
    const out = await draftBriefInsight(c.env, String(b.headline || ''), String(b.source_text || ''))
    await audit(c.env.DB, s.name, 'ai_draft', String(b.edition_id || ''), String(b.headline || '').slice(0, 80), s.id.slice(0, 12))
    return c.json({ ok: true, draft: out, ai_draft: true })
  } catch (e) { return c.json({ ok: false, error: (e as Error).message }, 501) }
})

// ---- Taxonomy
admin.get('/companies', async (c) => c.json({ ok: true, companies: (await loadTaxonomy(c.env.DB)).companies }))
admin.put('/companies/:id', requirePerm('manage_taxonomy'), async (c) => {
  const s = c.get('session')
  const b = await c.req.json<any>().catch(() => ({}))
  const id = c.req.param('id') || ''
  if (!/^[a-z0-9_]{2,40}$/.test(id) || !b.name || !['mmc', 'albukhary', 'external'].includes(b.group_id)) return c.json({ ok: false, error: 'id (a-z, 0-9, _), name and group are required.' }, 400)
  const aliases = Array.isArray(b.aliases) ? b.aliases.map((a: any) => String(a).trim()).filter(Boolean).slice(0, 30) : []
  await c.env.DB.prepare(`INSERT INTO companies (id, name, group_id, parent, sector, aliases, sort_order, confirmed) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, group_id=excluded.group_id, parent=excluded.parent, sector=excluded.sector, aliases=excluded.aliases, sort_order=excluded.sort_order, confirmed=excluded.confirmed`)
    .bind(id, String(b.name).slice(0, 100), b.group_id, String(b.parent || ''), String(b.sector || ''), JSON.stringify(aliases), Number(b.sort_order) || 500, b.confirmed ? 1 : 0).run()
  await audit(c.env.DB, s.name, 'taxonomy_update', id, JSON.stringify({ name: b.name, group: b.group_id, aliases }), s.id.slice(0, 12))
  return c.json({ ok: true })
})

// ---- Access codes & sessions
admin.get('/codes', requirePerm('manage_access'), async (c) => {
  const codes = (await c.env.DB.prepare(`SELECT a.id, a.label, a.code_hint, a.bound_email, a.roles, a.workspaces, a.report_types, a.active, a.expires_at, a.created_by, a.created_at, a.last_used_at, a.use_count,
    (SELECT COUNT(*) FROM sessions s WHERE s.code_id = a.id AND s.revoked = 0 AND s.expires_at > datetime('now')) AS live_sessions FROM access_codes a ORDER BY a.active DESC, a.created_at DESC`).all<any>()).results
  return c.json({ ok: true, codes: codes.map((x) => ({ ...x, roles: safeJson(x.roles, []), workspaces: safeJson(x.workspaces, []), report_types: safeJson(x.report_types, []) })) })
})

function cleanGrant(s: Session, b: any) {
  const roles = (Array.isArray(b.roles) ? b.roles : ['reader']).filter((r: Role) => ROLES.includes(r)) as Role[]
  if (roles.includes('platform_admin') && !s.roles.includes('platform_admin')) return { error: 'Only a platform admin can grant the platform admin role.' }
  const workspaces = (Array.isArray(b.workspaces) ? b.workspaces : []).filter((w: Workspace) => WORKSPACES.includes(w))
  const report_types = (Array.isArray(b.report_types) ? b.report_types : []).filter((t: ReportType) => REPORT_TYPES.includes(t))
  if (!roles.length || !workspaces.length || !report_types.length) return { error: 'Choose at least one role, company workspace and report type.' }
  return { roles, workspaces, report_types }
}

async function issueCode(c: Context<AppEnv>) {
  for (let i = 0; i < 5; i++) {
    const code = generateAccessCode()
    const h = await hashCode(code)
    const clash = await c.env.DB.prepare('SELECT 1 FROM access_codes WHERE code_hash = ?').bind(h).first()
    if (!clash) return { code, hash: h }
  }
  throw new Error('could not generate a unique code')
}

admin.post('/codes', requirePerm('manage_access'), async (c) => {
  const s = c.get('session')
  const b = await c.req.json<any>().catch(() => ({}))
  const g = cleanGrant(s, b)
  if ('error' in g) return c.json({ ok: false, error: g.error }, 400)
  const label = String(b.label || '').trim().slice(0, 80)
  if (label.length < 2) return c.json({ ok: false, error: 'Give the code a label (e.g. "GSC readers — pilot").' }, 400)
  const days = Math.min(Math.max(parseInt(b.expires_days, 10) || 0, 0), 365)
  // A chosen code (e.g. a short shared reader PIN) is a platform-admin decision and
  // is limited to reader access; staff codes are always generated.
  let issued: { code: string; hash: string }
  const custom = normaliseCode(String(b.custom_code || ''))
  if (custom) {
    if (!s.roles.includes('platform_admin')) return c.json({ ok: false, error: 'Only a platform admin can set a chosen code.' }, 403)
    if (custom.length < 4 || custom.length > 24) return c.json({ ok: false, error: 'A chosen code must be 4–24 letters or digits.' }, 400)
    if (custom.length < 12 && g.roles.some((r) => r !== 'reader')) return c.json({ ok: false, error: 'Codes with staff roles must be generated (12 characters). Use a chosen code for readers only.' }, 400)
    const hash = await hashCode(custom)
    if (await c.env.DB.prepare('SELECT 1 FROM access_codes WHERE code_hash = ? AND active = 1').bind(hash).first()) return c.json({ ok: false, error: 'That code is already in use.' }, 409)
    // A revoked code may be issued again: retire the old row's hash (code_hash is unique).
    await c.env.DB.prepare("UPDATE access_codes SET code_hash = 'retired:' || id WHERE code_hash = ? AND active = 0").bind(hash).run()
    issued = { code: custom, hash }
  } else issued = await issueCode(c)
  const bound = String(b.bound_email || '').trim().toLowerCase()
  if (bound && !emailDomainOk(bound, await allowedDomains(c.env.DB))) return c.json({ ok: false, error: 'The personal email must be on an allowed domain.' }, 400)
  if (bound && custom && custom.length < 12) return c.json({ ok: false, error: 'Personal codes are generated; leave the chosen code blank.' }, 400)
  const { code, hash } = issued
  const id = crypto.randomUUID()
  await c.env.DB.prepare('INSERT INTO access_codes (id, label, code_hash, code_hint, roles, workspaces, report_types, expires_at, created_by, bound_email) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(id, label, hash, custom && custom.length < 12 ? '' : code.slice(-3), JSON.stringify(g.roles), JSON.stringify(g.workspaces), JSON.stringify(g.report_types), days ? nowSql(days * 86400) : null, s.name, bound).run()
  await audit(c.env.DB, s.name, 'code_create', id, `${label}; roles=${g.roles.join(',')}; ws=${g.workspaces.join(',')}${bound ? '; for ' + bound : ''}`, s.id.slice(0, 12))
  return c.json({ ok: true, id, code, notice: 'Copy this code now — it is shown only once.' })
})

admin.put('/codes/:id', requirePerm('manage_access'), async (c) => {
  const s = c.get('session')
  const b = await c.req.json<any>().catch(() => ({}))
  const g = cleanGrant(s, b)
  if ('error' in g) return c.json({ ok: false, error: g.error }, 400)
  const cur = await c.env.DB.prepare('SELECT roles FROM access_codes WHERE id = ?').bind(c.req.param('id')).first<any>()
  if (!cur) return c.json({ ok: false, error: 'not found' }, 404)
  if (safeJson<string[]>(cur.roles, []).includes('platform_admin') && !s.roles.includes('platform_admin')) return c.json({ ok: false, error: 'Only a platform admin can change this code.' }, 403)
  await c.env.DB.prepare('UPDATE access_codes SET roles = ?, workspaces = ?, report_types = ? WHERE id = ?').bind(JSON.stringify(g.roles), JSON.stringify(g.workspaces), JSON.stringify(g.report_types), c.req.param('id')).run()
  // Entitlement changes apply immediately: end the code's existing sessions.
  await c.env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE code_id = ?').bind(c.req.param('id')).run()
  await audit(c.env.DB, s.name, 'code_update', c.req.param('id'), `roles=${g.roles.join(',')}; ws=${g.workspaces.join(',')}; types=${g.report_types.join(',')}`, s.id.slice(0, 12))
  return c.json({ ok: true })
})

admin.post('/codes/:id/:action', requirePerm('manage_access'), async (c) => {
  const s = c.get('session')
  const id = c.req.param('id')
  const action = c.req.param('action')
  const cur = await c.env.DB.prepare('SELECT * FROM access_codes WHERE id = ?').bind(id).first<any>()
  if (!cur) return c.json({ ok: false, error: 'not found' }, 404)
  if (safeJson<string[]>(cur.roles, []).includes('platform_admin') && !s.roles.includes('platform_admin')) return c.json({ ok: false, error: 'Only a platform admin can change this code.' }, 403)
  if (action === 'revoke') {
    await c.env.DB.prepare('UPDATE access_codes SET active = 0 WHERE id = ?').bind(id).run()
    await c.env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE code_id = ?').bind(id).run()
    await audit(c.env.DB, s.name, 'code_revoke', id, cur.label, s.id.slice(0, 12))
    return c.json({ ok: true })
  }
  if (action === 'rotate') {
    const { code, hash } = await issueCode(c)
    await c.env.DB.prepare('UPDATE access_codes SET code_hash = ?, code_hint = ?, active = 1 WHERE id = ?').bind(hash, code.slice(-3), id).run()
    await c.env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE code_id = ?').bind(id).run()
    await audit(c.env.DB, s.name, 'code_rotate', id, cur.label, s.id.slice(0, 12))
    return c.json({ ok: true, code, notice: 'New code issued; everyone signed in with the old code has been signed out.' })
  }
  return c.json({ ok: false, error: 'unknown action' }, 400)
})

admin.get('/settings/domains', requirePerm('manage_access'), async (c) => c.json({ ok: true, domains: await allowedDomains(c.env.DB) }))
admin.put('/settings/domains', requirePerm('manage_access'), async (c) => {
  const s = c.get('session')
  if (!s.roles.includes('platform_admin')) return c.json({ ok: false, error: 'Only a platform admin can change the allowed email domains.' }, 403)
  const b = await c.req.json<any>().catch(() => ({}))
  const domains = [...new Set((Array.isArray(b.domains) ? b.domains : []).map((d: any) => String(d).trim().toLowerCase().replace(/^@/, '')).filter((d: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)))].slice(0, 30)
  if (!domains.length) return c.json({ ok: false, error: 'Keep at least one domain, or nobody can sign in.' }, 400)
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('allowed_email_domains', ?)").bind(JSON.stringify(domains)).run()
  await audit(c.env.DB, s.name, 'domains_update', '', domains.join(', '), s.id.slice(0, 12))
  return c.json({ ok: true, domains })
})
admin.get('/sessions', requirePerm('manage_access'), async (c) => {
  const rows = (await c.env.DB.prepare(`SELECT s.id, s.name, s.email, s.code_id, a.label AS code_label, s.roles, s.device, s.created_at, s.last_seen, s.expires_at FROM sessions s LEFT JOIN access_codes a ON a.id = s.code_id
    WHERE s.revoked = 0 AND s.expires_at > datetime('now') ORDER BY s.last_seen DESC LIMIT 300`).all<any>()).results
  return c.json({ ok: true, sessions: rows.map((r) => ({ ...r, id: r.id.slice(0, 16), roles: safeJson(r.roles, []) })) })
})
admin.post('/sessions/:prefix/revoke', requirePerm('manage_access'), async (c) => {
  const s = c.get('session')
  const prefix = c.req.param('prefix') || ''
  if (!/^[0-9a-f]{16}$/.test(prefix)) return c.json({ ok: false, error: 'bad id' }, 400)
  await c.env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE substr(id,1,16) = ?').bind(prefix).run()
  await audit(c.env.DB, s.name, 'session_revoke', prefix, '', s.id.slice(0, 12))
  return c.json({ ok: true })
})

// ---- Analytics
admin.get('/analytics', requirePerm('view_analytics'), async (c) => {
  const db = c.env.DB
  const days = Math.min(Math.max(parseInt(c.req.query('days') || '30', 10) || 30, 7), 180)
  const sample = c.req.query('sample') !== '0'
  const type = REPORT_TYPES.includes(c.req.query('type') as ReportType) ? c.req.query('type') : ''
  const sampleClause = sample ? '' : 'AND is_sample = 0'
  const typeClause = type ? `AND report_type = '${type}'` : ''
  // Anchor the window to the latest event so sample data stays visible in demos.
  const anchor = (await db.prepare(`SELECT MAX(ts) AS m FROM events WHERE 1=1 ${sampleClause}`).first<{ m: string }>())?.m || nowSql()
  const since = new Date(Date.parse(anchor.replace(' ', 'T') + 'Z') - days * 864e5).toISOString().replace('T', ' ').slice(0, 19)
  const q = async (sql: string, ...bind: any[]) => (await db.prepare(sql).bind(...bind).all<any>()).results
  const base = `FROM events WHERE ts >= ? ${sampleClause}`
  const dau = await q(`SELECT substr(ts,1,10) AS day, report_type, COUNT(DISTINCT session_id) AS readers ${base} ${typeClause} GROUP BY day, report_type ORDER BY day`, since)
  const active = (await q(`SELECT COUNT(DISTINCT session_id) AS n ${base} ${typeClause}`, since))[0]?.n || 0
  const wauSince = new Date(Date.parse(anchor.replace(' ', 'T') + 'Z') - 7 * 864e5).toISOString().replace('T', ' ').slice(0, 19)
  const wau = (await q(`SELECT COUNT(DISTINCT session_id) AS n ${base} ${typeClause}`, wauSince))[0]?.n || 0
  const split = await q(`SELECT report_type, COUNT(DISTINCT session_id) AS readers, SUM(action='open_edition') AS opens ${base} AND report_type != '' GROUP BY report_type`, since)
  const devices = await q(`SELECT device, COUNT(DISTINCT session_id) AS readers ${base} ${typeClause} GROUP BY device`, since)
  const features = await q(`SELECT CASE WHEN action='view_tab' THEN 'tab:'||detail ELSE action END AS feature, COUNT(*) AS n ${base} ${typeClause} AND action NOT IN ('open_edition','filter_company','filter_group') GROUP BY feature ORDER BY n DESC`, since)
  const companies = await q(`SELECT detail AS company, COUNT(*) AS n ${base} ${typeClause} AND action='filter_company' GROUP BY detail ORDER BY n DESC LIMIT 12`, since)
  const editionViews = await q(`SELECT edition_id, COUNT(*) AS n ${base} AND action='open_edition' AND edition_id != '' GROUP BY edition_id ORDER BY n DESC LIMIT 12`, since)
  const min = await settingNum(db, 'wordcloud_min_count', 3)
  const termsRaw = await q(`SELECT term, SUM(count) AS n FROM search_terms WHERE day >= ? ${sample ? '' : 'AND is_sample = 0'} ${type ? 'AND report_type = ?' : ''} GROUP BY term ORDER BY n DESC`, since.slice(0, 10), ...(type ? [type] : []))
  const tax = await loadTaxonomy(db)
  const sampleCount = (await db.prepare('SELECT COUNT(*) AS n FROM events WHERE is_sample = 1').first<{ n: number }>())?.n || 0
  const readersTotal = (await db.prepare("SELECT COUNT(DISTINCT name) AS n FROM sessions WHERE expires_at > datetime('now') AND revoked = 0").first<{ n: number }>())?.n || 0
  return c.json({
    ok: true, days, anchor, includes_sample: sample && sampleCount > 0, sample_events: sampleCount, readers_signed_in: readersTotal,
    active_readers: active, weekly_active: wau, dau, split, devices, features,
    companies: companies.map((x) => ({ ...x, name: tax.byId[x.company]?.name || x.company })),
    edition_views: editionViews,
    word_cloud: { min_count: min, terms: termsRaw.filter((t) => t.n >= min), suppressed: termsRaw.filter((t) => t.n < min).length },
  })
})
admin.post('/analytics/purge-sample', requirePerm('view_analytics'), async (c) => {
  const s = c.get('session')
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM events WHERE is_sample = 1'), c.env.DB.prepare('DELETE FROM search_terms WHERE is_sample = 1')])
  await audit(c.env.DB, s.name, 'analytics_purge_sample', '', '', s.id.slice(0, 12))
  return c.json({ ok: true })
})

// Audit log for admins: each entry carries who did it (name and email from their sign-in) and
// whether they are a reader or staff, so it can be filtered by person, kind, action and date.
admin.get('/audit', requirePerm('view_audit'), async (c) => {
  const q = c.req.query()
  const day = (v?: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v! : '')
  const to = day(q.to) || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  const from = day(q.from) || new Date(Date.parse(to + 'T00:00:00Z') - 29 * 86400000).toISOString().slice(0, 10)
  // Dates are Malaysia days; the log is stored in UTC.
  const lo = new Date(Date.parse(from + 'T00:00:00Z') - 8 * 3600000).toISOString().replace('T', ' ').slice(0, 19)
  const hi = new Date(Date.parse(to + 'T00:00:00Z') + 16 * 3600000).toISOString().replace('T', ' ').slice(0, 19)
  const rows = (await c.env.DB.prepare(
    `SELECT a.id, a.ts, a.actor, a.action, a.target, a.detail, s.email AS email, s.roles AS roles
     FROM audit_log a LEFT JOIN sessions s ON a.session_id != '' AND substr(s.id, 1, 12) = a.session_id
     WHERE a.ts >= ? AND a.ts < ? ORDER BY a.id DESC LIMIT 5000`).bind(lo, hi).all<any>()).results
  const out = rows.map((r) => {
    const roles = safeJson<string[]>(r.roles, [])
    let email = r.email || ''
    if (!email && /^login/.test(r.action)) email = (r.detail.match(/[\w.+-]+@[\w-]+\.[\w.]+/) || [''])[0]
    const kind = roles.length ? (roles.some((x) => x !== 'reader') ? 'staff' : 'reader') : r.actor === 'system' || r.actor === 'cron' ? 'system' : 'unknown'
    return { id: r.id, ts: r.ts, actor: r.actor, email, kind, roles, action: r.action, target: r.target, detail: r.detail }
  })
  return c.json({ ok: true, from, to, truncated: rows.length === 5000, audit: out })
})

api.route('/admin', admin)
app.route('/api', api)

app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ ok: false, error: 'not found' }, 404) : c.redirect('/')))
app.onError((err, c) => {
  console.error(err)
  return c.json({ ok: false, error: 'Something went wrong. Please try again.' }, 500)
})

// fetch serves the app; scheduled runs the daily backup (cron in wrangler config, 02:30 MYT).
export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(backupDatabase(env).catch((e) => console.error('backup failed', e)))
  },
}
