// Retrieval-only Ask and Archive Search over the editions a reader may see.
//
// No language model is called: every line of an answer is a stored record
// (with its edition date and source), so nothing can be invented. When the
// evidence is thin the answer says so instead of stretching.

import type { DailyData, EditionRow, Indicator, ReportType, Session, WeeklyData } from './types'
import type { Taxonomy } from './editions'
import { detectCompanies, expandCompany, highlightWorkspaces, publishedBody, weeklySectionWorkspace } from './editions'
import { tokens } from './util'

export interface Doc {
  id: string
  kind: 'daily_highlight' | 'daily_media' | 'daily_front_page' | 'daily_digest' | 'weekly_item' | 'weekly_watch' | 'weekly_pulse'
  report_type: ReportType
  edition_id: string
  edition_date: string
  is_demo: boolean
  title: string
  body: string
  extra: { label: string; text: string }[]
  companies: string[]
  group: string
  source: string
  url: string
  date: string
  anchor: string
}

export function buildDocs(tax: Taxonomy, rows: EditionRow[], s: Session): Doc[] {
  const docs: Doc[] = []
  for (const r of rows) {
    const body = publishedBody(r, s, tax)
    if (!body) continue
    const base = { report_type: r.type, edition_id: r.id, edition_date: r.edition_date, is_demo: !!r.is_demo }
    if (r.type === 'daily') {
      const d = body as DailyData
      for (const h of d.highlights) {
        docs.push({
          ...base, id: `${r.id}:${h.id}`, kind: 'daily_highlight', title: h.headline, body: h.brief,
          extra: [{ label: 'Insight', text: h.insight }], companies: h.company_ids, group: h.group === 'mmc' ? 'mmc' : h.group === 'other' ? highlightWorkspaces(h, tax)[0] : 'albukhary',
          source: h.publisher, url: h.url, date: h.article_date, anchor: `hl-${h.id}`,
        })
      }
      for (const [table, group] of [['mmc_table', 'mmc'], ['others_table', 'albukhary']] as const) {
        for (const m of d[table]) {
          docs.push({
            ...base, id: `${r.id}:${m.id}`, kind: 'daily_media', title: m.headline, body: '', extra: [],
            companies: m.company_id ? [m.company_id] : detectCompanies(tax, m.company_label), group,
            source: m.media, url: m.url, date: m.date, anchor: `row-${m.id}`,
          })
        }
      }
      for (const f of d.front_page) {
        docs.push({ ...base, id: `${r.id}:${f.id}`, kind: 'daily_front_page', title: f.headline, body: '', extra: [], companies: detectCompanies(tax, f.headline), group: 'shared', source: f.media, url: '', date: f.date, anchor: `fp-${f.id}` })
      }
      for (const it of d.digest?.items || []) {
        const ws = [...new Set(it.company_ids.map((c) => tax.byId[c]?.group_id))]
        docs.push({
          ...base, id: `${r.id}:${it.id}`, kind: 'daily_digest', title: it.headline, body: it.what,
          extra: [{ label: 'Impact', text: it.impact }].filter((e) => e.text), companies: it.company_ids,
          group: ws.length === 1 ? (ws[0] as any) : 'shared', source: `${it.source} — wider news`, url: it.links?.[0]?.url || '', date: it.source_date, anchor: `wn-${it.id}`,
        })
      }
    } else {
      const w = body as WeeklyData
      for (const i of w.items) {
        docs.push({
          ...base, id: `${r.id}:${i.id}`, kind: 'weekly_item', title: i.headline, body: i.summary,
          extra: [
            { label: 'Near-term impact & strategic implications', text: i.impact },
            { label: 'Regulatory / policy changes', text: i.regulatory },
          ].filter((e) => e.text),
          companies: i.entities, group: weeklySectionWorkspace(i.section), source: i.source, url: i.source_url, date: r.edition_date, anchor: `wi-${i.id}`,
        })
      }
      w.watchlist.forEach((t, k) => docs.push({ ...base, id: `${r.id}:watch${k}`, kind: 'weekly_watch', title: 'Watchlist', body: t, extra: [], companies: detectCompanies(tax, t), group: 'shared', source: 'Weekly Brief watchlist', url: '', date: r.edition_date, anchor: `watch-${k}` }))
      w.pulse.forEach((p, k) => docs.push({ ...base, id: `${r.id}:pulse${k}`, kind: 'weekly_pulse', title: `Macro Pulse — ${p.indicator}`, body: `${p.weekly} (previous ${p.previous}; ${p.direction}). ${p.implication || ''}`, extra: [], companies: detectCompanies(tax, p.implication || ''), group: 'shared', source: 'Weekly Brief Macro Pulse', url: '', date: r.edition_date, anchor: `pulse-${k}` }))
    }
  }
  return docs
}

export interface AskFilters {
  report_type?: ReportType | ''
  company?: string
  group?: string
  from?: string
  to?: string
}

// Topic vocabulary recognised in questions (also the only terms the
// search-topic word cloud may count). Anything else is never stored.
export const TOPICS: { term: string; re: RegExp }[] = [
  ['Freight & Shipping', /\b(freight|shipping|container|transhipment|carrier|vessel)s?\b/i],
  ['Interest Rates & OPR', /\b(opr|interest rate|policy rate|rate hike|yield)s?\b/i],
  ['Fuel & Energy Prices', /\b(brent|crude|oil price|diesel|fuel|ron95|lng|natural gas)\b/i],
  ['Ringgit / FX', /\b(ringgit|usd\/myr|myr|currency|exchange rate)\b/i],
  ['Regulation & Policy', /\b(regulat\w*|policy|policies|tariff|budget|subsid\w*|government|ministry)\b/i],
  ['Data Centres', /\bdata[- ]?cent(re|er)s?\b/i],
  ['Palm Oil', /\b(palm oil|cpo|plantation)s?\b/i],
  ['Labour & Costs', /\b(wage|labou?r|cost)s?\b/i],
  ['ESG & Sustainability', /\b(esg|sustainab\w*|carbon|emission|renewable|solar)s?\b/i],
  ['Penang Ferry', /\bferr(y|ies)\b/i],
  ['Aviation & Air Cargo', /\b(aviation|airport|air cargo|airline|jet fuel)s?\b/i],
].map(([term, re]) => ({ term: term as string, re: re as RegExp }))

export function recognisedTerms(tax: Taxonomy, indicators: Indicator[], q: string): string[] {
  const out = new Set<string>()
  for (const id of detectCompanies(tax, q)) out.add(tax.byId[id].name)
  for (const t of TOPICS) if (t.re.test(q)) out.add(t.term)
  for (const ind of indicators) if (new RegExp(`\\b${ind.label.replace(/[^A-Za-z0-9 ]/g, '.').split(' ')[0]}\\b`, 'i').test(q)) out.add(ind.label)
  for (const sec of tax.sectors) if (q.toLowerCase().includes(sec.name.toLowerCase().split(' ')[0].toLowerCase()) && sec.name.length > 6) out.add(sec.name)
  return [...out].slice(0, 6)
}

function scoreDoc(d: Doc, qtok: string[], qCompanies: Set<string>, topicRes: RegExp[]): number {
  const title = d.title.toLowerCase()
  const hay = (d.title + ' ' + d.body + ' ' + d.extra.map((e) => e.text).join(' ')).toLowerCase()
  let s = 0
  for (const t of qtok) {
    if (title.includes(t)) s += 5
    else if (hay.includes(t)) s += 2
  }
  if (qCompanies.size) {
    if (d.companies.some((c) => qCompanies.has(c))) s += 12
    else s -= 6 // asked about a company this record is not tagged with
  }
  for (const re of topicRes) if (re.test(hay)) s += 4
  if (d.kind === 'daily_highlight' || d.kind === 'weekly_item') s += 2
  return s
}

export interface AskResult {
  status: 'answered' | 'insufficient'
  question: string
  interpretation: string[]
  answer_lines: string[]
  evidence: (Doc & { score: number })[]
  timeline: { company: string; company_name: string; points: { edition_id: string; edition_date: string; report_type: string; title: string }[] }[]
  editions: string[]
  terms: string[]
}

const MIN_SCORE = 9

export function ask(tax: Taxonomy, docs: Doc[], indicators: Indicator[], question: string, f: AskFilters): AskResult {
  const q = (question || '').slice(0, 400)
  const interpretation: string[] = []
  const qCompanyIds = detectCompanies(tax, q)
  const qCompanies = new Set<string>()
  for (const id of qCompanyIds) for (const x of expandCompany(tax, id)) qCompanies.add(x)
  if (f.company) for (const x of expandCompany(tax, f.company)) qCompanies.add(x)
  if (qCompanyIds.length) interpretation.push(`Company: ${qCompanyIds.map((i) => tax.byId[i].name).join(', ')}`)
  const topics = TOPICS.filter((t) => t.re.test(q))
  if (topics.length) interpretation.push(`Topic: ${topics.map((t) => t.term).join(', ')}`)

  let pool = docs
  if (f.report_type) pool = pool.filter((d) => d.report_type === f.report_type)
  if (f.group) pool = pool.filter((d) => d.group === f.group || d.group === 'shared')
  if (f.from) pool = pool.filter((d) => d.edition_date >= f.from!)
  if (f.to) pool = pool.filter((d) => d.edition_date <= f.to!)

  // Time phrases narrow the window relative to the latest edition in scope.
  const latest = pool.reduce((m, d) => (d.edition_date > m ? d.edition_date : m), '')
  const shift = (days: number) => new Date(Date.parse(latest + 'T00:00:00Z') - days * 864e5).toISOString().slice(0, 10)
  if (latest && /\b(this week|past week|last week|latest)\b/i.test(q)) { pool = pool.filter((d) => d.edition_date >= shift(7)); interpretation.push('Period: latest 7 days in the archive') }
  else if (latest && /\b(past|last) month\b/i.test(q)) { pool = pool.filter((d) => d.edition_date >= shift(31)); interpretation.push('Period: latest month in the archive') }
  else if (latest && /\btoday\b/i.test(q)) { pool = pool.filter((d) => d.edition_date === latest); interpretation.push(`Period: ${latest}`) }
  if (/\bregulat|policy|policies\b/i.test(q)) interpretation.push('Includes regulatory/policy fields')

  const qtok = tokens(q).filter((t) => !qCompanyIds.some((id) => tokens(tax.byId[id].name + ' ' + tax.byId[id].aliases.join(' ')).includes(t)))
  const scored = pool
    .map((d) => ({ ...d, score: scoreDoc(d, qtok, qCompanies, topics.map((t) => t.re)) + (/\bregulat|policy|policies\b/i.test(q) && d.extra.some((e) => /Regulatory/.test(e.label) && e.text.length > 20) ? 6 : 0) }))
    .filter((d) => d.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score || b.edition_date.localeCompare(a.edition_date))

  // Keep the best evidence but cap each edition so one edition cannot crowd out the rest.
  const perEdition: Record<string, number> = {}
  const evidence = scored.filter((d) => (perEdition[d.edition_id] = (perEdition[d.edition_id] || 0) + 1) <= 5).slice(0, 12)
  const terms = recognisedTerms(tax, indicators, q)

  if (!evidence.length) {
    return {
      status: 'insufficient', question: q, interpretation, evidence: [], timeline: [], editions: [], terms,
      answer_lines: [
        'The published editions available to you do not contain enough information to answer this.',
        qCompanyIds.length ? `No approved report item in scope is tagged with ${qCompanyIds.map((i) => tax.byId[i].name).join(', ')} for this question.` : 'Try naming a company, sector or indicator, or widen the date range or report type.',
      ],
    }
  }

  // Recurring developments: the same company across several editions.
  const timelineMap: Record<string, AskResult['timeline'][number]> = {}
  for (const d of scored) {
    for (const c of d.companies) {
      if (qCompanies.size && !qCompanies.has(c)) continue
      if (!tax.byId[c] || tax.byId[c].group === 'external') continue
      const t = (timelineMap[c] = timelineMap[c] || { company: c, company_name: tax.byId[c].name, points: [] })
      if (!t.points.some((p) => p.edition_id === d.edition_id)) t.points.push({ edition_id: d.edition_id, edition_date: d.edition_date, report_type: d.report_type, title: d.title })
    }
  }
  const timeline = Object.values(timelineMap).filter((t) => t.points.length > 1).map((t) => ({ ...t, points: t.points.sort((a, b) => a.edition_date.localeCompare(b.edition_date)) })).slice(0, 4)
  const editions = [...new Set(evidence.map((e) => e.edition_id))]
  const daily = evidence.filter((e) => e.report_type === 'daily').length
  const weekly = evidence.length - daily
  const answer_lines = [
    `${evidence.length} approved report item${evidence.length > 1 ? 's' : ''} match${evidence.length > 1 ? '' : 'es'} this question across ${editions.length} edition${editions.length > 1 ? 's' : ''}${daily && weekly ? ` (${daily} from Daily, ${weekly} from Weekly)` : ''}. Items are listed by relevance; each shows its edition date and source.`,
  ]
  if (evidence.some((e) => e.is_demo)) answer_lines.push('Some matched items come from demonstration editions and are not actual MMC-approved content.')
  if (evidence.length < 3) answer_lines.push('Coverage on this question is limited in the editions available to you.')
  return { status: 'answered', question: q, interpretation, answer_lines, evidence, timeline, editions, terms }
}

export function searchArchive(docs: Doc[], q: string, f: AskFilters, tax: Taxonomy) {
  const qtok = tokens(q, true)
  let pool = docs
  if (f.report_type) pool = pool.filter((d) => d.report_type === f.report_type)
  if (f.group) pool = pool.filter((d) => d.group === f.group || d.group === 'shared')
  if (f.company) { const set = expandCompany(tax, f.company); pool = pool.filter((d) => d.companies.some((c) => set.has(c))) }
  if (f.from) pool = pool.filter((d) => d.edition_date >= f.from!)
  if (f.to) pool = pool.filter((d) => d.edition_date <= f.to!)
  if (!qtok.length) return pool.sort((a, b) => b.edition_date.localeCompare(a.edition_date)).slice(0, 60).map((d) => ({ ...d, score: 0 }))
  return pool
    .map((d) => {
      const hay = (d.title + ' ' + d.body + ' ' + d.extra.map((e) => e.text).join(' ') + ' ' + d.source + ' ' + d.companies.map((c) => tax.byId[c]?.name || '').join(' ')).toLowerCase()
      let s = 0
      for (const t of qtok) if (hay.includes(t)) s += d.title.toLowerCase().includes(t) ? 3 : 1
      return { ...d, score: qtok.every((t) => hay.includes(t)) ? s + 5 : s }
    })
    .filter((d) => d.score >= Math.max(1, qtok.length))
    .sort((a, b) => b.score - a.score || b.edition_date.localeCompare(a.edition_date))
    .slice(0, 60)
}
