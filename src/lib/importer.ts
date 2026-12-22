// GSC daily report import: parses the email body (pasted text, .txt/.eml/.html,
// or text extracted from a PDF of the email) into the Daily Brief structure.
//
// Principles (SOW §4.1):
// - The GSC report is the source of truth: original headline wording, ordering,
//   languages and dates are preserved; article date is kept separate from the
//   edition date.
// - Nothing is silently dropped or reassigned: lines that cannot be parsed are
//   returned for review, unmapped company labels are kept as-is and flagged.
// - Missing/broken links are flagged; a publisher homepage is never accepted
//   as an article link.
// - The result is a preview. Saving is a separate, explicit, idempotent step.

import type { DailyData, DailyHighlight, FrontPageRow, HighlightGroup, MediaRow } from './types'
import type { Taxonomy } from './editions'
import { clusterRows, detectCompanies, resolveHighlightGroup } from './editions'
import { jaccard, parseDate, tokens } from './util'

export interface ImportFlag {
  level: 'error' | 'warning' | 'info'
  where: string
  message: string
}

export interface ImportResult {
  edition_date: string | null
  edition_date_source: string
  data: DailyData
  flags: ImportFlag[]
  unparsed: string[]
  stats: { highlights: number; front_page: number; mmc_table: number; others_table: number; links: number; missing_links: number }
}

type Section = 'none' | 'hl_mmc' | 'hl_drb' | 'hl_tw' | 'hl_other' | 'takeaways' | 'front' | 'mmc_table' | 'others_table'

const URL_RE = /https?:\/\/[^\s<>"')]+/i

function htmlToText(s: string): string {
  if (!/<(table|tr|td|p|div|br)\b/i.test(s)) return s
  return s
    .replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gis, '$2 $1')
    .replace(/<\/(td|th)>/gi, '\t')
    .replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&rsquo;/g, '’').replace(/&quot;/g, '"')
}

function stripEmailHeaders(s: string): string {
  // Drop RFC822 headers (From/To/Cc/distribution lists) — never stored or published.
  const lines = s.split(/\r?\n/)
  if (/^(from|to|cc|bcc|subject|date|sent|received|message-id|mime-version|content-type):/i.test(lines[0] || '')) {
    const blank = lines.findIndex((l) => !l.trim())
    if (blank > 0) {
      const subject = lines.slice(0, blank).find((l) => /^subject:/i.test(l)) || ''
      const date = lines.slice(0, blank).find((l) => /^(date|sent):/i.test(l)) || ''
      return [subject.replace(/^subject:/i, 'Subject:'), date.replace(/^(date|sent):/i, 'Email date:'), ...lines.slice(blank + 1)].join('\n')
    }
  }
  return lines.filter((l) => !/^(to|cc|bcc):/i.test(l)).join('\n')
}

function sectionOf(line: string): Section | null {
  const l = line.trim().replace(/\*\*/g, '').replace(/[*_#:]+$/g, '').replace(/^[*_#\s]+/, '').trim()
  if (l.length > 90) return null
  const kh = /^([a-c][.)]\s*)?(key highlights?( for)?\s*)?/i
  const rest = l.replace(kh, '').trim()
  const hasKh = /key highlights?/i.test(l) || /^[a-c][.)]\s/i.test(l)
  if (hasKh && /^mmc( group)?$/i.test(rest)) return 'hl_mmc'
  if (hasKh && /^drb[-\s]?hicom( group)?$/i.test(rest)) return 'hl_drb'
  if (hasKh && /^tradewinds( group)?$/i.test(rest)) return 'hl_tw'
  if (/^(today'?s\s+)?key highlights?$/i.test(l)) return 'hl_other'
  if (/^(overall\s+)?key takeaways?$/i.test(l)) return 'takeaways'
  if (/front[-\s]?page/i.test(l)) return 'front'
  if (/^(media coverage[:\s-]*)?mmc group of compan/i.test(l)) return 'mmc_table'
  if (/^others?\b.*albukhary/i.test(l) || /^albukhary group$/i.test(l) || /^others?\s*[-–—:]/i.test(l)) return 'others_table'
  return null
}

// Publisher and article date are taken from the link only where the link states them.
export const HOSTS: Record<string, string> = {
  'thestar.com.my': 'The Star', 'thesun.my': 'The Sun', 'nst.com.my': 'New Straits Times', 'theedgemalaysia.com': 'The Edge Malaysia',
  'bernama.com': 'Bernama', 'malaymail.com': 'Malay Mail', 'freemalaysiatoday.com': 'Free Malaysia Today', 'bharian.com.my': 'Berita Harian',
  'hmetro.com.my': 'Harian Metro', 'utusan.com.my': 'Utusan Malaysia', 'sinarharian.com.my': 'Sinar Harian', 'themalaysianreserve.com': 'The Malaysian Reserve',
  'msn.com': 'MSN', 'astroawani.com': 'Astro Awani', 'kosmo.com.my': 'Kosmo!', 'mediaselangor.com': 'Media Selangor', 'malaysiagazette.com': 'Malaysia Gazette',
  'buletintv3.my': 'Buletin TV3', 'klse.i3investor.com': 'i3investor', 'bernamabiz.com': 'BernamaBiz', 'newswav.com': 'Newswav', 'sinardaily.my': 'Sinar Daily',
  'penangtoday.my': 'Penang Today', 'berita.rtm.gov.my': 'Berita RTM', 'dagangnews.com': 'Dagang News', 'agendadaily.my': 'Agenda Daily', 'klsescreener.com': 'KLSE Screener',
  'theledger.asia': 'The Ledger', 'malaysiakini.com': 'Malaysiakini', 'thecekodok.com': 'The Cekodok',
  'travelweekly-asia.com': 'TravelWeekly Asia', 'hospitalitynet.org': 'Hospitality Net', 'paultan.org': 'Paul Tan’s Automotive News', 'edgeprop.my': 'EdgeProp',
}
export function isLicensedLink(u: string) {
  return /(^|\.)isentia\.(asia|com)\b/i.test(hostOf(u))
}
function hostOf(u: string) {
  try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' }
}
export function publisherFromUrl(u: string): string {
  const h = hostOf(u)
  if (!h) return ''
  if (isLicensedLink(u)) return ''
  return HOSTS[h] || h
}
export function dateFromUrl(u: string): string {
  const m = u.match(/\/(20\d{2})[/-](\d{2})[/-](\d{2})\//)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : ''
}

const HL_GROUP: Record<string, HighlightGroup> = { hl_mmc: 'mmc', hl_drb: 'drb_hicom', hl_tw: 'tradewinds', hl_other: 'other' }

function splitCells(line: string): string[] {
  if (line.includes('\t')) return line.split('\t').map((c) => c.trim())
  if (line.includes(' | ')) return line.split('|').map((c) => c.trim()).filter((c, i, a) => c || (i > 0 && i < a.length - 1))
  return line.split(/\s{2,}/).map((c) => c.trim())
}

function isHeaderRow(cells: string[]) {
  const j = cells.join(' ').toLowerCase()
  return /\bdate\b/.test(j) && /headline|tajuk|title/.test(j)
}

export function langOf(s: string): string {
  if (/[\u4e00-\u9fff]/.test(s)) return 'zh'
  if (/[\u0B80-\u0BFF]/.test(s)) return 'ta'
  const t = tokens(s, true)
  const bm = t.filter((w) => /^(dan|untuk|yang|dengan|kepada|dalam|akan|bagi|ini|itu|tidak|lebih|baru|syarikat|kerajaan|pelabuhan|harga|bekalan|perkhidmatan|jualan)$/.test(w)).length
  return bm >= 2 || (t.length && bm / t.length > 0.2) ? 'ms' : 'en'
}

function cleanUrl(u: string): string {
  return u.replace(/[.,;)\]]+$/, '')
}

export function isHomepage(u: string): boolean {
  try {
    const x = new URL(u)
    return (x.pathname === '/' || x.pathname === '' || /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(x.pathname)) && !x.search
  } catch {
    return false
  }
}

// Some reports paste each table cell on its own line (DATE / HEADLINE / COMPANY / MEDIA
// TITLE, then one line per cell). Fold those back into one tab-separated row per record:
// a row starts at a line that is a whole date.
const WHOLE_DATE = /^(\d{1,2}(st|nd|rd|th)?[\s-]+[A-Za-z]{3,9}\.?[\s-,]+\d{4}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}|\d{4}-\d{2}-\d{2})$/
const VHEAD = /^(date|tarikh|headline|tajuk|title|company|syarikat|entity|media( title)?|publication|newspaper|akhbar|source)$/i
function foldVerticalTables(lines: string[]): string[] {
  const out: string[] = []
  let inTable = false, hdr: string[] | null = null, hdrOut = false, row: string[] | null = null
  const flush = () => { if (row) { out.push(row.join('\t')); row = null } }
  for (const line of lines) {
    const t = line.trim()
    const sec = sectionOf(t)
    if (sec) { flush(); hdr = null; hdrOut = false; inTable = sec === 'front' || sec === 'mmc_table' || sec === 'others_table'; out.push(line); continue }
    if (!inTable || !t) { flush(); out.push(line); continue }
    if (!row && VHEAD.test(t) && (hdr || /^(date|tarikh)$/i.test(t))) { (hdr = hdr || []).push(t); continue }
    if (hdr && hdr.length >= 3) {
      if (!hdrOut) { out.push(hdr.join('\t')); hdrOut = true }
      if (WHOLE_DATE.test(t)) { flush(); row = [t]; continue }
      if (row && row.length < hdr.length) { row.push(t); continue }
    }
    flush(); out.push(line)
  }
  flush()
  return out
}
const MD_LINK = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g
// Lines that close the report or point readers to the tables; never part of a highlight.
const BOILERPLATE = /^(for other related news|please refer to the table|thank you( and)?|terima kasih|best regards|regards,?$|mmc group strategic communications$|[\w.+-]+@[\w-]+\.[\w.]+$)/i

// A saved email (.eml) is usually MIME: pick the HTML (else plain-text) part and undo its
// transfer encoding, so pasted text, .eml, .html and .txt all reach the parser as plain lines.
export function decodeMime(raw: string): string {
  const head = raw.slice(0, 4000)
  // A raw email has MIME headers; a printed one (PDF) only shows From:/To: lines, so it is left as it is.
  if (!/^(mime-version|content-type):/im.test(raw.slice(0, 80000)) || !/^(from|received|return-path|delivered-to|subject|date|mime-version):/im.test(head)) return raw
  const decode = (body: string, cte: string, charset: string) => {
    let bytes: Uint8Array
    if (/base64/i.test(cte)) { try { const b = atob(body.replace(/\s+/g, '')); bytes = Uint8Array.from(b, (ch) => ch.charCodeAt(0)) } catch { return body } }
    else if (/quoted-printable/i.test(cte)) {
      const t = body.replace(/=\r?\n/g, '')
      const out: number[] = []
      for (let i = 0; i < t.length; i++) {
        if (t[i] === '=' && /^[0-9A-F]{2}$/i.test(t.slice(i + 1, i + 3))) { out.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2 }
        else { const enc = new TextEncoder().encode(t[i]); out.push(...enc) }
      }
      bytes = Uint8Array.from(out)
    } else return body
    // Use the part's own character set (e.g. gb2312 for Chinese headlines); UTF-8 if it is unknown.
    const cs = (charset || '').trim().toLowerCase()
    for (const enc of [/^(us-ascii|iso-8859-1|latin1)$/.test(cs) || /1252/.test(cs) ? 'windows-1252' : cs === 'gb2312' ? 'gbk' : cs, 'utf-8']) {
      if (!enc) continue
      try { return new TextDecoder(enc).decode(bytes) } catch { /* unsupported label: try the next */ }
    }
    return new TextDecoder().decode(bytes)
  }
  const parts: { type: string; body: string }[] = []
  const walk = (chunk: string) => {
    const sep = chunk.search(/\r?\n\r?\n/)
    if (sep < 0) return
    const hdr = chunk.slice(0, sep).replace(/\r?\n[ \t]+/g, ' ')
    const body = chunk.slice(sep).replace(/^\r?\n\r?\n/, '')
    const ct = (hdr.match(/^content-type:\s*([^;\r\n]+)/im)?.[1] || 'text/plain').toLowerCase()
    const boundary = hdr.match(/boundary="?([^";\r\n]+)"?/i)?.[1]
    if (ct.startsWith('multipart/') && boundary) {
      for (const p of body.split('--' + boundary).slice(1)) { if (p.startsWith('--')) break; walk(p.replace(/^\r?\n/, '')) }
      return
    }
    if (!ct.startsWith('text/')) return
    if (/^content-disposition:\s*attachment/im.test(hdr)) return
    parts.push({ type: ct, body: decode(body, hdr.match(/^content-transfer-encoding:\s*(\S+)/im)?.[1] || '', hdr.match(/charset="?([^";\s]+)/i)?.[1] || 'utf-8') })
  }
  walk(raw)
  const pick = parts.find((p) => p.type === 'text/html') || parts.find((p) => p.type === 'text/plain')
  if (!pick) return raw
  // Keep Subject/Date (the parser may read the date); distribution lists are dropped later.
  const keep = raw.slice(0, raw.search(/\r?\n\r?\n/)).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).filter((l) => /^(subject|date):/i.test(l))
  return [...keep, '', pick.body].join('\n')
}

// Pasted text, an email (.eml), HTML or text file -> plain lines for the parsers.
export function toPlainText(raw: string): string {
  return stripEmailHeaders(htmlToText(decodeMime((raw || '').replace(/^\uFEFF/, '')))).replace(/\r/g, '')
}

export function parseGscReport(raw: string, tax: Taxonomy, opts: { editionDate?: string } = {}): ImportResult {
  const flags: ImportFlag[] = []
  const unparsed: string[] = []
  const text = toPlainText(raw)
  const lines = foldVerticalTables(text.split('\n'))

  // ---- edition date: explicit override > "Date:" line > first date in the first 15 lines > email date
  let edition_date: string | null = opts.editionDate || null
  let edition_date_source = opts.editionDate ? 'set by editor' : ''
  if (!edition_date) {
    const head = lines.slice(0, 15)
    const dl = head.find((l) => /^\s*(date|tarikh)\s*:/i.test(l) && parseDate(l))
      || head.find((l) => !/^email date:/i.test(l) && parseDate(l) && !URL_RE.test(l))
      || head.find((l) => /^email date:/i.test(l) && parseDate(l))
    const p = dl ? parseDate(dl) : null
    if (p) {
      edition_date = p.iso
      edition_date_source = `read from report line: "${dl!.trim().slice(0, 80)}"`
      if (p.ambiguous) flags.push({ level: 'warning', where: 'Edition date', message: `Date "${dl!.trim()}" read as DD/MM/YYYY — please confirm.` })
    }
  }
  if (!edition_date) flags.push({ level: 'error', where: 'Edition date', message: 'No edition date found in the report. Set it before saving.' })
  const year = edition_date ? +edition_date.slice(0, 4) : undefined

  const data: DailyData = { highlights: [], front_page: [], mmc_table: [], others_table: [] }
  let section: Section = 'none'
  let header: string[] | null = null
  let current: DailyHighlight | null = null
  let field: 'brief' | 'insight' | null = null
  let n = 0
  let attachmentsMentioned = 0
  const multiLabels = new Set<string>()

  const pushHighlight = () => {
    if (current) {
      current.brief = current.brief.replace(/\*\*/g, '').trim()
      current.insight = current.insight.replace(/\*\*/g, '').replace(/\s+\.$/, '.').trim()
      if (current.url && !current.publisher) current.publisher = publisherFromUrl(current.url)
      if (current.url && !current.article_date) current.article_date = dateFromUrl(current.url)
      data.highlights.push(current)
    }
    current = null
    field = null
  }

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]
    const t = line.trim()
    if (!t) { field = field && current ? field : null; continue }
    if (/attach(ed|ment)|lampiran/i.test(t)) attachmentsMentioned++
    if (/^subject:/i.test(t) || /^email date:/i.test(t)) continue
    if (BOILERPLATE.test(t)) { field = null; continue }

    const sec = sectionOf(t)
    if (sec) { pushHighlight(); section = sec; header = null; continue }

    if (section === 'takeaways') {
      const tk = t.replace(/^([*•●▪-]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim()
      if (tk) (data.takeaways = data.takeaways || []).push(tk)
      continue
    }
    if (section === 'hl_mmc' || section === 'hl_drb' || section === 'hl_tw' || section === 'hl_other') {
      const m = t.match(/^(brief|ringkasan)\s*[:：-]\s*(.*)$/i)
      const ins = t.match(/^(insight|analisis|implication)s?\s*[:：-]\s*(.*)$/i)
      const src = t.match(/^(source|link|url|sumber|media|publisher)\s*[:：-]\s*(.*)$/i)
      if (m && current) { field = 'brief'; current.brief += m[2] + ' '; continue }
      if (ins && current) { field = 'insight'; current.insight += ins[2] + ' '; continue }
      const isNewItem = /^(\d+[.)]|[ivxIVX]{1,4}[.)]|[•●▪*-])\s+/.test(t) || /^\[.+\]\(/.test(t)
      if (!isNewItem && (src || URL_RE.test(t)) && current) {
        const u = t.match(URL_RE)
        if (u && !current.url) current.url = cleanUrl(u[0])
        const rest = (src ? src[2] : t).replace(URL_RE, '').replace(/[()]/g, ' ').trim()
        const d = parseDate(rest, year)
        if (d && !current.article_date) current.article_date = d.iso
        const pub = rest.replace(/[,-]?\s*\d{1,2}[\s/.-][A-Za-z0-9]+[\s/.-]\d{2,4}/, '').replace(/^[,\s-]+|[,\s-]+$/g, '')
        if (pub && !current.publisher && pub.length < 60) current.publisher = pub
        field = null
        continue
      }
      if (field && current && !/^(\d+|[ivxIVX]{1,4})[.)]\s/.test(t) && !/^[•●▪-]\s/.test(t)) { current[field] += t + ' '; continue }
      // A new headline (optionally numbered/bulleted, optionally with "(Publisher, date)")
      pushHighlight()
      let headline = t.replace(/^(\d+[.)]|[ivxIVX]{1,4}[.)]|[•●▪*-])\s*/, '').replace(/\*\*/g, '')
      let mdUrl = ''
      const md = headline.match(/^\[(.+)\]\((https?:\/\/[^\s)]+)\)\s*(.*)$/)
      if (md) { headline = (md[1] + ' ' + md[3]).trim(); mdUrl = md[2] }
      let publisher = ''
      let article_date = ''
      const tail = headline.match(/\(([^()]*)\)\s*$/)
      if (tail) {
        const d = parseDate(tail[1], year)
        if (d) { article_date = d.iso; publisher = tail[1].replace(/[,-]?\s*\d{1,2}[\s/.-][A-Za-z0-9]+([\s/.-]\d{2,4})?/, '').replace(/^[,\s-]+|[,\s-]+$/g, '').trim(); headline = headline.slice(0, tail.index).trim() }
      }
      const urlInHeadline = headline.match(URL_RE)
      if (urlInHeadline) headline = headline.replace(URL_RE, '').trim()
      const companies = detectCompanies(tax, headline)
      current = {
        id: `h${++n}`, group: HL_GROUP[section], headline, lang: langOf(headline), brief: '', insight: '', publisher, article_date,
        url: mdUrl || (urlInHeadline ? cleanUrl(urlInHeadline[0]) : ''), company_ids: companies.filter((c) => tax.byId[c]?.group !== 'external').slice(0, 3),
        source_company_label: '',
      }
      continue
    }

    if (section === 'front' || section === 'mmc_table' || section === 'others_table') {
      const tl = t.replace(MD_LINK, (_m, txt, url) => (/^(www\.)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(txt) ? url : `${txt} ${url}`))
      const cells = splitCells(tl)
      if (isHeaderRow(cells)) { header = cells.map((c) => c.toLowerCase()); continue }
      const col = (names: RegExp, fallback: number) => {
        const i = header ? header.findIndex((h) => names.test(h)) : -1
        return i >= 0 ? i : fallback
      }
      const iDate = col(/date|tarikh/, 0)
      const iHead = col(/headline|tajuk|title(?!.*media)/, 1)
      const iComp = section === 'front' ? -1 : col(/company|syarikat|entity/, 2)
      const iMedia = col(/media|publication|newspaper|akhbar|source/, section === 'front' ? 2 : 3)
      const u = tl.match(URL_RE)
      const cellsNoUrl = cells.map((c) => c.replace(URL_RE, '').trim())
      const d = parseDate(cellsNoUrl[iDate] || '', year)
      const headline = (cellsNoUrl[iHead] || '').trim()
      if (!d || !headline || cells.length < (section === 'front' ? 2 : 3)) {
        // Continuation of a wrapped headline cell, or an unparseable line.
        const target = section === 'front' ? data.front_page : data[section]
        const last = target[target.length - 1] as any
        if (last && cells.length === 1 && !d && t.length < 160 && !URL_RE.test(t)) { last.headline += ' ' + t; continue }
        if (last && u && !last.url && cells.length === 1) { last.url = cleanUrl(u[0]); continue }
        unparsed.push(`[${section}] ${t}`)
        continue
      }
      if (d.ambiguous) flags.push({ level: 'warning', where: headline.slice(0, 50), message: `Date "${cellsNoUrl[iDate]}" read as DD/MM.` })
      const mediaRaw = (cellsNoUrl[iMedia] || '').trim() || (cells[iMedia] && URL_RE.test(cells[iMedia]) ? publisherFromUrl(cells[iMedia].match(URL_RE)![0]) : '')
      // A bare web address as the media title ("www.thestar.com.my") reads as the publisher's name.
      const media = /^(www\.)?[\w-]+(\.[\w-]+)+\/?$/i.test(mediaRaw) ? publisherFromUrl('https://' + mediaRaw.replace(/\/$/, '')) || mediaRaw : mediaRaw
      if (section === 'front') {
        const fr: FrontPageRow = { id: `f${++n}`, date: d.iso, headline, lang: langOf(headline), media, attachment: null }
        data.front_page.push(fr)
      } else {
        const label = (cellsNoUrl[iComp] || '').trim()
        const ids = detectCompanies(tax, label).filter((c) => tax.byId[c]?.group !== 'external')
        // A label that lists several companies ("A, B") is kept as listed: every named company is tagged.
        const listed = label.split(/\s*(?:,|;|\/|&|\band\b)\s*/i).filter(Boolean)
        const each = listed.map((part) => detectCompanies(tax, part).filter((c) => tax.byId[c]?.group !== 'external'))
        const multi = listed.length > 1 && each.every((x) => x.length === 1) ? [...new Set(each.map((x) => x[0]))] : null
        const row: MediaRow = { id: `r${++n}`, date: d.iso, headline, lang: langOf(headline), company_id: multi ? multi[0] : ids.length === 1 ? ids[0] : '', company_label: label, media, url: u ? cleanUrl(u[0]) : '' }
        if (multi && multi.length > 1) { row.company_ids = multi; multiLabels.add(label) }
        else if (ids.length > 1 && !multi) flags.push({ level: 'warning', where: headline.slice(0, 50), message: `Company "${label}" matches several companies (${ids.map((i) => tax.byId[i].name).join(', ')}); not assigned — choose one.` })
        data[section].push(row)
      }
      continue
    }
    if (t.length > 3) unparsed.push(t)
  }
  pushHighlight()

  // ---- company tags: headline first; otherwise suggest from Brief/Insight, limited to
  // companies that sit under the block's group heading (flagged for confirmation).
  const under = (root: string) => {
    const set = new Set([root])
    for (let grew = true; grew;) { grew = false; for (const c of tax.companies) if (c.parent && set.has(c.parent) && !set.has(c.id)) { set.add(c.id); grew = true } }
    return set
  }
  const allowed: Record<string, (id: string) => boolean> = {
    mmc: (id) => tax.byId[id]?.group_id === 'mmc',
    drb_hicom: (id) => under('drb_hicom').has(id),
    tradewinds: (id) => under('tradewinds').has(id),
    other: (id) => tax.byId[id]?.group_id !== 'external',
  }
  for (const h of data.highlights) {
    h.company_ids = h.company_ids.filter(allowed[h.group])
    if (h.company_ids.length) continue
    const suggested = detectCompanies(tax, `${h.brief} ${h.insight}`).filter(allowed[h.group]).slice(0, 3)
    if (suggested.length) {
      h.company_ids = suggested
      flags.push({ level: 'info', where: `Highlight: ${h.headline.slice(0, 60)}`, message: `Company tag suggested from the Brief/Insight text: ${suggested.map((id) => tax.byId[id].name).join(', ')}. Confirm before publishing.` })
    }
  }

  // ---- link highlights to their table records and inherit missing fields
  for (const h of data.highlights) {
    const rows = [...data.mmc_table, ...data.others_table]
    const match = rows.find((r) => jaccard(tokens(r.headline), tokens(h.headline)) >= 0.6)
    if (match) {
      if (!h.article_date) h.article_date = match.date
      if (!h.publisher) h.publisher = match.media
      if (!h.url && match.url) h.url = match.url
      if (!h.company_ids.length && match.company_id) h.company_ids = [match.company_id]
      if (!h.source_company_label) h.source_company_label = match.company_label
    }
    if (!h.source_company_label) h.source_company_label = h.company_ids.map((c) => tax.byId[c]?.name).join(', ')
  }

  // ---- validation
  const allRows = [...data.mmc_table, ...data.others_table]
  for (const h of data.highlights) {
    const w = `Highlight: ${h.headline.slice(0, 60)}`
    if (!h.brief) flags.push({ level: 'warning', where: w, message: 'Brief is missing.' })
    if (!h.insight) flags.push({ level: 'warning', where: w, message: 'Insight is missing.' })
    if (!h.article_date) flags.push({ level: 'warning', where: w, message: 'Article date not stated — left blank (not inferred).' })
    if (!h.publisher) flags.push({ level: 'info', where: w, message: 'Publisher not stated in the report.' })
    if (!h.company_ids.length) flags.push({ level: 'warning', where: w, message: 'No company tag could be matched — set it manually.' })
  }
  for (const r of allRows) {
    const w = r.headline.slice(0, 60)
    if (!r.company_id) flags.push({ level: 'warning', where: w, message: `Company label "${r.company_label || '(blank)'}" is not in the taxonomy — kept as supplied, not reassigned.` })
    if (!r.media) flags.push({ level: 'warning', where: w, message: 'Media title missing.' })
    if (edition_date && r.date > edition_date) flags.push({ level: 'warning', where: w, message: `Article date ${r.date} is after the edition date ${edition_date}.` })
  }
  let homepages = 0
  for (const x of [...data.highlights, ...allRows]) {
    const w = x.headline.slice(0, 60)
    if (!x.url) continue
    if (isHomepage(x.url)) { homepages++; x.url = '' }
    else if (!/^https:\/\//i.test(x.url)) flags.push({ level: 'info', where: w, message: 'Link is not HTTPS.' })
    else if (isLicensedLink(x.url)) flags.push({ level: 'info', where: w, message: 'Licensed media link (Isentia): readers may need a subscription and the link may expire. Confirm redistribution is permitted.' })
    else if (/[?&](token|sig|signature|expires|auth|key)=/i.test(x.url)) flags.push({ level: 'warning', where: w, message: 'Link looks signed or time-limited (e.g. a licensed-media URL). Confirm it may be redistributed.' })
  }
  for (const l of multiLabels) flags.push({ level: 'info', where: 'Company tags', message: `"${l}": the report names several companies for these records; each named company is tagged.` })
  if (homepages) flags.push({ level: 'info', where: 'Links', message: `${homepages} link(s) pointed to a publisher's homepage, not the article; they were removed. The media title is kept.` })
  const missing = [...data.highlights, ...allRows].filter((x) => !x.url).length
  if (missing) flags.push({ level: 'info', where: 'Links', message: `${missing} record(s) have no source link. They will show as "link not supplied".` })

  // Duplicate records and potential duplicate stories.
  const seen = new Map<string, MediaRow>()
  for (const r of allRows) {
    const k = `${r.headline.toLowerCase().trim()}|${r.media.toLowerCase().trim()}`
    if (seen.has(k)) flags.push({ level: 'warning', where: r.headline.slice(0, 60), message: 'Duplicate record (same headline and media title) — check before saving.' })
    seen.set(k, r)
  }
  for (const c of [...clusterRows(data.mmc_table), ...clusterRows(data.others_table)]) {
    if (c.records.length > 1) flags.push({ level: 'info', where: c.headline.slice(0, 60), message: `${c.records.length} records look like repeated coverage of one story; grouped as related coverage (records kept).` })
  }
  data.tables_supplied = allRows.length > 0 || data.front_page.length > 0
  if (!data.tables_supplied && data.highlights.length) flags.push({ level: 'info', where: 'Media tables', message: 'No front-page or company media tables were found. Readers will see "not supplied in this report", not zero coverage.' })
  for (const h of data.highlights.filter((x) => x.group === 'other')) {
    const g = resolveHighlightGroup(h, tax)
    if (g !== 'other') { h.group = g; flags.push({ level: 'info', where: `Highlight: ${h.headline.slice(0, 60)}`, message: `Listed under a plain "Key highlights" heading; filed under ${g === 'mmc' ? 'MMC Group' : g === 'drb_hicom' ? 'DRB-HICOM Group' : 'Tradewinds Group'} from its company tags.` }) }
    else flags.push({ level: 'warning', where: `Highlight: ${h.headline.slice(0, 60)}`, message: 'Listed under a plain "Key highlights" heading and its companies do not point to one group. Shown as "Other key highlights"; access follows its company tags.' })
  }
  if (attachmentsMentioned) {
    flags.push({ level: 'info', where: 'Attachments', message: 'The report mentions attachments. Upload permitted attachments separately; none are imported from the text.' })
    data.attachments_expected = attachmentsMentioned
  }
  if (!data.highlights.length && !allRows.length && !data.front_page.length) {
    flags.push({ level: 'error', where: 'Report', message: 'No highlights or media records were recognised. Check the input format; nothing will be saved.' })
  }
  if (unparsed.length) flags.push({ level: 'warning', where: 'Unparsed lines', message: `${unparsed.length} line(s) could not be matched to the report structure — review them below.` })

  return {
    edition_date, edition_date_source, data, flags, unparsed: unparsed.slice(0, 200),
    stats: {
      highlights: data.highlights.length, front_page: data.front_page.length, mmc_table: data.mmc_table.length,
      others_table: data.others_table.length, links: [...data.highlights, ...allRows].filter((x) => x.url).length, missing_links: missing,
    },
  }
}
