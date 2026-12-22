// "Add news": read one article (link, PDF, screenshot or pasted text) and draft a
// Key Highlight for GSC to review. Cloudflare Workers AI does the reading; nothing
// is published without an editor checking the draft against the article.
//
// Rules the model is given, and that the server enforces afterwards:
// - Use only what the article says. No outside facts, figures or quotes.
// - The article date comes from the article (page metadata or the text). If it is
//   not stated, it stays empty and the editor must enter it; it is never guessed.
// - The headline is the article's own headline, not a rewrite.
import type { Bindings, HighlightGroup } from './types'
import { detectCompanies, resolveHighlightGroup, type Taxonomy } from './editions'
import { parseDate } from './util'

const TEXT_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct'
const TEXT_FALLBACK = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
const VISION_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct'

export interface NewsSource {
  kind: 'link' | 'pdf' | 'screenshot' | 'text'
  url: string
  title: string
  publisher: string
  date: string // ISO, from page metadata only
  text: string
  image?: { b64: string; type: string }
}

export interface NewsDraft {
  headline: string
  publisher: string
  article_date: string
  lang: string
  brief: string
  insight: string
  url: string
  company_ids: string[]
  group: HighlightGroup
  source_kind: NewsSource['kind']
  source_excerpt: string
  warnings: string[]
}

// ------------------------------------------------------------------ link
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i

export async function readLink(raw: string): Promise<NewsSource> {
  let u: URL
  try { u = new URL(raw.trim()) } catch { throw new Error('That does not look like a web link.') }
  if (!/^https?:$/.test(u.protocol) || PRIVATE_HOST.test(u.hostname) || /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) throw new Error('Only public http(s) news links can be read.')
  const res = await fetch(u.toString(), {
    redirect: 'follow',
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; MMCGroupBrief/1.0; news reader)', accept: 'text/html,application/xhtml+xml' },
    signal: AbortSignal.timeout(15000),
  }).catch(() => null)
  if (!res) throw new Error('The news site did not respond. Upload a PDF or screenshot of the article instead.')
  if (!res.ok) throw new Error(`The news site refused the request (HTTP ${res.status}). Many sites block automatic reading — upload a PDF or screenshot instead.`)
  if (!/html/i.test(res.headers.get('content-type') || '')) throw new Error('The link is not a web page. If it is a PDF, download it and upload the file.')

  const meta: Record<string, string> = {}
  let title = ''
  const paras: string[] = []
  let cur: string | null = null
  let inTitle = false
  let ld = ''
  let inLd = false
  const rw = new HTMLRewriter()
    .on('meta', { element(e) {
      const k = (e.getAttribute('property') || e.getAttribute('name') || e.getAttribute('itemprop') || '').toLowerCase()
      const v = e.getAttribute('content') || ''
      if (k && v && !meta[k]) meta[k] = v
    } })
    .on('title', { element(e) { inTitle = true; e.onEndTag(() => { inTitle = false }) }, text(t) { if (inTitle) title += t.text } })
    .on('time[datetime]', { element(e) { if (!meta['time']) meta['time'] = e.getAttribute('datetime') || '' } })
    .on('script[type="application/ld+json"]', { element(e) { inLd = true; e.onEndTag(() => { inLd = false }) }, text(t) { if (inLd && ld.length < 200_000) ld += t.text } })
    .on('p, h2, li', {
      element(e) { cur = ''; e.onEndTag(() => { const s = (cur || '').replace(/\s+/g, ' ').trim(); if (s.length > 40) paras.push(s); cur = null }) },
      text(t) { if (cur !== null && paras.join(' ').length < 40_000) cur += t.text },
    })
  await rw.transform(res).arrayBuffer()

  let ldDate = '', ldHead = '', ldBody = '', ldPub = ''
  for (const m of ld.matchAll(/"datePublished"\s*:\s*"([^"]+)"/g)) { ldDate = ldDate || m[1] }
  const hm = /"headline"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(ld); if (hm) ldHead = decodeJsonStr(hm[1])
  const bm = /"articleBody"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(ld); if (bm) ldBody = decodeJsonStr(bm[1])
  const pm = /"publisher"\s*:\s*\{[^}]*?"name"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(ld); if (pm) ldPub = decodeJsonStr(pm[1])

  const rawDate = meta['article:published_time'] || ldDate || meta['og:published_time'] || meta['date'] || meta['pubdate'] || meta['publishdate'] || meta['datepublished'] || meta['time'] || ''
  const body = (ldBody.length > paras.join(' ').length ? ldBody : paras.join('\n')).slice(0, 30_000)
  return {
    kind: 'link',
    url: u.toString(),
    title: decodeEntities(ldHead || meta['og:title'] || meta['twitter:title'] || title).trim(),
    publisher: decodeEntities(meta['og:site_name'] || ldPub || '').trim() || u.hostname.replace(/^www\./, ''),
    date: isoFromMeta(rawDate),
    text: decodeEntities(body),
  }
}

function decodeJsonStr(s: string) { try { return JSON.parse(`"${s}"`) as string } catch { return s } }
function decodeEntities(s: string) {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;|&rsquo;|&lsquo;/g, "'").replace(/&ldquo;|&rdquo;/g, '"').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
}
// Malaysia time: an article stamped 2026-12-17T20:00:00Z was published on 18 Dec in KL.
function isoFromMeta(v: string): string {
  if (!v) return ''
  const t = Date.parse(v)
  if (!isNaN(t) && /T\d/.test(v)) return new Date(t + 8 * 3600_000).toISOString().slice(0, 10)
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  return parseDate(v)?.iso || ''
}

// ------------------------------------------------------------------ AI
const SYSTEM = `You help Group Strategic Communications (GSC) at MMC Corporation Berhad prepare a daily media-monitoring brief for senior leaders of MMC Group and the Albukhary Group (DRB-HICOM, Proton, Pos Malaysia, Bank Muamalat, Tradewinds and others).
Rules:
- Use ONLY the article provided. Never add facts, figures, names, quotes or context that are not in it.
- "headline": the article's own headline, copied as written (keep Malay if it is in Malay). Do not rewrite it.
- "brief": 2-3 plain sentences in English stating what happened, with the key figures from the article.
- "insight": 1-2 sentences on why this matters to the MMC Group or Albukhary Group company concerned, based only on what the article says. If the article gives no basis for it, return "".
- "article_date": the publication date printed in or on the article as YYYY-MM-DD. If no date is shown, return "". Never guess.
- "publisher": the newspaper or site name if shown, else "".
- "language": "en", "ms" or "zh".
- "companies": names of companies mentioned in the article.
Reply with one JSON object only.`

const SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' }, brief: { type: 'string' }, insight: { type: 'string' },
    article_date: { type: 'string' }, publisher: { type: 'string' }, language: { type: 'string' },
    companies: { type: 'array', items: { type: 'string' } },
    article_text: { type: 'string' },
  },
  required: ['headline', 'brief', 'insight', 'article_date', 'publisher', 'language'],
}

export function parseJsonLoose(out: any): any {
  const r = out?.response ?? out?.result?.response ?? out
  if (r && typeof r === 'object') return r
  const s = String(r || '')
  const m = s.match(/\{[\s\S]*\}/)
  if (!m) throw new Error('The AI reader returned no draft.')
  return JSON.parse(m[0])
}

async function runText(env: Bindings, user: string) {
  const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }]
  try {
    return parseJsonLoose(await env.AI!.run(TEXT_MODEL as any, { messages, response_format: { type: 'json_schema', json_schema: SCHEMA }, max_tokens: 1200, temperature: 0.1 } as any))
  } catch {
    return parseJsonLoose(await env.AI!.run(TEXT_FALLBACK as any, { messages, response_format: { type: 'json_schema', json_schema: SCHEMA }, max_tokens: 1200, temperature: 0.1 } as any))
  }
}

async function runImage(env: Bindings, img: { b64: string; type: string }) {
  const messages = [
    { role: 'system', content: SYSTEM + '\nThe article is given as an image. Also return "article_text": a faithful transcription of the article text you can read in the image.' },
    { role: 'user', content: [
      { type: 'text', text: 'Read this news article and return the JSON draft.' },
      { type: 'image_url', image_url: { url: `data:${img.type};base64,${img.b64}` } },
    ] },
  ]
  return parseJsonLoose(await env.AI!.run(VISION_MODEL as any, { messages, response_format: { type: 'json_schema', json_schema: SCHEMA }, max_tokens: 2500, temperature: 0.1 } as any))
}

const LANGS = new Set(['en', 'ms', 'zh'])

export async function draftNews(env: Bindings, src: NewsSource, tax: Taxonomy): Promise<NewsDraft> {
  if (!env.AI) throw new Error('The AI reader is not switched on for this site.')
  const warnings: string[] = []
  let out: any
  if (src.kind === 'screenshot') {
    out = await runImage(env, src.image!)
    src.text = String(out.article_text || '')
  } else {
    if (src.text.replace(/\s/g, '').length < 250) {
      throw new Error(src.kind === 'link'
        ? 'Could not read the article text from this link (it may be behind a paywall or built with scripts). Upload a PDF or screenshot of the article instead.'
        : 'There is almost no readable text. If this is a scanned page, upload it as a screenshot (PNG or JPG) instead.')
    }
    const hints = [src.title && `Page title: ${src.title}`, src.publisher && `Site: ${src.publisher}`, src.date && `Published (page metadata): ${src.date}`].filter(Boolean).join('\n')
    out = await runText(env, `${hints}\n\nARTICLE:\n${src.text.slice(0, 18_000)}`)
  }

  const str = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
  // Prefer what the page itself states over what the model read.
  const headline = (src.title && src.kind === 'link' ? src.title : str(out.headline)).slice(0, 300)
  let article_date = src.date || ''
  const aiDate = /^\d{4}-\d{2}-\d{2}$/.test(str(out.article_date)) ? str(out.article_date) : ''
  if (!article_date && aiDate) {
    // Only accept a date the model read if it actually appears in the text in some form.
    const d = new Date(aiDate + 'T00:00:00Z')
    const day = String(d.getUTCDate()), mon = d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })
    if (new RegExp(`\\b${day}\\b[^\\n]{0,12}${mon}|${mon}[a-z]*\\.?\\s+${day}\\b|${aiDate}`, 'i').test(src.text + ' ' + src.title)) article_date = aiDate
    else warnings.push(`The AI suggested ${aiDate} as the article date but it could not be found in the article, so it was not used.`)
  }
  if (!article_date) warnings.push('The article date is not stated in the source. Enter it before adding.')

  // Tag from what the story is about (headline, draft and the opening of the article),
  // not from "About the company" boilerplate at the end of press releases.
  const lead = src.text.replace(/^[\s\S]*?(?=\S[^\n]{60,})/, '').slice(0, 1200)
  const scan = `${headline}\n${str(out.brief)}\n${str(out.insight)}\n${lead}`
  let company_ids = detectCompanies(tax, scan).filter((id) => tax.byId[id]?.group !== 'external')
  // Drop a parent (and MMC Corporation itself) when a more specific company is named.
  company_ids = company_ids.filter((id) => !company_ids.some((o) => o !== id && (tax.byId[o]?.parent === id || id === 'mmc_corp'))).slice(0, 4)
  if (!company_ids.length) warnings.push('No MMC Group or Albukhary Group company was recognised. Tag the company before adding.')
  const group = resolveHighlightGroup({ group: 'other', company_ids } as any, tax)

  const brief = str(out.brief)
  const insight = str(out.insight)
  if (!brief) warnings.push('The AI did not produce a Brief. Write one before adding.')
  if (!insight) warnings.push('No Insight was drafted (the article gives no clear basis). Add one if useful.')
  // Figures in the draft that never appear in the article are flagged for checking.
  const nums = (s: string) => (s.match(/\d[\d,.]*\d|\d/g) || []).map((n) => n.replace(/[,]/g, ''))
  const srcNums = new Set(nums(src.text + ' ' + headline))
  const odd = [...new Set(nums(brief + ' ' + insight))].filter((n) => n.length > 1 && !srcNums.has(n))
  if (odd.length) warnings.push(`Check these figures against the article — they were not found in the text read: ${odd.slice(0, 6).join(', ')}.`)

  return {
    headline,
    publisher: str(src.publisher) || str(out.publisher),
    article_date,
    lang: LANGS.has(str(out.language)) ? str(out.language) : 'en',
    brief,
    insight,
    url: src.kind === 'link' ? src.url : '',
    company_ids,
    group,
    source_kind: src.kind,
    source_excerpt: src.text.slice(0, 1500),
    warnings,
  }
}
