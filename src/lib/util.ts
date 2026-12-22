// Small shared helpers: hashing, ids, dates, text tokens.

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function randomToken(bytes = 32): string {
  const a = crypto.getRandomValues(new Uint8Array(bytes))
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// Unambiguous alphabet for human-typed access codes (no 0/O, 1/I/L).
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export function generateAccessCode(groups = 3, size = 4): string {
  const out: string[] = []
  for (let g = 0; g < groups; g++) {
    const a = crypto.getRandomValues(new Uint8Array(size))
    out.push([...a].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join(''))
  }
  return out.join('-')
}

export function normaliseCode(code: string): string {
  return (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

export function deviceFrom(ua: string): 'mobile' | 'tablet' | 'desktop' {
  const s = (ua || '').toLowerCase()
  if (/ipad|tablet|(android(?!.*mobile))/.test(s)) return 'tablet'
  if (/mobi|iphone|android/.test(s)) return 'mobile'
  return 'desktop'
}

export function nowSql(offsetSeconds = 0): string {
  return new Date(Date.now() + offsetSeconds * 1000).toISOString().replace('T', ' ').slice(0, 19)
}

export function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

const STOP = new Set(
  'a an and are as at be by for from has have in is it its of on or that the this to was were will with what which who how why when where whats latest recent recently past last week weeks month months day days today about over into than then there their they them any all our we us me my you your do does did can could should would affecting affect affected developments development changes changed changing implications implication summarise summarize key monitor management mmc group news report brief show tell give'.split(' '),
)
// Lightweight token set for retrieval scoring and story matching.
export function tokens(text: string, keepStop = false): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9\u00c0-\u024f]+/)
    .filter((t) => t.length > 1 && (keepStop || !STOP.has(t)))
    .map((t) => (t.length > 4 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t))
}

export function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0
  const A = new Set(a)
  const B = new Set(b)
  let i = 0
  for (const t of A) if (B.has(t)) i++
  return i / (A.size + B.size - i)
}

export function isoWeek(dateStr: string): { year: number; week: number } {
  const d = new Date(dateStr + 'T00:00:00Z')
  const day = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - day + 3)
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4))
  const week = 1 + Math.round(((+d - +firstThu) / 864e5 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7)
  return { year: d.getUTCFullYear(), week }
}

export function weeklyId(dateStr: string): string {
  const { year, week } = isoWeek(dateStr)
  return `W-${year}-${String(week).padStart(2, '0')}`
}
export function dailyId(dateStr: string): string {
  return `D-${dateStr}`
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, januari: 1, feb: 2, february: 2, februari: 2, mar: 3, march: 3, mac: 3, apr: 4, april: 4,
  may: 5, mei: 5, jun: 6, june: 6, jul: 7, july: 7, julai: 7, aug: 8, august: 8, ogos: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, okt: 10, oktober: 10, nov: 11, november: 11, dec: 12, december: 12, dis: 12, disember: 12,
}

export interface ParsedDate {
  iso: string
  ambiguous: boolean // e.g. 05/06/2026 — read as DD/MM (Malaysian convention) but flagged
}

// Parses the date formats seen in Malaysian media reports. Two-digit years
// are read as 20YY. Returns null when nothing date-like is present.
export function parseDate(text: string, fallbackYear?: number): ParsedDate | null {
  const s = (text || '').trim()
  let m = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/)
  if (m) return mk(+m[1], +m[2], +m[3], false)
  m = s.match(/\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4})\b/)
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]
    return mk(y, +m[2], +m[1], +m[1] <= 12 && +m[2] <= 12 && m[1] !== m[2])
  }
  m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})\.?[\s-,]+(\d{2,4})\b/)
  if (m && MONTHS[m[2].toLowerCase()]) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]
    return mk(y, MONTHS[m[2].toLowerCase()], +m[1], false)
  }
  m = s.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/)
  if (m && MONTHS[m[1].toLowerCase()]) return mk(+m[3], MONTHS[m[1].toLowerCase()], +m[2], false)
  if (fallbackYear) {
    m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})\b/)
    if (m && MONTHS[m[2].toLowerCase()]) return mk(fallbackYear, MONTHS[m[2].toLowerCase()], +m[1], false)
  }
  return null
}

function mk(y: number, mo: number, d: number, ambiguous: boolean): ParsedDate | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCDate() !== d) return null
  return { iso: dt.toISOString().slice(0, 10), ambiguous }
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function b64(buf: ArrayBuffer): string {
  const a = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000))
  return btoa(s)
}
