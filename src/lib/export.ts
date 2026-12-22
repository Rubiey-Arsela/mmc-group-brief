// Word (.docx) export for Daily and Weekly editions. Exports use the same
// entitlement-filtered data the reader sees, include source links, edition
// date, an access notice and — for demonstration editions — a demo notice.

import { AlignmentType, Document, ExternalHyperlink, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType, BorderStyle } from 'docx'
import type { DailyData, MediaRow, WeeklyData } from './types'
import type { EditionMeta, Taxonomy } from './editions'

const NAVY = '0B2A4A'
const BLUE = '2F80ED'
const FONT = 'Aptos'

const p = (text: string, opts: { bold?: boolean; size?: number; color?: string; italics?: boolean } = {}) =>
  new Paragraph({ spacing: { after: 100 }, children: [new TextRun({ text, font: FONT, size: opts.size || 21, bold: opts.bold, color: opts.color, italics: opts.italics })] })

const h = (text: string, level: (typeof HeadingLevel)[keyof typeof HeadingLevel] = HeadingLevel.HEADING_2) =>
  new Paragraph({ heading: level, spacing: { before: 240, after: 120 }, children: [new TextRun({ text, font: FONT, color: NAVY, bold: true })] })

const link = (label: string, url: string) =>
  url
    ? new ExternalHyperlink({ link: url, children: [new TextRun({ text: label, style: 'Hyperlink', font: FONT, size: 19, color: BLUE, underline: {} })] })
    : new TextRun({ text: `${label} (link not supplied)`, font: FONT, size: 19, color: '6B7280' })

function fmt(d: string) {
  if (!d) return ''
  const x = new Date(d + 'T00:00:00Z')
  return x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function notices(m: EditionMeta) {
  const out = [p('CONFIDENTIAL — for authorised MMC Group / Albukhary Group recipients only. Do not forward outside the approved distribution.', { size: 17, color: 'B42318', bold: true })]
  if (m.is_demo) out.push(p(`DEMONSTRATION CONTENT: ${m.demo_note}`, { size: 17, color: '93370D', italics: true }))
  return out
}

function mediaTable(rows: MediaRow[], tax: Taxonomy) {
  const cell = (children: (TextRun | ExternalHyperlink)[], bold = false, shade = false) =>
    new TableCell({ shading: shade ? { fill: 'EAF2FD' } : undefined, children: [new Paragraph({ children: children.map((c) => (bold && c instanceof TextRun ? c : c)) })] })
  const header = new TableRow({ tableHeader: true, children: ['Date', 'Headline', 'Company', 'Media Title'].map((t) => cell([new TextRun({ text: t, bold: true, font: FONT, size: 19, color: NAVY })], true, true)) })
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: { style: BorderStyle.SINGLE, size: 1, color: 'E5E7EB' }, bottom: { style: BorderStyle.SINGLE, size: 1, color: 'E5E7EB' }, left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'E5E7EB' }, insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } },
    rows: [header, ...rows.map((r) => new TableRow({ children: [
      cell([new TextRun({ text: fmt(r.date), font: FONT, size: 19 })]),
      cell([r.url ? new ExternalHyperlink({ link: r.url, children: [new TextRun({ text: r.headline, style: 'Hyperlink', font: FONT, size: 19, color: BLUE })] }) : new TextRun({ text: r.headline, font: FONT, size: 19 })]),
      cell([new TextRun({ text: r.company_id ? tax.byId[r.company_id]?.name || r.company_label : r.company_label, font: FONT, size: 19 })]),
      cell([new TextRun({ text: r.media, font: FONT, size: 19 })]),
    ] }))],
  })
}

export async function exportDailyDocx(m: EditionMeta, d: DailyData, tax: Taxonomy, mode: 'summary' | 'full'): Promise<Uint8Array> {
  const groups: [string, string][] = [['mmc', 'A. MMC Group'], ['drb_hicom', 'B. DRB-HICOM Group'], ['tradewinds', 'C. Tradewinds Group'], ['albukhary', 'D. Other Albukhary Group'], ['other', 'Other key highlights'], ['market', 'Market, Policy & Other News']]
  // Wider news sits in the section of the company it concerns (MMC first).
  const top = (id: string): string => {
    let c = tax.byId[id], guard = 0
    while (c && guard++ < 6) {
      if (c.group === 'mmc') return 'mmc'
      if (c.id === 'drb_hicom' || c.id === 'tradewinds') return c.id
      if (!c.parent) return c.group === 'albukhary' ? 'albukhary' : ''
      c = tax.byId[c.parent]
    }
    return ''
  }
  const wnGroup = (it: { company_ids: string[] }) => { const t = it.company_ids.map(top); return ['mmc', 'drb_hicom', 'tradewinds', 'albukhary'].find((g) => t.includes(g)) || 'market' }
  const wn = d.digest?.items || []
  const children: (Paragraph | Table)[] = [
    new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: 'MMC Group Daily Brief', font: FONT, size: 36, bold: true, color: NAVY })] }),
    p(`Edition of ${fmt(m.edition_date)} · Combined news: supplied by GSC and wider news`, { color: '6B7280' }),
    ...notices(m),
    h('Key Highlights', HeadingLevel.HEADING_1),
  ]
  for (const [g, label] of groups) {
    const hs = d.highlights.filter((x) => x.group === g)
    if (!hs.length) continue
    children.push(h(label))
    for (const x of hs) {
      children.push(new Paragraph({ spacing: { before: 120, after: 60 }, children: [new TextRun({ text: x.headline, font: FONT, size: 22, bold: true, color: NAVY })] }))
      children.push(new Paragraph({ children: [new TextRun({ text: 'Brief: ', bold: true, font: FONT, size: 20 }), new TextRun({ text: x.brief || '—', font: FONT, size: 20 })] }))
      children.push(new Paragraph({ children: [new TextRun({ text: 'Insight: ', bold: true, font: FONT, size: 20 }), new TextRun({ text: x.insight || '—', font: FONT, size: 20 })] }))
      children.push(new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: [x.publisher, x.article_date && fmt(x.article_date)].filter(Boolean).join(' · ') + (x.url ? ' · ' : ''), font: FONT, size: 19, color: '6B7280' }), ...(x.url ? [link('Original article', x.url)] : [])] }))
    }
  }
  // Wider news, by industry (Maida Vale style), MMC items first within each industry.
  if (wn.length) {
    const IND: [string, RegExp | null][] = [
      ['Ports & Logistics', /ports|marine|postal|courier|logistic/i], ['Energy & Utilities', /energy|power|utilit|water|gas\b|sustainab/i],
      ['Engineering & Construction', /engineering|construction/i], ['Aviation', /aviation|airport|airline/i],
      ['Property', /real estate|property|hospitality|industrial land/i], ['Automotive', /automotive|vehicle/i],
      ['Agribusiness & Food Security', /food|agro|agri|plantation|palm/i], ['Financial Services', /financ|bank|insur/i],
      ['Media & Technology', /media|broadcast|digital|technolog|telecom/i], ['Market & Policy', null],
    ]
    const ind = (it: { pillars?: string[] }) => { for (const p of it.pillars || []) for (const [l, re] of IND) if (re && re.test(p)) return l; return 'Market & Policy' }
    const rank = (it: { company_ids: string[] }) => ['mmc', 'drb_hicom', 'tradewinds', 'albukhary', 'market'].indexOf(wnGroup(it))
    children.push(h('Wider News', HeadingLevel.HEADING_1))
    for (const [label] of IND) {
      const items = wn.filter((it) => ind(it) === label).sort((a, b) => rank(a) - rank(b))
      if (!items.length) continue
      children.push(h(label))
      for (const it of mode === 'full' ? items : items.slice(0, 4)) {
        children.push(new Paragraph({ spacing: { before: 100, after: 40 }, children: [new TextRun({ text: it.headline, font: FONT, size: 21, bold: true, color: NAVY })] }))
        if (it.what) children.push(new Paragraph({ children: [new TextRun({ text: 'What happened: ', bold: true, font: FONT, size: 20 }), new TextRun({ text: it.what, font: FONT, size: 20 })] }))
        if (mode === 'full' && it.impact) children.push(new Paragraph({ children: [new TextRun({ text: 'Impact: ', bold: true, font: FONT, size: 20 }), new TextRun({ text: it.impact, font: FONT, size: 20 })] }))
        const rel = it.company_ids.map((x) => tax.byId[x]?.name).filter(Boolean).join(', ')
        children.push(p([rel && `Relevant to: ${rel}`, it.source && `Source: ${it.source}`, it.source_date && fmt(it.source_date)].filter(Boolean).join(' · '), { size: 19, color: '6B7280' }))
      }
    }
  }
  if (mode === 'full') {
    if (d.front_page.length) {
      children.push(h('Front-Page Business News Highlights', HeadingLevel.HEADING_1))
      for (const f of d.front_page) children.push(p(`${fmt(f.date)} — ${f.headline} (${f.media})`, { size: 20 }))
    }
    if (d.mmc_table.length) { children.push(h('MMC Group of Companies — Media Coverage', HeadingLevel.HEADING_1)); children.push(mediaTable(d.mmc_table, tax)) }
    if (d.others_table.length) { children.push(h('Others — Albukhary Group Media Coverage', HeadingLevel.HEADING_1)); children.push(mediaTable(d.others_table, tax)) }
  }
  children.push(p(`Exported ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC from the MMC Group Brief. Source links may be subject to media-licence terms.`, { size: 16, color: '6B7280', italics: true }))
  return Packer.toBuffer(new Document({ creator: 'MMC Group Brief', title: `MMC Daily Brief ${m.edition_date}`, sections: [{ children }] })) as unknown as Promise<Uint8Array>
}

export async function exportWeeklyDocx(m: EditionMeta, w: WeeklyData, sections: { title: string; items: WeeklyData['items'] }[]): Promise<Uint8Array> {
  const children: (Paragraph | Table)[] = [
    new Paragraph({ children: [new TextRun({ text: 'MMC Group Weekly Brief', font: FONT, size: 36, bold: true, color: NAVY })] }),
    p(`${m.title} · Coverage ${fmt(m.period_start)} – ${fmt(m.period_end)}`, { color: '6B7280' }),
    ...notices(m),
    h('Executive Summary', HeadingLevel.HEADING_1),
    ...w.exec_summary.split(/\n+/).map((t) => p(t)),
    h('Speed Read', HeadingLevel.HEADING_1),
    ...w.speed_read.map((t) => new Paragraph({ bullet: { level: 0 }, children: [new TextRun({ text: t, font: FONT, size: 20 })] })),
  ]
  if (w.pulse.length) {
    children.push(h('Macro Pulse', HeadingLevel.HEADING_1))
    for (const r of w.pulse) children.push(p(`${r.indicator}: ${r.weekly} (previous ${r.previous}; ${r.direction}). ${r.implication || ''}`, { size: 20 }))
  }
  for (const s of sections) {
    children.push(h(s.title, HeadingLevel.HEADING_1))
    for (const i of s.items) {
      children.push(new Paragraph({ spacing: { before: 120, after: 60 }, children: [new TextRun({ text: `${i.headline}  [${i.grade}]`, font: FONT, size: 22, bold: true, color: NAVY })] }))
      children.push(p(i.summary, { size: 20 }))
      if (i.impact) children.push(new Paragraph({ children: [new TextRun({ text: 'Near-term Impact & Strategic Implications: ', bold: true, font: FONT, size: 20 }), new TextRun({ text: i.impact, font: FONT, size: 20 })] }))
      if (i.regulatory) children.push(new Paragraph({ children: [new TextRun({ text: 'Regulatory/Policy Changes: ', bold: true, font: FONT, size: 20 }), new TextRun({ text: i.regulatory, font: FONT, size: 20 })] }))
      children.push(new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: 'Source: ', font: FONT, size: 19, color: '6B7280' }), link(i.source || 'Source', i.source_url)] }))
    }
  }
  if (w.structural) { children.push(h('Structural & Strategic Positioning', HeadingLevel.HEADING_1)); children.push(...w.structural.split(/\n+/).map((t) => p(t))) }
  if (w.watchlist.length) { children.push(h('Watchlist — Next Seven Days', HeadingLevel.HEADING_1)); children.push(...w.watchlist.map((t) => new Paragraph({ bullet: { level: 0 }, children: [new TextRun({ text: t, font: FONT, size: 20 })] }))) }
  return Packer.toBuffer(new Document({ creator: 'MMC Group Brief', title: `MMC Weekly Brief ${m.id}`, sections: [{ children }] })) as unknown as Promise<Uint8Array>
}
