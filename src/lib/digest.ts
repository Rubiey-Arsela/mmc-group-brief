// Parser for the wider business news digest: an AI-compiled daily news
// digest relevant to MMC Group and Albukhary Group businesses. It is a separate
// source from GSC's media monitoring and is always labelled as AI-compiled.
// Items keep the digest's own wording; nothing is rewritten or added.
import type { DigestItem, DailyDigest } from './types'
import { detectCompanies, type Taxonomy } from './editions'

const MONTHS: Record<string, number> = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12, jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 }
const iso = (d: string, m: string, y: string) => {
  const mo = MONTHS[m.toLowerCase()]
  return mo ? `${y}-${String(mo).padStart(2, '0')}-${String(+d).padStart(2, '0')}` : ''
}
const DAY_RE = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) (\d{1,2}) ([A-Za-z]+) (\d{4})\s*$/
const FIELD_RE = /^(Pillars|What happened|S1 impact|S1 angle|Impact|Why it matters|Source)\s*[·:]\s*(.*)$/i
const DATE_TAIL = /(\d{1,2}) ([A-Za-z]+) (\d{4})/
const DATE_ANY = /,?\s*(effective\s+)?\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\b( \d{4})?(, US time)?/gi

export interface DigestParse {
  days: { date: string; digest: DailyDigest }[]
  flags: { level: 'error' | 'warn' | 'info'; where: string; message: string }[]
  stats: { days: number; items: number }
}

export function parseDigest(raw: string, tax: Taxonomy): DigestParse {
  const flags: DigestParse['flags'] = []
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
    .filter((l) => !/chatgpt\.com\/space|^\s*Page \d+ of \d+\s*$/i.test(l) && !/^S1 Daily News - ChatGPT/.test(l.trim()))
  const pageMatch = /Page (\d+) of (\d+)/.exec(raw.split('\n').filter((l) => /Page \d+ of \d+/.test(l)).pop() || '')
  if (pageMatch && +pageMatch[1] < +pageMatch[2]) flags.push({ level: 'warn', where: 'File', message: `The PDF contains pages up to ${pageMatch[1]} of ${pageMatch[2]}; later items are missing. Export the full digest to import them.` })

  const days: DigestParse['days'] = []
  let day: { date: string; digest: DailyDigest } | null = null
  let item: (DigestItem & { _field?: string }) | null = null
  let inWatch = false, introDone = false, titleOpen = false, skipDupTitle = false
  let watchCur = ''

  const closeItem = () => {
    if (!item || !day) return
    const it = item
    for (const k of ['headline', 'what', 'impact', 'source'] as const) it[k] = (it[k] || '').replace(/\s+/g, ' ').trim()
    it.pillars = (it._pillars || '').split('·').map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean)
    delete it._pillars; delete it._field
    // Source may be a field ("The Edge Malaysia · 17 Dec 2026") or inline at the end of "What happened".
    if (it.source) {
      const parts = it.source.split('·').map((x) => x.trim())
      const m = DATE_TAIL.exec(parts[parts.length - 1] || '')
      if (m && parts.length > 1) { it.source_date = iso(m[1], m[2], m[3]); parts.pop() }
      it.source = parts.join(' · ')
    } else {
      // Inline source = the last sentence of "What happened" when it is short and carries a date, e.g.
      // "The Edge Malaysia, 15 December 2026", "Minor Hotels, 14 December 2026 · EdgeProp, 15 December",
      // "Associated Press, 14 December 2026, US time".
      const w = it.what.replace(/\.$/, '')
      const cut = Math.max(...[...w.matchAll(/[.)”"]\s+(?=[A-Z])/g)].map((x) => x.index! + x[0].length), 0)
      const tail = w.slice(cut).trim()
      const dates = [...tail.matchAll(/(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\b(?: (\d{4}))?/g)]
      if (cut > 0 && dates.length && tail.length <= 160 && /^[^,]{2,80},/.test(tail)) {
        it.source = tail
        const last = dates[dates.length - 1]
        it.source_date = iso(last[1], last[2], last[3] || day.date.slice(0, 4))
        it.what = w.slice(0, cut).trim()
      }
    }
    // The digest is written for its compiler ("S1"); readers of this Brief are the Group.
    for (const f of ['headline', 'what', 'impact'] as const) {
      const before = it[f]
      it[f] = it[f].replace(/\bS1(?:'s)?\s+(treasury|finance|team|management|group|teams)\b/gi, (_m, w) => `group ${w.toLowerCase()}`).replace(/\bS1(?:'s)?\b/g, 'the Group')
      if (it[f] !== before) flags.push({ level: 'info', where: `${day.date} #${it.n}`, message: `A reference to the digest's compiler ("S1") in ${f === 'what' ? 'What happened' : f === 'impact' ? 'Impact' : 'the headline'} was changed to refer to the Group.` })
    }
    // Link labels: the source's name when the link sits on it, else the website's name.
    if (it.links?.length) {
      const src = it.source.toLowerCase()
      it.links = it.links.map((l) => {
        const name = l.label.replace(DATE_ANY, '').replace(/[\s,;:·]+$/, '').replace(/^[\s,;:·]+/, '').trim()
        let host = ''
        try { host = new URL(l.url).hostname.replace(/^(www|web)\d*\./, '') } catch { /* keep empty */ }
        return { url: l.url, label: name && name.length <= 60 && src.includes(name.toLowerCase().slice(0, 14)) ? name : host }
      })
    }
    if (!it.source) flags.push({ level: 'warn', where: `${day.date} #${it.n}`, message: `No source stated: "${it.headline.slice(0, 70)}"` })
    if (!it.what) flags.push({ level: 'warn', where: `${day.date} #${it.n}`, message: 'No "What happened" text.' })
    it.company_ids = detectCompanies(tax, `${it.headline} ${it.what} ${it.impact}`).filter((id) => tax.byId[id]?.group_id !== 'external')
    // The parent tag adds nothing when a specific MMC company is already named.
    if (it.company_ids.length > 1) it.company_ids = it.company_ids.filter((id) => id !== 'mmc_corp')
    day.digest.items.push(it)
    item = null
  }
  const closeWatch = () => { if (day && watchCur.trim()) day.digest.watch.push(watchCur.replace(/\s+/g, ' ').trim()); watchCur = '' }
  const closeDay = () => { closeItem(); closeWatch(); if (day) days.push(day) }

  for (const raw of lines) {
    // Links noted by the PDF reader, or plain web addresses on a Source line, belong to the current item.
    const found: { url: string; label: string }[] = []
    let line = raw.replace(/\s*\[\[link:([^|\]]+)\|([^\]]*)\]\]/g, (_m, u, l) => { found.push({ url: u, label: l.trim() }); return '' })
    if (/^\s*Source\s*[·:]/i.test(line) || (item && item._field === 'source')) line = line.replace(/\s*\(?(https?:\/\/[^\s)]+)\)?/g, (_m, u) => { found.push({ url: u.replace(/[.,;]+$/, ''), label: '' }); return '' })
    if (item && found.length) {
      item.links = item.links || []
      for (const f of found) if (/^https?:\/\//i.test(f.url) && !item.links.some((x) => x.url === f.url)) item.links.push({ url: f.url.slice(0, 600), label: f.label.slice(0, 80) })
    }
    const t = line.trim()
    const dm = DAY_RE.exec(t)
    if (dm) {
      closeDay()
      day = { date: iso(dm[2], dm[3], dm[4]), digest: { source_name: 'Wider business news', ai_compiled: true, intro: '', items: [], watch: [] } }
      inWatch = false; introDone = false; titleOpen = false
      continue
    }
    if (!day) continue
    if (/^Five signals and watch items/i.test(t)) { closeItem(); inWatch = true; continue }
    if (inWatch) {
      const wm = /^(\d+)\.\s+(.*)$/.exec(t)
      if (wm) { closeWatch(); watchCur = wm[2] } else if (t) watchCur += ' ' + t
      continue
    }
    const nm = /^(\d+)\.\s+(.+)$/.exec(t)
    if (nm) {
      const n = +nm[1]
      if (item && n === item.n) {
        // Title repeated after a page break. If only its first line had been read, what follows
        // completes the title; if the whole title was already read, skip the repeated lines.
        if (!item._field && item.headline.trim() === nm[2].trim()) titleOpen = true
        else skipDupTitle = true
        continue
      }
      if (n === (item ? item.n + 1 : day.digest.items.length + 1)) {
        closeItem(); introDone = true; titleOpen = true; skipDupTitle = false
        item = { id: `wn-${day.date}-${n}`, n, headline: nm[2], pillars: [], what: '', impact: '', source: '', source_date: '', company_ids: [], _pillars: '' }
        continue
      }
    }
    if (!introDone) { if (t) day.digest.intro += (day.digest.intro ? ' ' : '') + t; continue }
    if (!item) continue
    const fm = FIELD_RE.exec(t)
    if (fm) {
      titleOpen = false; skipDupTitle = false
      const label = fm[1].toLowerCase()
      const f = label === 'pillars' ? '_pillars' : label === 'what happened' ? 'what' : label === 'source' ? 'source' : 'impact'
      item._field = f
      ;(item as any)[f] = ((item as any)[f] ? (item as any)[f] + ' ' : '') + fm[2]
      continue
    }
    if (!t) continue // a wrapped headline can be followed by a gap; it stays open until the Pillars line
    if (skipDupTitle) continue
    if (titleOpen) { item.headline += ' ' + t; continue }
    if (item._field) (item as any)[item._field] += (item._field === '_pillars' ? ' ' : ' ') + t
  }
  closeDay()
  // A truncated export ends mid-item: leave that last item out rather than publish half a sentence.
  if (pageMatch && +pageMatch[1] < +pageMatch[2] && days.length) {
    const lastDay = days[days.length - 1]
    const cut = lastDay.digest.items.pop()
    if (cut) flags.push({ level: 'warn', where: `${lastDay.date} #${cut.n}`, message: `Left out "${cut.headline.slice(0, 70)}": the export stops part-way through it.` })
  }

  for (const d of days) {
    d.digest.intro = d.digest.intro.replace(/\s+/g, ' ').trim()
    if (!d.digest.items.length) flags.push({ level: 'warn', where: d.date, message: 'No items found for this day.' })
  }
  if (!days.length) flags.push({ level: 'error', where: 'File', message: 'No dated editions found (expected headings such as "Friday 18 December 2026").' })
  return { days, flags, stats: { days: days.length, items: days.reduce((n, d) => n + d.digest.items.length, 0) } }
}

// Entitlement: items naming only one group's companies go to that group's readers;
// items naming no Group company (macro, policy, markets) go to everyone.
export function digestVisible(it: DigestItem, ws: string[], tax?: Taxonomy) {
  if (!it.company_ids?.length || !tax) return true
  return it.company_ids.some((id) => ws.includes(tax.byId[id]?.group_id as string))
}

// File each article under the Brief whose date matches the article's own date.
// The digest lists the previous day's articles under each day heading; moving the
// article (never relabelling its date) keeps "article date = Brief date" true.
// The day's intro and watch items travel with the date that receives most of its items.
// Undated items stay under the digest's own day heading.
export function byArticleDate(parsed: DigestParse): DigestParse {
  const out = new Map<string, DailyDigest>()
  const get = (date: string) => {
    let d = out.get(date)
    if (!d) { d = { source_name: 'Wider business news', ai_compiled: true, intro: '', items: [], watch: [] }; out.set(date, d) }
    return d
  }
  const flags = [...parsed.flags]
  for (const day of parsed.days) {
    const count = new Map<string, number>()
    for (const it of day.digest.items) {
      const date = it.source_date || day.date
      get(date).items.push(it)
      count.set(date, (count.get(date) || 0) + 1)
      if (it.source_date && it.source_date !== day.date) flags.push({ level: 'info', where: `${day.date} #${it.n}`, message: `Article dated ${it.source_date}: filed under the ${it.source_date} Brief.` })
    }
    const main = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    if (main) {
      const d = get(main)
      d.intro = [d.intro, day.digest.intro].filter(Boolean).join(' ')
      d.watch.push(...day.digest.watch)
    }
  }
  const days = [...out.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, digest]) => {
    digest.items.forEach((it, i) => { it.n = i + 1 })
    return { date, digest }
  })
  return { days, flags, stats: { days: days.length, items: days.reduce((n, d) => n + d.digest.items.length, 0) } }
}

// Adds a newly imported digest to the one an edition already has. Existing items keep their
// ids (reader notes and the Bahasa Melayu version are attached to them); only headlines not
// already present are added, numbered after the existing ones. Nothing is removed.
export function mergeDigest(existing: DailyDigest | undefined, incoming: DailyDigest, date: string, opts: { linksOnly?: boolean } = {}): { digest: DailyDigest; added: number; already: number; linked: number } {
  if (!existing?.items?.length) return opts.linksOnly ? { digest: existing as DailyDigest, added: 0, already: 0, linked: 0 } : { digest: incoming, added: incoming.items.length, already: 0, linked: 0 }
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const have = new Set(existing.items.map((it) => norm(it.headline)))
  // An item already in the edition gains the article links it was missing; nothing else about it changes.
  const inByHead = new Map(incoming.items.map((it) => [norm(it.headline), it]))
  let linked = 0
  const kept = existing.items.map((it) => {
    const src = inByHead.get(norm(it.headline))
    if (!it.links?.length && src?.links?.length) { linked++; return { ...it, links: src.links } }
    return it
  })
  let n = Math.max(0, ...existing.items.map((it) => it.n || 0))
  const fresh = opts.linksOnly ? [] : incoming.items.filter((it) => !have.has(norm(it.headline))).map((it) => ({ ...it, n: ++n, id: `wn-${date}-${n}` }))
  const watch = opts.linksOnly ? existing.watch || [] : [...existing.watch || [], ...(incoming.watch || []).filter((w) => !(existing.watch || []).includes(w))]
  return { digest: { ...existing, intro: existing.intro || incoming.intro, items: [...kept, ...fresh], watch }, added: fresh.length, already: opts.linksOnly ? 0 : incoming.items.length - fresh.length, linked }
}
