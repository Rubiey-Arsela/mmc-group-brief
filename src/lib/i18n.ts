// Bahasa Melayu version of a Daily edition, and the spoken "Read to me" script.
// Translations are made from the published English text only, kept per edition, and
// checked so that every figure in the English survives in the Malay; an item that fails
// the check stays in English rather than risk a wrong number.
import type { Bindings, DailyData, DailyHighlight, DigestItem } from './types'
import { parseJsonLoose } from './newsReader'
import { sha256Hex } from './util'

// Tried in order; the first that returns a complete, figure-checked batch wins.
const TR_MODELS = ['@cf/openai/gpt-oss-120b', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-4-scout-17b-16e-instruct']

export type TrItem = Record<string, string>
export interface Translation { items: Record<string, TrItem>; failed: string[]; created_at?: string; src?: Record<string, string>; reviewed?: boolean; error?: string }

// What gets translated: key -> fields. Malay headlines are left as published.
export function translatable(d: DailyData): Record<string, TrItem> {
  const out: Record<string, TrItem> = {}
  for (const h of d.highlights || []) {
    const f: TrItem = {}
    if (h.lang !== 'ms' && h.headline) f.headline = h.headline
    if (h.brief) f.brief = h.brief
    if (h.insight) f.insight = h.insight
    if (Object.keys(f).length) out['h:' + h.id] = f
  }
  for (const it of (d.digest?.items || []) as DigestItem[]) {
    const f: TrItem = {}
    if (it.headline) f.headline = it.headline
    if (it.what) f.what = it.what
    if (it.impact) f.impact = it.impact
    out['w:' + it.id] = f
  }
  ;(d.takeaways || []).forEach((t, i) => { if (t) out['t:' + i] = { text: t } })
  return out
}

const PROMPT = `You translate an executive media-monitoring brief from English into Bahasa Malaysia.
Write formal, natural Malaysian Malay, as Bernama, Berita Harian or a Malaysian listed company would write it. Never Indonesian (use "kerajaan", "syarikat", "pelabuhan", "bilion", "peratus", not Indonesian forms).
Keep exactly as written: company, brand, product, place and people's names, abbreviations (LTAT, MCA, BPlant, MCMC), every figure, currency (RM), percentage, time and date.
Company names stay exactly as written in English, including "Sdn Bhd", "Bhd" and "Berhad" (e.g. "Penang Port Sdn Bhd", "Boustead Plantations Berhad", "Tradewinds Plantation Berhad", "Bank Muamalat"). A place may be translated ("Penang Port" the port = "Pelabuhan Pulau Pinang") but a company name never is.
Use Malaysian terms: disposal = pelupusan; stake = pegangan; throughput = jumlah kendalian; improvement = penambahbaikan; development (of events) = perkembangan; scrutiny = penelitian; transparency = ketelusan; governance = tadbir urus; cruise = pelayaran; precautionary = langkah berjaga-jaga; competitiveness = daya saing; board = lembaga pengarah; implications = implikasi; clarification = penjelasan; statement = kenyataan; limits = mengehadkan. Never use the Indonesian words perbaikan, transparansi, pemotongan (for disposal), atau "had".
Headlines: short, natural Malay newspaper style.
Do not add, drop, soften or explain anything. Check spelling. Translate field by field.
Return only a JSON object with exactly the same keys and fields as the input, values translated.`

const nums = (s: string) => (String(s).match(/\d[\d,.:]*\d|\d/g) || []).map((n) => n.replace(/[,]/g, '').replace(/\.$/, ''))
function figuresKept(src: string, out: string) {
  const o = new Set(nums(out))
  return nums(src).every((n) => o.has(n))
}

// Text out of either a chat-style or a responses-style model result.
function textOf(out: any): string {
  if (typeof out === 'string') return out
  if (typeof out?.response === 'string') return out.response
  if (out?.response && typeof out.response === 'object') return JSON.stringify(out.response)
  if (typeof out?.output_text === 'string') return out.output_text
  const parts: string[] = []
  for (const o of out?.output || []) for (const c of o?.content || []) if (typeof c?.text === 'string' && (o.type === 'message' || c.type === 'output_text')) parts.push(c.text)
  if (parts.length) return parts.join('')
  const ch = out?.choices?.[0]?.message?.content
  return typeof ch === 'string' ? ch : ''
}
async function runModel(env: Bindings, model: string, user: string) {
  if (model.includes('gpt-oss')) return textOf(await env.AI!.run(model as any, { instructions: PROMPT, input: user, reasoning: { effort: 'low' } } as any))
  return textOf(await env.AI!.run(model as any, { messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: user }], max_tokens: 3000, temperature: 0.1, response_format: { type: 'json_object' } } as any))
}
function complete(batch: Record<string, TrItem>, r: any) {
  return r && typeof r === 'object' && Object.entries(batch).every(([k, f]) => Object.entries(f).every(([fk, v]) => typeof r[k]?.[fk] === 'string' && r[k][fk].trim() && figuresKept(v, r[k][fk])))
}
let lastError = ''
async function translateBatch(env: Bindings, batch: Record<string, TrItem>): Promise<Record<string, TrItem>> {
  let best: any = {}
  for (const model of TR_MODELS) {
    try {
      const r = parseJsonLoose(await runModel(env, model, JSON.stringify(batch)))
      if (complete(batch, r)) return { ...r, _model: model }
      if (r && typeof r === 'object' && !Object.keys(best).length) best = r
    } catch (e: any) { lastError = `${model}: ${String(e?.message || e).slice(0, 160)}` }
  }
  return best
}

export async function makeTranslation(env: Bindings, src: Record<string, TrItem>): Promise<Translation> {
  const keys = Object.keys(src)
  const batches: Record<string, TrItem>[] = []
  for (let i = 0; i < keys.length; i += 4) batches.push(Object.fromEntries(keys.slice(i, i + 4).map((k) => [k, src[k]])))
  const items: Record<string, TrItem> = {}
  const failed: string[] = []
  for (let i = 0; i < batches.length; i += 4) {
    const outs = await Promise.all(batches.slice(i, i + 4).map((b) => translateBatch(env, b)))
    outs.forEach((out, j) => {
      for (const [k, fields] of Object.entries(batches[i + j])) {
        const got = out[k] || {}
        const ok = Object.entries(fields).every(([f, v]) => typeof got[f] === 'string' && got[f].trim() && figuresKept(v, got[f]))
        if (ok) items[k] = Object.fromEntries(Object.keys(fields).map((f) => [f, String(got[f]).replace(/\s+/g, ' ').trim()]))
        else failed.push(k)
      }
    })
  }
  return { items, failed, created_at: new Date().toISOString(), ...(failed.length && lastError ? { error: lastError } : {}) } as Translation
}

// Cached per edition; made again only when the published English changes.
export async function getTranslation(env: Bindings, editionId: string, d: DailyData, lang = 'ms'): Promise<Translation> {
  const src = translatable(d)
  const hash = await sha256Hex(JSON.stringify(src))
  const row = await env.DB.prepare('SELECT src_hash, body, created_at FROM translations WHERE edition_id = ? AND lang = ?').bind(editionId, lang).first<{ src_hash: string; body: string; created_at: string }>()
  if (row && row.src_hash === hash) {
    const cur: Translation = JSON.parse(row.body)
    // Items that failed are retried, at most every two minutes.
    const age = Date.now() - Date.parse(row.created_at.replace(' ', 'T') + 'Z')
    if (!cur.failed.length || !env.AI || !(age > 120_000)) return cur
  }
  // Reuse every item whose English is unchanged (hand-checked wording included);
  // translate only new or edited items.
  const keyHash: Record<string, string> = {}
  for (const k of Object.keys(src)) keyHash[k] = await sha256Hex(JSON.stringify(src[k]))
  const prev: Translation | null = row ? JSON.parse(row.body) : null
  const reuse: Record<string, TrItem> = {}
  const todo: Record<string, TrItem> = {}
  for (const k of Object.keys(src)) {
    const same = prev && prev.items[k] && !prev.failed.includes(k) && (prev.src ? prev.src[k] === keyHash[k] : true)
    if (same) reuse[k] = prev!.items[k]; else todo[k] = src[k]
  }
  if (Object.keys(todo).length && !env.AI) throw new Error('Translation is not switched on for this site.')
  const fresh = Object.keys(todo).length ? await makeTranslation(env, todo) : { items: {}, failed: [] as string[] }
  const tr: Translation = { items: { ...reuse, ...fresh.items }, failed: fresh.failed, ...((fresh as any).error ? { error: (fresh as any).error } : {}), created_at: new Date().toISOString(), src: keyHash, ...(prev?.reviewed ? { reviewed: true } : {}) }
  await env.DB.prepare('INSERT OR REPLACE INTO translations (edition_id, lang, src_hash, body, created_at) VALUES (?,?,?,?,datetime(\'now\'))').bind(editionId, lang, hash, JSON.stringify(tr)).run()
  return tr
}

// Only the parts of a translation that belong to items this reader may see.
export function visibleTranslation(tr: Translation, visible: DailyData): Translation {
  const keys = new Set(Object.keys(translatable(visible)))
  return { items: Object.fromEntries(Object.entries(tr.items).filter(([k]) => keys.has(k))), failed: tr.failed.filter((k) => keys.has(k)), created_at: tr.created_at }
}

// ------------------------------------------------------------ Read to me
const DOW_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MON_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DOW_MS = ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu']
const MON_MS = ['Januari', 'Februari', 'Mac', 'April', 'Mei', 'Jun', 'Julai', 'Ogos', 'September', 'Oktober', 'November', 'Disember']
const NUM_EN = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const NUM_MS = ['tiada', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'lapan', 'sembilan', 'sepuluh']
const ORDER = ['mmc', 'other', 'drb_hicom', 'tradewinds', 'albukhary', 'market']
const LEAD: Record<string, Record<string, string>> = {
  en: { mmc: 'Starting with MMC Group.', other: 'Another key story today.', drb_hicom: 'Over at DRB-HICOM.', tradewinds: 'And from the Tradewinds Group.', albukhary: 'Elsewhere in the Albukhary Group.', market: 'On markets and policy.' },
  ms: { mmc: 'Kita mulakan dengan Kumpulan MMC.', other: 'Satu lagi berita utama hari ini.', drb_hicom: 'Seterusnya, Kumpulan DRB-HICOM.', tradewinds: 'Bagi Kumpulan Tradewinds pula.', albukhary: 'Dalam Kumpulan Albukhary.', market: 'Mengenai pasaran dan dasar.' },
}

// Make written text sound right when spoken.
export function speakable(s: string, lang: string) {
  let t = String(s || '').replace(/\s+/g, ' ').trim()
  t = t.replace(/\bRM\s?(\d[\d,.]*)\s*(billion|million|bilion|juta|mil|mln|bil)?\b/gi, (_m, n, u) => {
    const unit = (u || '').toLowerCase()
    const w = lang === 'ms' ? ({ mil: 'juta', mln: 'juta', bil: 'bilion' } as any)[unit] || unit : ({ mil: 'million', mln: 'million', bil: 'billion', juta: 'million', bilion: 'billion' } as any)[unit] || unit
    return `${n}${w ? ' ' + w : ''} ringgit`
  })
  t = t.replace(/\s+Sdn\.?\s+Bhd\.?/g, '').replace(/\s+Bhd\.?(?=[\s,.;)]|$)/g, '')
  t = t.replace(/\(([A-Za-z.]{2,10})\)/g, '') // "(BPlant)" after the full name
  t = t.replace(/\s{2,}/g, ' ').replace(/\s+([,.;])/g, '$1')
  return t
}
const endStop = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : s.trim() + '.')

export interface Segment { text: string; anchor: string }
export function listenScript(d: DailyData, editionDate: string, lang: 'en' | 'ms', tr?: Translation, now = new Date()): Segment[] {
  const T = (key: string, f: string, en: string) => (lang === 'ms' && tr?.items[key]?.[f]) || en
  const dt = new Date(editionDate + 'T00:00:00Z')
  const hourMyt = (now.getUTCHours() + 8) % 24
  const segs: Segment[] = []
  const hs = [...(d.highlights || [])].sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group))
  const n = hs.length
  if (lang === 'en') {
    const hi = hourMyt < 12 ? 'Good morning' : hourMyt < 18 ? 'Good afternoon' : 'Good evening'
    segs.push({ anchor: '', text: `${hi}. This is the MMC Group Daily Brief for ${DOW_EN[dt.getUTCDay()]}, ${dt.getUTCDate()} ${MON_EN[dt.getUTCMonth()]}. ${n ? `There ${n === 1 ? 'is one key story' : `are ${NUM_EN[n] || n} key stories`} today.` : 'There are no key highlights in this edition.'}` })
  } else {
    const hi = hourMyt < 12 ? 'Selamat pagi' : hourMyt < 19 ? 'Selamat petang' : 'Selamat malam'
    segs.push({ anchor: '', text: `${hi}. Ini Ringkasan Harian Kumpulan MMC bagi hari ${DOW_MS[dt.getUTCDay()]}, ${dt.getUTCDate()} ${MON_MS[dt.getUTCMonth()]}. ${n ? `Terdapat ${NUM_MS[n] || n} berita utama hari ini.` : 'Tiada berita utama dalam edisi ini.'}` })
  }
  let lastGroup = ''
  for (const h of hs as DailyHighlight[]) {
    const k = 'h:' + h.id
    const lead = h.group !== lastGroup ? LEAD[lang][h.group] || '' : lang === 'en' ? 'Also,' : 'Selain itu,'
    lastGroup = h.group
    // An English voice reading a Malay headline sounds wrong; the brief carries the story.
    const head = lang === 'en' && h.lang && h.lang !== 'en' ? '' : endStop(T(k, 'headline', h.headline))
    const brief = T(k, 'brief', h.brief), insight = T(k, 'insight', h.insight)
    segs.push({ anchor: 'hl-' + h.id, text: speakable(`${lead} ${head} ${brief ? endStop(brief) : ''}`, lang) })
    if (insight) segs.push({ anchor: 'hl-' + h.id, text: speakable(`${lang === 'en' ? 'Why it matters:' : 'Mengapa ia penting:'} ${endStop(insight)}`, lang) })
  }
  const wn = ((d.digest?.items || []) as DigestItem[]).filter((it) => it.company_ids?.length)
  if (wn.length) {
    const top = wn.slice(0, 4).map((it) => endStop(T('w:' + it.id, 'headline', it.headline)))
    segs.push({ anchor: 'sec-wn', text: speakable(`${lang === 'en' ? 'In wider news linked to our companies:' : 'Berita lain yang berkaitan dengan syarikat kumpulan:'} ${top.join(' ')}`, lang) })
  }
  segs.push({ anchor: '', text: lang === 'en' ? "That's the Brief for today. The full report, with every source, is in the app." : 'Itu sahaja Ringkasan untuk hari ini. Laporan penuh berserta semua sumber boleh dibaca dalam aplikasi.' })
  return segs
}

// English voice: a natural-sounding neural voice, tried in order; each returns MP3.
const VOICES: Record<string, [string, Record<string, unknown>][]> = {
  f: [['@cf/deepgram/aura-2-en', { speaker: 'thalia', encoding: 'mp3' }], ['@cf/deepgram/aura-1', { speaker: 'asteria', encoding: 'mp3' }], ['@cf/myshell-ai/melotts', { lang: 'en' }]],
  m: [['@cf/deepgram/aura-2-en', { speaker: 'orion', encoding: 'mp3' }], ['@cf/deepgram/aura-1', { speaker: 'orion', encoding: 'mp3' }], ['@cf/myshell-ai/melotts', { lang: 'en' }]],
}
async function toBytes(out: any): Promise<Uint8Array | null> {
  if (!out) return null
  if (out instanceof ReadableStream) return new Uint8Array(await new Response(out).arrayBuffer())
  if (out instanceof Response) return new Uint8Array(await out.arrayBuffer())
  if (out instanceof ArrayBuffer) return new Uint8Array(out)
  if (out instanceof Uint8Array) return out
  const a = out.audio ?? out.result?.audio
  if (typeof a === 'string') { const bin = atob(a); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u }
  return null
}
// Audio is streamed to the listener as it is made (so playback starts within seconds) and
// kept in R2 once complete, so the next listener gets it at once.
export async function speakEnglish(env: Bindings, text: string, voice: 'f' | 'm' = 'f', waitUntil?: (p: Promise<unknown>) => void): Promise<{ bytes?: Uint8Array; stream?: ReadableStream; model: string }> {
  if (!env.AI) throw new Error('The voice is not switched on for this site.')
  const errs: string[] = []
  for (const [model, opts] of VOICES[voice] || VOICES.f) {
    const key = `tts/${model.replace(/[^a-z0-9-]/gi, '_')}/${String(opts.speaker || 'default')}/${await sha256Hex(text)}.mp3`
    const hit = await env.R2.get(key)
    if (hit) return { bytes: new Uint8Array(await hit.arrayBuffer()), model }
    try {
      const input = model.includes('melotts') ? { prompt: text, ...opts } : { text, ...opts }
      const out: any = await env.AI.run(model as any, input as any)
      if (out instanceof ReadableStream && waitUntil) {
        const [a, b] = out.tee()
        waitUntil(new Response(b).arrayBuffer().then((buf) => (buf.byteLength > 1000 ? env.R2.put(key, buf, { httpMetadata: { contentType: 'audio/mpeg' } }) : null)).catch(() => {}))
        return { stream: a, model }
      }
      const bytes = await toBytes(out)
      if (bytes && bytes.length > 1000) {
        await env.R2.put(key, bytes, { httpMetadata: { contentType: 'audio/mpeg' } })
        return { bytes, model }
      }
      errs.push(`${model}: empty audio`)
    } catch (e: any) { errs.push(`${model}: ${String(e?.message || e).slice(0, 120)}`) }
  }
  throw new Error('No voice available: ' + errs.join(' | '))
}

// Make (and keep) the English audio for every part ahead of time, a few at once.
export async function warmAudio(env: Bindings, segs: Segment[], voice: 'f' | 'm' = 'f') {
  const queue = segs.map((x) => x.text)
  const worker = async () => { for (let t = queue.shift(); t !== undefined; t = queue.shift()) await speakEnglish(env, t, voice).catch(() => null) }
  await Promise.all([worker(), worker(), worker(), worker()])
}
