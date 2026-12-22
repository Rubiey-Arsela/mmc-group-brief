// Weekly Brief PDF intake for the MMC template.
//
// 1. unpdf extracts the raw text (Workers-compatible).
// 2. The reporting date and period are read from the PDF's own text — never
//    from the upload time.
// 3. With an OpenAI-compatible key configured, the body is split into bounded
//    chunks and each is extracted to JSON with a strict schema (same approach
//    as the Maida Vale extractor, which found small chunks avoid mis-numbering).
// 4. The result is a DRAFT for editorial review. An empty or partial
//    extraction is rejected with a specific error; nothing is saved silently.

import type { Bindings, WeeklyData, WeeklyItem } from './types'
import { parseDate } from './util'

export interface PdfText { text: string; pages: number }

export async function pdfToText(buf: ArrayBuffer): Promise<PdfText> {
  const { extractText, getDocumentProxy } = await import('unpdf')
  const pdf = await getDocumentProxy(new Uint8Array(buf))
  const { text, totalPages } = await extractText(pdf, { mergePages: true })
  return { text: Array.isArray(text) ? text.join('\n') : text, pages: totalPages }
}

export function detectWeeklyDates(text: string): { date: string | null; period_start: string; period_end: string; evidence: string } {
  const head = text.slice(0, 4000)
  const range = head.match(/(Week(?:ly)?\s+Update|Coverage|Period|Week)[^\n]{0,20}?[:\s]+(\d{1,2}\s+[A-Za-z]{3,9}\.?(?:\s+\d{4})?)\s*(?:–|-|to)\s*(\d{1,2}\s+[A-Za-z]{3,9}\.?\s+\d{4})/i)
  if (range) {
    const end = parseDate(range[3])
    const start = parseDate(/\d{4}/.test(range[2]) ? range[2] : `${range[2]} ${end ? end.iso.slice(0, 4) : ''}`)
    if (end) return { date: end.iso, period_start: start?.iso || '', period_end: end.iso, evidence: range[0].trim() }
  }
  const dl = head.match(/\bDate\s*[:：]\s*([^\n]{6,40})/i)
  const d = dl ? parseDate(dl[1]) : null
  if (d) return { date: d.iso, period_start: '', period_end: d.iso, evidence: dl![0].trim() }
  return { date: null, period_start: '', period_end: '', evidence: '' }
}

const SECTION_LIST = [
  'MMC Group — Ports & Logistics', 'MMC Group — Energy & Utilities', 'MMC Group — Engineering & Infrastructure',
  'MMC Group — Airports & Aviation', 'MMC Group — Industrial & Property Development', 'Albukhary Group — Automotive & Services',
  'Albukhary Group — Agribusiness & Food Security', 'Albukhary Group — Financial Services', 'Albukhary Group — Property',
  'Malaysia — Macroeconomy & Policy', 'Asia Pacific', 'Global',
]

async function llmJson(env: Bindings, system: string, user: string): Promise<any> {
  const base = (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '')
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: env.OPENAI_MODEL || 'gpt-4o-mini',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  })
  if (!res.ok) throw new Error(`extraction service returned ${res.status}`)
  const j: any = await res.json()
  return JSON.parse(j.choices?.[0]?.message?.content || '{}')
}

const EXTRACT_RULES =
  'You transcribe a corporate weekly brief into JSON. Copy wording verbatim from the text. Never add facts, figures, sources or URLs that are not in the text. If a field is absent, use an empty string or empty array.'

export async function extractWeekly(env: Bindings, text: string): Promise<{ data: WeeklyData; warnings: string[] }> {
  if (!env.OPENAI_API_KEY) throw new Error('Structured extraction is not configured (OPENAI_API_KEY secret missing). No draft was created; use Admin → Edit (JSON) to enter the edition manually.')
  const warnings: string[] = []
  // Bounded chunks of ~9k characters on paragraph boundaries.
  const chunks: string[] = []
  let buf = ''
  for (const para of text.split(/\n{2,}/)) {
    if ((buf + para).length > 9000 && buf) { chunks.push(buf); buf = '' }
    buf += para + '\n\n'
  }
  if (buf.trim()) chunks.push(buf)

  const front = await llmJson(env, EXTRACT_RULES,
    `From this weekly brief text, return {"exec_summary": string, "speed_read": string[], "structural": string, "pulse": [{"indicator","weekly","previous","direction","implication"}], "watchlist": string[]}.\n\n${text.slice(0, 14000)}`)
  const items: WeeklyItem[] = []
  const results = await Promise.all(chunks.map((c) => llmJson(env, EXTRACT_RULES,
    `Return {"items":[{"section": one of ${JSON.stringify(SECTION_LIST)}, "headline","summary","impact","regulatory","grade" (Positive|Negative|Mixed|Neutral|Critical),"source","source_url"}]} for every graded news item in this text. "impact" is the Near-term Impact & Strategic Implications text; "regulatory" is the Regulatory/Policy Changes text.\n\n${c}`).catch((e) => { warnings.push(`A chunk failed to extract: ${(e as Error).message}`); return { items: [] } })))
  let k = 0
  for (const r of results) for (const it of r.items || []) {
    if (!it.headline) continue
    if (it.source_url && !text.includes(it.source_url)) { warnings.push(`Dropped a source URL not present in the PDF text for "${it.headline}".`); it.source_url = '' }
    items.push({ id: `x${++k}`, section: SECTION_LIST.includes(it.section) ? it.section : 'Malaysia — Macroeconomy & Policy', headline: it.headline, summary: it.summary || '', impact: it.impact || '', regulatory: it.regulatory || '', grade: it.grade || '', source: it.source || '', source_url: it.source_url || '', entities: [], ai_draft: false })
  }
  const data: WeeklyData = {
    exec_summary: front.exec_summary || '', speed_read: front.speed_read || [], structural: front.structural || '',
    pulse: front.pulse || [], items, watchlist: front.watchlist || [],
  }
  const missing: string[] = []
  if (!data.exec_summary) missing.push('Executive Summary')
  if (!data.items.length) missing.push('news items')
  if (missing.length) throw new Error(`The PDF did not match the MMC weekly template: ${missing.join(' and ')} not found. No draft was created.`)
  if (!data.pulse.length) warnings.push('No Macro Pulse table found.')
  if (!data.watchlist.length) warnings.push('No watchlist found.')
  return { data, warnings }
}

// Optional AI drafting of a daily highlight's Brief/Insight from text the
// editor supplies (e.g. the article text they are licensed to use). Marked as
// an AI draft; publication is blocked until an editor marks it reviewed.
export async function draftBriefInsight(env: Bindings, headline: string, sourceText: string): Promise<{ brief: string; insight: string }> {
  if (!env.OPENAI_API_KEY) throw new Error('AI drafting is not configured (OPENAI_API_KEY secret missing).')
  const r = await llmJson(env,
    'You draft a corporate media-monitoring entry for MMC Group senior management. Use only the supplied text. Brief = 1-2 factual sentences. Insight = 1-2 sentences on business relevance to MMC Group / Albukhary Group, phrased as relevance, not as verified fact. If the text is insufficient, return empty strings.',
    `Headline: ${headline}\n\nSupplied text:\n${sourceText.slice(0, 6000)}\n\nReturn {"brief": string, "insight": string}.`)
  return { brief: r.brief || '', insight: r.insight || '' }
}

// Text in visual reading order: rebuilds lines from item positions (top to
// bottom, left to right). Plain extraction can emit a page's headings after its
// body text, which breaks parsers that rely on line order.
// Tables in a printed email (Outlook "Print to PDF"): each record is a few text rows set close
// together, its cells wrapped and vertically centred. Under a DATE · HEADLINE · … header row,
// rows within 8pt form one record; text is put into columns by its x position and written as one
// tab-separated line, which the report importer reads as a table row.
type PdfRow = { y: number; parts: { x: number; s: string; w: number }[] }
type TableState = { cols: { name: string; x: number }[]; rec: { y: number; row: PdfRow }[]; lastY: number; out: string[]; recIdx: number }
function tableHeader(r: PdfRow): { name: string; x: number }[] | null {
  const cells = r.parts.filter((q) => q.s.trim())
  const names = cells.map((q) => q.s.trim().toUpperCase())
  if (!names.includes('DATE') || !names.some((n) => n === 'HEADLINE')) return null
  const cols: { name: string; x: number }[] = []
  for (let i = 0; i < cells.length; i++) {
    const n = names[i]
    if (n === 'TITLE' && cols.length && cols[cols.length - 1].name === 'MEDIA') { cols[cols.length - 1].name = 'MEDIA TITLE'; continue }
    cols.push({ name: n, x: cells[i].x })
  }
  return cols.length >= 3 && cols.length <= 6 ? cols : null
}
function flushRecord(t: TableState) {
  if (!t.rec.length) return
  const cells = t.cols.map(() => [] as string[])
  for (const { row } of t.rec) {
    const per = t.cols.map(() => '')
    for (const q of row.parts) {
      let i = 0
      for (let k = 1; k < t.cols.length; k++) if (q.x >= t.cols[k].x - 4) i = k
      per[i] += q.s
    }
    per.forEach((v, i) => { if (v.trim()) cells[i].push(v.replace(/\s+/g, ' ').trim()) })
  }
  const line = cells.map((c) => c.join(' ').replace(/\s+/g, ' ').trim())
  t.rec = []
  // A record whose date is missing is the end of the one before it (carried over a page break).
  if (!line[0] && t.recIdx >= 0) {
    const prev = t.out[t.recIdx].split('\t')
    t.out[t.recIdx] = prev.map((c, i) => [c, line[i]].filter(Boolean).join(' ')).join('\t')
    return
  }
  t.out.push(line.join('\t'))
  t.recIdx = t.out.length - 1
}

export async function pdfToLines(buf: ArrayBuffer, opts: { links?: boolean; tables?: boolean } = {}): Promise<PdfText> {
  const { getDocumentProxy } = await import('unpdf')
  const pdf = await getDocumentProxy(new Uint8Array(buf))
  let out: string[] = []
  let table = null as TableState | null
  const endTable = () => { if (table) { flushRecord(table); out = table.out; table = null } }
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p)
    const tc = await page.getTextContent()
    // Web links in the PDF (for example behind a source name). Only http(s); the export's own page links are skipped.
    const annots = opts.links
      ? ((await page.getAnnotations()) as any[]).filter((a) => a && a.subtype === 'Link' && typeof a.url === 'string' && /^https?:\/\//i.test(a.url) && !/chatgpt\.com|openai\.com/i.test(a.url))
      : []
    const rows: { y: number; parts: { x: number; s: string; w: number }[] }[] = []
    for (const it of tc.items as any[]) {
      if (!it || typeof it.str !== 'string' || !it.str) continue
      const y = it.transform[5], x = it.transform[4]
      let row = rows.find((r) => Math.abs(r.y - y) < 2.5)
      if (!row) { row = { y, parts: [] }; rows.push(row) }
      row.parts.push({ x, s: it.str, w: it.width || 0 })
    }
    rows.sort((a, b) => b.y - a.y)
    let prevY: number | null = null
    if (table) table.lastY = Infinity // a new page: the first rows may finish the record before
    for (const r of rows) {
      r.parts.sort((a, b) => a.x - b.x)
      if (opts.tables) {
        const text = r.parts.map((q) => q.s).join('').trim()
        if (/^\d+ of \d+$/.test(text)) continue // page number
        const hdr = tableHeader(r)
        if (hdr) { endTable(); out.push(hdr.map((c) => c.name).join('\t')); table = { cols: hdr, rec: [], lastY: Infinity, out, recIdx: -1 }; prevY = r.y; continue }
        if (table) {
          const first = r.parts.find((q) => q.s.trim())
          if (first && first.x >= table.cols[0].x - 3) {
            if (table.lastY - r.y > 10.5 && table.rec.length) flushRecord(table)
            table.rec.push({ y: r.y, row: r }); table.lastY = r.y; prevY = r.y
            continue
          }
          endTable()
        }
      }
      let line = '', end: number | null = null
      for (const q of r.parts) {
        if (end !== null && q.x - end > 1.5 && !line.endsWith(' ') && !q.s.startsWith(' ')) line += ' '
        line += q.s
        end = q.x + q.w
      }
      if (prevY !== null && prevY - r.y > 20) out.push('')
      let marks = ''
      for (const a of annots) {
        const [x1, y1, x2, y2] = a.rect as number[]
        if (r.y < Math.min(y1, y2) - 2 || r.y > Math.max(y1, y2) + 2 || a._used) continue
        a._used = true
        const words = r.parts.filter((q) => q.x + q.w > Math.min(x1, x2) - 1 && q.x < Math.max(x1, x2) + 1).map((q) => q.s).join('').replace(/[\s·|\]]+/g, ' ').trim()
        marks += ` [[link:${a.url.replace(/[\s\]|]/g, encodeURIComponent)}|${words.slice(0, 80)}]]`
      }
      out.push(line.replace(/\s+$/, '') + marks)
      prevY = r.y
    }
    if (!table) out.push('')
  }
  endTable()
  return { text: out.join('\n'), pages: pdf.numPages }
}
