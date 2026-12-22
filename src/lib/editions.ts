// Edition access, entitlement filtering and read-time view models.
//
// Readers only ever see an edition's `published_data` snapshot, and only for
// report types and company workspaces their access code grants. Filtering is
// applied here, server-side, before anything leaves the Worker — the same
// filtered data feeds the report views, search, Ask and exports.

import { digestVisible } from './digest'
import type {
  Company, DailyData, DailyHighlight, EditionRow, MediaRow, ReportType, Session, WeeklyData, WeeklyItem, Workspace,
} from './types'
import { escapeRegex, jaccard, safeJson, tokens } from './util'

// ------------------------------------------------------------ taxonomy
export interface Taxonomy {
  companies: Company[]
  byId: Record<string, Company>
  sectors: { id: string; name: string; group: string }[]
  matchers: { id: string; re: RegExp }[]
}

export async function loadTaxonomy(db: D1Database): Promise<Taxonomy> {
  const rows = (await db.prepare('SELECT * FROM companies ORDER BY sort_order, name').all<any>()).results || []
  const companies: Company[] = rows.map((r) => ({ ...r, group: r.group_id, aliases: safeJson<string[]>(r.aliases, []) }))
  const sectorsRow = await db.prepare("SELECT value FROM settings WHERE key = 'sectors'").first<{ value: string }>()
  const byId = Object.fromEntries(companies.map((c) => [c.id, c]))
  const matchers = companies.map((c) => {
    const names = [c.name, ...c.aliases].filter((n) => n && n.length >= 3).sort((a, b) => b.length - a.length)
    return { id: c.id, re: new RegExp(`(^|[^A-Za-z0-9])(${names.map(escapeRegex).join('|')})(?![A-Za-z0-9])`, 'i') }
  })
  return { companies, byId, sectors: safeJson(sectorsRow?.value, []), matchers }
}

export function detectCompanies(tax: Taxonomy, text: string): string[] {
  const out: string[] = []
  for (const m of tax.matchers) if (m.re.test(text)) out.push(m.id)
  return out
}

// Company ids a filter selection covers (a parent includes its subsidiaries).
export function expandCompany(tax: Taxonomy, id: string): Set<string> {
  const set = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const c of tax.companies) if (c.parent && set.has(c.parent) && !set.has(c.id)) { set.add(c.id); grew = true }
  }
  return set
}

export function groupOfCompany(tax: Taxonomy, id: string): Workspace | 'external' | '' {
  return (tax.byId[id]?.group as Workspace) || ''
}

// -------------------------------------------------------- edition access
export const HIGHLIGHT_WS: Record<string, Workspace> = { mmc: 'mmc', drb_hicom: 'albukhary', tradewinds: 'albukhary' }

export function weeklySectionWorkspace(section: string): Workspace | 'shared' {
  if (/^MMC Group/i.test(section)) return 'mmc'
  if (/^Albukhary Group/i.test(section)) return 'albukhary'
  return 'shared'
}

export interface EditionMeta {
  id: string
  type: ReportType
  edition_date: string
  period_start: string
  period_end: string
  title: string
  owner: string
  status: string
  is_demo: boolean
  demo_note: string
  published_at: string | null
  updated_at: string
  placeholder: boolean
}

export function meta(r: EditionRow): EditionMeta {
  return {
    id: r.id, type: r.type, edition_date: r.edition_date, period_start: r.period_start, period_end: r.period_end,
    title: r.title, owner: r.owner, status: r.status, is_demo: !!r.is_demo, demo_note: r.demo_note,
    published_at: r.published_at, updated_at: r.updated_at, placeholder: r.status === 'placeholder' && !r.published_data,
  }
}

// Editions a reader may open: published (or announced placeholders), not withdrawn, allowed report type.
export async function readerEditions(db: D1Database, s: Session, type?: ReportType): Promise<EditionRow[]> {
  const types = s.report_types.filter((t) => !type || t === type)
  if (!types.length) return []
  const rows = await db
    .prepare(
      `SELECT * FROM editions WHERE withdrawn = 0 AND (published_data IS NOT NULL OR status = 'placeholder')
       AND type IN (${types.map(() => '?').join(',')}) ORDER BY edition_date DESC`,
    )
    .bind(...types)
    .all<EditionRow>()
  return rows.results || []
}

// An ungrouped highlight is visible to a workspace that owns one of its tagged companies;
// untagged ungrouped highlights default to MMC (the primary audience).
export function highlightWorkspaces(h: DailyHighlight, tax?: Taxonomy): Workspace[] {
  const out = new Set<Workspace>()
  for (const id of h.company_ids || []) {
    const g = tax?.byId[id]?.group
    if (g === 'mmc' || g === 'albukhary') out.add(g)
  }
  return out.size ? [...out] : ['mmc']
}

// A highlight GSC listed under a bare "Key highlights" heading is filed under the group
// its company tags all belong to (e.g. Kontena Nasional → MMC Group). Mixed or untagged
// highlights stay 'other' and are shown as "Other key highlights".
export function resolveHighlightGroup(h: DailyHighlight, tax?: Taxonomy): DailyHighlight['group'] {
  if (h.group !== 'other' || !tax || !h.company_ids?.length) return h.group
  const top = (id: string): string => {
    let c: Taxonomy['byId'][string] | undefined = tax.byId[id], guard = 0
    while (c && guard++ < 6) {
      if (c.group === 'mmc') return 'mmc'
      if (c.id === 'drb_hicom' || c.id === 'tradewinds') return c.id
      c = c.parent ? tax.byId[c.parent] : undefined
    }
    return ''
  }
  const gs = new Set(h.company_ids.map(top))
  const [g] = [...gs]
  return gs.size === 1 && g ? (g as DailyHighlight['group']) : 'other'
}

export function filterDaily(d: DailyData, ws: Workspace[], tax?: Taxonomy): DailyData {
  return {
    ...d,
    highlights: (d.highlights || []).map((h) => ({ ...h, group: resolveHighlightGroup(h, tax) })).filter((h) => (h.group === 'other' ? highlightWorkspaces(h, tax) : [HIGHLIGHT_WS[h.group]]).some((w) => ws.includes(w))),
    front_page: d.front_page || [], // general business front pages — part of every daily edition
    mmc_table: ws.includes('mmc') ? d.mmc_table || [] : [],
    others_table: ws.includes('albukhary') ? d.others_table || [] : [],
    exec_highlights: ws.includes('mmc') && ws.includes('albukhary') ? d.exec_highlights : undefined,
    digest: d.digest ? { ...d.digest, items: d.digest.items.filter((it) => digestVisible(it, ws, tax)) } : undefined,
  }
}

export function filterWeekly(w: WeeklyData, ws: Workspace[]): WeeklyData {
  return {
    ...w,
    items: (w.items || []).filter((i) => {
      const k = weeklySectionWorkspace(i.section)
      return k === 'shared' || ws.includes(k)
    }),
  }
}

export function publishedBody(r: EditionRow, s: Session, tax?: Taxonomy): DailyData | WeeklyData | null {
  if (!r.published_data) return null
  if (r.type === 'daily') return filterDaily(safeJson<DailyData>(r.published_data, emptyDaily()), s.workspaces, tax)
  return filterWeekly(safeJson<WeeklyData>(r.published_data, emptyWeekly()), s.workspaces)
}

export function emptyDaily(): DailyData {
  return { highlights: [], front_page: [], mmc_table: [], others_table: [] }
}
export function emptyWeekly(): WeeklyData {
  return { exec_summary: '', speed_read: [], structural: '', pulse: [], items: [], watchlist: [] }
}

// ------------------------------------------------------------ daily model
export function storyKey(r: { cluster?: string; headline: string; company_id?: string; company_ids?: string[] }) {
  return r.cluster ? `c:${r.cluster}` : ''
}

export interface Cluster {
  key: string
  headline: string
  company_id: string
  records: MediaRow[]
  languages: string[]
  first_date: string
  last_date: string
}

// Groups repeated coverage of one event into a story cluster without losing
// any source record. Explicit editor clusters win; otherwise records about
// the same company with near-identical headlines are grouped. Cross-language
// grouping relies on the editor's cluster id (no machine translation).
export function clusterRows(rows: MediaRow[]): Cluster[] {
  const clusters: Cluster[] = []
  for (const r of rows) {
    const t = tokens(r.headline)
    let target = clusters.find((c) =>
      r.cluster ? c.key === `c:${r.cluster}` : !c.key.startsWith('c:') && c.company_id === r.company_id && jaccard(tokens(c.headline), t) >= 0.6,
    )
    if (!target) {
      target = { key: r.cluster ? `c:${r.cluster}` : `a:${r.id}`, headline: r.headline, company_id: r.company_id, records: [], languages: [], first_date: r.date, last_date: r.date }
      clusters.push(target)
    }
    target.records.push(r)
    if (r.lang && !target.languages.includes(r.lang)) target.languages.push(r.lang)
    if (r.date < target.first_date) target.first_date = r.date
    if (r.date > target.last_date) target.last_date = r.date
    // Prefer an English headline as the cluster title when available.
    if (r.lang === 'en' && target.records[0].lang !== 'en') target.headline = r.headline
  }
  return clusters
}

export interface DailyView {
  data: DailyData
  stats: {
    source_records: number
    unique_stories: number
    mmc_records: number
    albukhary_records: number
    highlights: number
    front_page: number
    new_stories: number
    continuing_stories: number
    companies_covered: number
  }
  clusters: { mmc: Cluster[]; others: Cluster[] }
  changes: {
    previous: { id: string; edition_date: string } | null
    new: { headline: string; company_id: string; records: number; table: string }[] // table: 'table' | 'highlight'
    continuing: { headline: string; company_id: string; records: number; previous_records: number; table: string }[]
    not_repeated: { headline: string; company_id: string }[]
  }
  related: Record<string, { edition_id: string; edition_date: string; headline: string; media: string; date: string }[]>
  company_counts: { company_id: string; records: number; stories: number }[]
  exec_highlights: string[]
}

// A "story unit" is one development: a media-table cluster, or a key highlight
// that no table cluster already covers (reports may carry highlights only).
interface Unit { key: string; headline: string; company_ids: string[]; records: number; source: 'table' | 'highlight' }
function unitsOf(d: DailyData): { units: Unit[]; mmcC: Cluster[]; othC: Cluster[] } {
  const mmcC = clusterRows(d.mmc_table || [])
  const othC = clusterRows(d.others_table || [])
  const units: Unit[] = [...mmcC, ...othC].map((c) => ({ key: c.key, headline: c.headline, company_ids: c.company_id ? [c.company_id] : [], records: c.records.length, source: 'table' as const }))
  for (const h of d.highlights || []) {
    const hu: Unit = { key: h.cluster ? `c:${h.cluster}` : `h:${h.id}`, headline: h.headline, company_ids: h.company_ids || [], records: 1, source: 'highlight' }
    if (!units.some((u) => sameUnit(u, hu))) units.push(hu)
  }
  return { units, mmcC, othC }
}
function sameUnit(a: { key: string; headline: string; company_ids: string[] }, b: { key: string; headline: string; company_ids: string[] }) {
  if (a.key.startsWith('c:') && a.key === b.key) return true
  const sameCo = (!a.company_ids.length && !b.company_ids.length) || a.company_ids.some((x) => b.company_ids.includes(x))
  return sameCo && jaccard(tokens(a.headline), tokens(b.headline)) >= 0.5
}

export function dailyView(d: DailyData, previous: { row: EditionRow; data: DailyData }[]): DailyView {
  const { units, mmcC, othC } = unitsOf(d)
  const prev = previous[0]
  const prevUnits = prev ? unitsOf(prev.data).units : []
  const changes: DailyView['changes'] = { previous: prev ? { id: prev.row.id, edition_date: prev.row.edition_date } : null, new: [], continuing: [], not_repeated: [] }
  if (prev) {
    for (const u of units) {
      const match = prevUnits.find((p) => sameUnit(u, p))
      const base = { headline: u.headline, company_id: u.company_ids[0] || '', records: u.records, table: u.source }
      if (match) changes.continuing.push({ ...base, previous_records: match.records })
      else changes.new.push(base)
    }
    for (const p of prevUnits) if (!units.some((u) => sameUnit(u, p))) changes.not_repeated.push({ headline: p.headline, company_id: p.company_ids[0] || '' })
  }

  // Related previous coverage for each highlight: same cluster, or same company with a similar headline,
  // across earlier editions' highlights and media records.
  const related: DailyView['related'] = {}
  for (const h of d.highlights || []) {
    const ht = tokens(h.headline)
    const list: DailyView['related'][string] = []
    for (const p of previous) {
      const cands = [
        ...(p.data.highlights || []).map((x) => ({ cluster: x.cluster, headline: x.headline, cos: x.company_ids || [], media: x.publisher || '', date: x.article_date || '' })),
        ...[...(p.data.mmc_table || []), ...(p.data.others_table || [])].map((r) => ({ cluster: r.cluster, headline: r.headline, cos: r.company_ids?.length ? r.company_ids : r.company_id ? [r.company_id] : [], media: r.media, date: r.date })),
      ]
      for (const r of cands) {
        if ((h.cluster && h.cluster === r.cluster) || (h.company_ids.some((x) => r.cos.includes(x)) && jaccard(ht, tokens(r.headline)) >= 0.3)) {
          if (!list.some((x) => x.edition_id === p.row.id && x.headline === r.headline)) list.push({ edition_id: p.row.id, edition_date: p.row.edition_date, headline: r.headline, media: r.media, date: r.date })
        }
      }
    }
    related[h.id] = list.slice(0, 6)
  }

  const counts: Record<string, { records: number; stories: number }> = {}
  for (const u of units) {
    for (const k of u.company_ids.length ? u.company_ids : ['(unmapped)']) {
      counts[k] = counts[k] || { records: 0, stories: 0 }
      counts[k].records += u.records
      counts[k].stories += 1
    }
  }
  const source_records = (d.mmc_table || []).length + (d.others_table || []).length
  return {
    data: d,
    stats: {
      source_records,
      unique_stories: units.length,
      mmc_records: (d.mmc_table || []).length,
      albukhary_records: (d.others_table || []).length,
      highlights: (d.highlights || []).length,
      front_page: (d.front_page || []).length,
      new_stories: changes.new.length,
      continuing_stories: changes.continuing.length,
      companies_covered: Object.keys(counts).filter((k) => k !== '(unmapped)').length,
    },
    clusters: { mmc: mmcC, others: othC },
    changes,
    related,
    company_counts: Object.entries(counts).map(([company_id, v]) => ({ company_id, ...v })).sort((a, b) => b.records - a.records),
    exec_highlights: d.exec_highlights?.length ? d.exec_highlights : (d.highlights || []).map((h) => h.headline),
  }
}

// ----------------------------------------------------------- weekly model
const GRADE_RANK: Record<string, number> = { critical: 0, negative: 1, mixed: 2, neutral: 3, positive: 4 }

export function itemWorkspaceRank(tax: Taxonomy, item: WeeklyItem): number {
  const ws = weeklySectionWorkspace(item.section)
  if (ws === 'mmc') return 0
  if (item.entities.some((e) => tax.byId[e]?.group === 'mmc')) return 1
  if (ws === 'albukhary') return 2
  return 3
}

export interface WeeklyView {
  data: WeeklyData
  sections: { title: string; workspace: string; items: WeeklyItem[] }[]
  mmc_lead: { id: string; headline: string; grade: string; section: string; entities: string[] }[]
  speed_read_ranked: { text: string; item_id: string | null; rank: number; mmc: boolean }[]
  watchlist_ranked: { text: string; entities: string[]; workspace: string }[]
  regulatory: { id: string; headline: string; text: string; section: string; entities: string[] }[]
  changes: {
    previous: { id: string; edition_date: string } | null
    new_items: { id: string; headline: string; section: string; grade: string }[]
    continuing: { id: string; headline: string; section: string; previous_headline: string }[]
    pulse_moves: { indicator: string; weekly: string; previous: string; direction: string }[]
    watch_new: string[]
  }
  sector_heat: { section: string; workspace: string; items: number; negative: number; positive: number; mixed: number }[]
}

export function weeklyView(tax: Taxonomy, w: WeeklyData, sectionOrder: string[], prev: { row: EditionRow; data: WeeklyData } | null): WeeklyView {
  const items = w.items || []
  const order = [...sectionOrder, ...items.map((i) => i.section).filter((s) => !sectionOrder.includes(s))]
  const sections = order
    .map((title) => ({
      title,
      workspace: weeklySectionWorkspace(title),
      items: items.filter((i) => i.section === title).sort((a, b) => (GRADE_RANK[a.grade.toLowerCase()] ?? 5) - (GRADE_RANK[b.grade.toLowerCase()] ?? 5)),
    }))
    .filter((s) => s.items.length)

  const mmcItems = items.filter((i) => weeklySectionWorkspace(i.section) === 'mmc')
  const mmc_lead = mmcItems
    .sort((a, b) => (GRADE_RANK[a.grade.toLowerCase()] ?? 5) - (GRADE_RANK[b.grade.toLowerCase()] ?? 5))
    .slice(0, 6)
    .map((i) => ({ id: i.id, headline: i.headline, grade: i.grade, section: i.section, entities: i.entities }))

  // Speed Read: match each line back to its report item, then rank MMC-first and by severity.
  const speed_read_ranked = (w.speed_read || []).map((text, idx) => {
    const t = tokens(text)
    let best: WeeklyItem | null = null
    let bestScore = 0
    for (const i of items) {
      const sc = jaccard(t, tokens(i.headline + ' ' + i.summary.slice(0, 300)))
      if (sc > bestScore) { bestScore = sc; best = i }
    }
    const mentioned = detectCompanies(tax, text)
    const item = bestScore >= 0.08 ? best : null
    const mmc = mentioned.some((e) => tax.byId[e]?.group === 'mmc') || (!!item && itemWorkspaceRank(tax, item) <= 1)
    const sev = item ? GRADE_RANK[item.grade.toLowerCase()] ?? 5 : 5
    return { text, item_id: item?.id || null, rank: (mmc ? 0 : 10) + sev + idx / 100, mmc }
  }).sort((a, b) => a.rank - b.rank)

  const watchlist_ranked = (w.watchlist || []).map((text) => {
    const entities = detectCompanies(tax, text)
    const workspace = entities.some((e) => tax.byId[e]?.group === 'mmc') ? 'mmc' : entities.some((e) => tax.byId[e]?.group === 'albukhary') ? 'albukhary' : 'shared'
    return { text, entities, workspace }
  }).sort((a, b) => ['mmc', 'albukhary', 'shared'].indexOf(a.workspace) - ['mmc', 'albukhary', 'shared'].indexOf(b.workspace))

  const regulatory = items
    .filter((i) => (i.regulatory || '').trim().length > 20)
    .sort((a, b) => itemWorkspaceRank(tax, a) - itemWorkspaceRank(tax, b))
    .map((i) => ({ id: i.id, headline: i.headline, text: i.regulatory, section: i.section, entities: i.entities }))

  const changes: WeeklyView['changes'] = { previous: prev ? { id: prev.row.id, edition_date: prev.row.edition_date } : null, new_items: [], continuing: [], pulse_moves: [], watch_new: [] }
  if (prev) {
    for (const i of items) {
      const m = prev.data.items.find((p) => jaccard(tokens(p.headline + ' ' + p.entities.join(' ')), tokens(i.headline + ' ' + i.entities.join(' '))) >= 0.3)
      if (m) changes.continuing.push({ id: i.id, headline: i.headline, section: i.section, previous_headline: m.headline })
      else changes.new_items.push({ id: i.id, headline: i.headline, section: i.section, grade: i.grade })
    }
    changes.new_items.sort((a, b) => itemWorkspaceRankBySection(a.section) - itemWorkspaceRankBySection(b.section))
    for (const wl of w.watchlist || []) if (!prev.data.watchlist.some((p) => jaccard(tokens(p), tokens(wl)) >= 0.4)) changes.watch_new.push(wl)
  }
  changes.pulse_moves = (w.pulse || []).map((p) => ({ indicator: p.indicator, weekly: p.weekly, previous: p.previous, direction: p.direction }))

  const sector_heat = sections.map((s) => ({
    section: s.title,
    workspace: s.workspace,
    items: s.items.length,
    negative: s.items.filter((i) => /negative|critical/i.test(i.grade)).length,
    positive: s.items.filter((i) => /positive/i.test(i.grade)).length,
    mixed: s.items.filter((i) => /mixed|neutral/i.test(i.grade)).length,
  }))

  return { data: w, sections, mmc_lead, speed_read_ranked, watchlist_ranked, regulatory, changes, sector_heat }
}

function itemWorkspaceRankBySection(section: string) {
  const ws = weeklySectionWorkspace(section)
  return ws === 'mmc' ? 0 : ws === 'albukhary' ? 1 : 2
}

// Validation used before submit/publish. Never publish an empty edition.
export function validateForPublish(type: ReportType, data: DailyData | WeeklyData): string[] {
  const errs: string[] = []
  if (type === 'daily') {
    const d = data as DailyData
    const n = (d.highlights?.length || 0) + (d.mmc_table?.length || 0) + (d.others_table?.length || 0) + (d.front_page?.length || 0)
    if (!n) errs.push('The edition has no records.')
    for (const h of d.highlights || []) {
      if (!h.headline?.trim()) errs.push(`Highlight ${h.id}: headline is missing.`)
      if (h.ai_draft && !h.ai_reviewed) errs.push(`Highlight "${h.headline.slice(0, 60)}": AI-drafted Brief/Insight has not been reviewed.`)
    }
    for (const r of [...(d.mmc_table || []), ...(d.others_table || [])]) {
      if (!r.headline?.trim() || !r.date) errs.push(`Media record ${r.id}: headline or date missing.`)
    }
  } else {
    const w = data as WeeklyData
    if (!w.items?.length) errs.push('The edition has no news items.')
    if (!w.exec_summary?.trim()) errs.push('Executive summary is missing.')
    for (const i of w.items || []) if (i.ai_draft && !i.ai_reviewed) errs.push(`Item "${i.headline.slice(0, 60)}": AI draft not reviewed.`)
  }
  return errs
}

export function companyLabel(tax: Taxonomy, h: DailyHighlight) {
  return h.company_ids.map((id) => tax.byId[id]?.name || id).join(', ') || h.source_company_label
}
