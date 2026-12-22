// Isentia daily news alert (the email Isentia Malaysia sends to MMC). It is a raw monitoring
// list: one HTML table per section (Corporate, Subsidiary and Group of Companies, Al Bukhary
// Group, Stakeholders), with Date · Headline · Media Type · Company · Media Title · Section.
// We read the table cells (not the plain-text copy, which breaks headlines across lines),
// remove the Outlook Safe Links wrapper (it carries the recipient's email address) and map
// Isentia's company labels to the taxonomy. Nothing is invented: a label that cannot be
// mapped is kept as supplied and flagged.
import type { MediaRow } from './types'
import type { Taxonomy } from './editions'
import { detectCompanies } from './editions'
import { HOSTS, decodeMime, langOf } from './importer'

export type IsentiaSection = 'corporate' | 'subsidiary' | 'albukhary' | 'stakeholders' | 'other'
export interface IsentiaRecord {
  section: IsentiaSection
  section_label: string
  date: string // article date as Isentia states it (YYYY-MM-DD)
  headline: string
  media: string
  media_type: string
  company_label: string
  company_id: string
  url: string
}
export interface IsentiaParse {
  ok: boolean
  alert_date: string // from the subject / Date header, when stated
  sender: string
  records: IsentiaRecord[]
  sections: Record<string, number>
  unmapped: Record<string, number> // company labels not in the taxonomy
  flags: { level: 'error' | 'warning' | 'info'; where: string; message: string }[]
}

const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }

function sectionOf(label: string): IsentiaSection {
  const l = label.toLowerCase()
  if (/^corporate/.test(l)) return 'corporate'
  if (/subsidiar|group of compan/.test(l)) return 'subsidiary'
  if (/al ?bukhary|albukhari|al ?bukhari/.test(l)) return 'albukhary'
  if (/stakeholder/.test(l)) return 'stakeholders'
  return 'other'
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' }
function unescapeHtml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}
const cellText = (h: string) => unescapeHtml(h.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()

// The article link without the Outlook wrapper, and never with anyone's email address in it.
export function unwrapLink(href: string): string {
  let u = unescapeHtml(href.trim())
  for (let i = 0; i < 3; i++) {
    try {
      const x = new URL(u)
      if (/safelinks\.protection\.outlook\.com$/i.test(x.hostname) && x.searchParams.get('url')) { u = x.searchParams.get('url')!; continue }
      if (/^urldefense\./i.test(x.hostname) && x.searchParams.get('u')) { u = x.searchParams.get('u')!; continue }
    } catch { return '' }
    break
  }
  if (!/^https?:\/\//i.test(u)) return ''
  if (/(%40|@)[\w.-]+\.[a-z]{2,}/i.test(u.replace(/^https?:\/\/[^/]+/, ''))) return '' // a recipient address left in the link
  return u
}

// Isentia's own spellings of our companies ("Bank Mualamat", "Proton Holdings Bhd - MMC Corp").
function cleanLabel(label: string): string[] {
  const base = label.replace(/\bMualamat\b/gi, 'Muamalat').replace(/\s+-\s+MMC Corp\b.*$/i, '').trim()
  const paren = base.match(/\(([^)]+)\)/)?.[1] || ''
  const noParen = base.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\b(Sdn\.?\s*Bhd|Bhd|Berhad)\b\.?/gi, '').replace(/\s+/g, ' ').trim()
  return [base, noParen, paren].filter(Boolean)
}
export function mapCompany(tax: Taxonomy, label: string): string {
  for (const cand of cleanLabel(label)) {
    const ids = [...new Set(detectCompanies(tax, cand).filter((id) => tax.byId[id]?.group_id !== 'external'))]
    if (ids.length === 1) return ids[0]
    // A parent and its own subsidiary both matching: keep the more specific one.
    if (ids.length > 1) {
      const leaf = ids.filter((id) => !ids.some((o) => tax.byId[o]?.parent === id))
      if (leaf.length === 1) return leaf[0]
    }
  }
  return ''
}

export function isIsentiaAlert(raw: string): boolean {
  return /isentia/i.test(raw.slice(0, 20000)) && /(Daily News Alert|monitored materials|news\.elibrary)/i.test(raw)
}

export function parseIsentiaAlert(raw: string, tax: Taxonomy): IsentiaParse {
  const flags: IsentiaParse['flags'] = []
  const head = raw.slice(0, 20000).replace(/\r?\n[ \t]+/g, ' ') // unfold wrapped header lines
  const sender = (head.match(/^From:\s*(.+)$/im)?.[1] || '').trim()
  const subj = (head.match(/^Subject:\s*(.+)$/im)?.[1] || '').trim()
  const sd = subj.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})/i)
  const alert_date = sd ? `${sd[3]}-${MONTHS[sd[1].slice(0, 3).toLowerCase()]}-${sd[2].padStart(2, '0')}` : ''
  const html = decodeMime(raw)
  const records: IsentiaRecord[] = []
  const sections: Record<string, number> = {}
  const unmapped: Record<string, number> = {}
  let section: IsentiaSection = 'other', sectionLabel = ''
  let bad = 0
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const tds = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1])
    if (tds.length === 1) {
      const t = cellText(tds[0])
      if (/\bnews\b/i.test(t) && t.length < 80) { sectionLabel = t; section = sectionOf(t) }
      continue
    }
    if (tds.length !== 6) continue
    const [dateH, headH, typeH, compH, mediaH] = tds
    const dm = cellText(dateH).match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/)
    const headline = cellText(headH)
    if (!dm || !MONTHS[dm[1].toLowerCase()] || !headline) { bad++; continue }
    const href = headH.match(/<a\b[^>]*\bhref="([^"]+)"/i)?.[1] || ''
    const orig = headH.match(/<a\b[^>]*\boriginalsrc="([^"]+)"/i)?.[1] || ''
    const company_label = cellText(compH)
    const company_id = mapCompany(tax, company_label)
    if (!company_id) unmapped[company_label || '(blank)'] = (unmapped[company_label || '(blank)'] || 0) + 1
    records.push({
      section, section_label: sectionLabel,
      date: `${dm[3]}-${MONTHS[dm[1].toLowerCase()]}-${dm[2].padStart(2, '0')}`,
      headline, media: cellText(mediaH), media_type: cellText(typeH), company_label, company_id,
      url: unwrapLink(orig || href),
    })
    sections[sectionLabel || 'Unlabelled'] = (sections[sectionLabel || 'Unlabelled'] || 0) + 1
  }
  if (!records.length) flags.push({ level: 'error', where: 'alert', message: 'No Isentia records were recognised in this email. Nothing will be saved.' })
  if (bad) flags.push({ level: 'warning', where: 'alert', message: `${bad} table row(s) had no readable date or headline and were left out.` })
  if (sender && !/@isentia\.(asia|com)\b/i.test(sender)) flags.push({ level: 'warning', where: 'sender', message: `The email was not sent from an Isentia address (${sender.replace(/<[^>]*>/, '').trim() || 'unknown'}). Check it is a genuine Isentia alert.` })
  for (const [l, n] of Object.entries(unmappedIn(records.filter((r) => r.section !== 'stakeholders')))) flags.push({ level: 'warning', where: l, message: `Company label "${l}" (${n} record(s)) is not in the company list — kept as Isentia wrote it, not reassigned.` })
  if (records.some((r) => /isentia\./i.test(r.url))) flags.push({ level: 'info', where: 'links', message: 'Links open Isentia’s licensed article viewer: readers may need an Isentia login and links may expire. Confirm with Isentia that showing them in the Brief is permitted.' })
  return { ok: !flags.some((f) => f.level === 'error'), alert_date, sender: sender.replace(/<[^>]*>/, '').trim(), records, sections, unmapped, flags }
}

// Into the Brief's tables: our own companies go to the MMC table, Al Bukhary companies to the
// Albukhary table. Stakeholders (TNB, MRT, IWK …) are not Group companies and stay out unless asked.
export function toMediaRows(recs: IsentiaRecord[], tax: Taxonomy, prefix: string): { mmc: MediaRow[]; others: MediaRow[] } {
  const mmc: MediaRow[] = [], others: MediaRow[] = []
  let n = 0
  for (const r of recs) {
    const row: MediaRow = { id: `${prefix}${++n}`, date: r.date, headline: r.headline, lang: langOf(r.headline), company_id: r.company_id, company_label: r.company_label, media: outletName(r.media), url: r.url, src: 'isentia' }
    const grp = r.company_id ? tax.byId[r.company_id]?.group_id : ''
    if (grp === 'albukhary' || (!grp && r.section === 'albukhary')) others.push(row)
    else mmc.push(row)
  }
  return { mmc, others }
}

export function unmappedIn(recs: IsentiaRecord[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of recs) if (!r.company_id) out[r.company_label || '(blank)'] = (out[r.company_label || '(blank)'] || 0) + 1
  return out
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u00c0-\uffff]+/g, ' ').trim()
// The same outlet is spelt differently by GSC ("The Star", "www.thestar.com.my") and Isentia
// ("The Star Malaysia (www.thestar.com.my)"): compare by website where one is known.
const BY_NAME = new Map(Object.entries(HOSTS).map(([h, n]) => [norm(n), h]))
export function outletKey(media: string): string {
  const dom = media.match(/(?:https?:\/\/)?(?:www\d*\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i)
  if (dom && /\.[a-z]{2,}$/i.test(dom[1])) return dom[1].toLowerCase()
  const n = norm(media)
  return BY_NAME.get(n) || BY_NAME.get(n.replace(/\s+malaysia$/, '')) || n
}
// Isentia's "Name (www.site)" shown as the usual publisher name, or the name without the address.
export function outletName(media: string): string {
  const k = outletKey(media)
  return HOSTS[k] || media.replace(/\s*\((?:https?:\/\/)?[^()]*\.[a-z]{2,}[^()]*\)\s*$/i, '').trim() || media
}
export const rowKey = (r: { headline: string; media: string }) => norm(r.headline) + '|' + outletKey(r.media)
