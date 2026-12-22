/* MMC Group Brief — reader + admin client. Vanilla JS, no external dependencies.
   All report content is escaped before insertion; links are restricted to http(s). */
'use strict'

// ------------------------------------------------------------ utilities
const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '')
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS_MS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogos', 'Sep', 'Okt', 'Nov', 'Dis']
const DOW_MS = ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu']
const isBM = () => typeof S !== 'undefined' && S.lang === 'ms'
const MONTHS = new Proxy([], { get: (_, k) => (isBM() ? MONTHS_MS : MONTHS_EN)[k] })
const DOW = new Proxy([], { get: (_, k) => (isBM() ? DOW_MS : DOW_EN)[k] })
const d0 = (iso) => new Date(iso + 'T00:00:00Z')
const fmtDate = (iso, opt = {}) => {
  if (!iso) return ''
  const d = d0(iso.slice(0, 10))
  if (isNaN(d)) return iso
  return `${opt.dow ? DOW[d.getUTCDay()] + ', ' : ''}${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${opt.noYear ? '' : ' ' + d.getUTCFullYear()}`
}
const fmtShort = (iso) => fmtDate(iso, { noYear: true })
// Stored times are UTC; readers are in Malaysia (UTC+8, no daylight saving).
const fmtTs = (ts) => {
  if (!ts) return ''
  const d = new Date(ts.replace(' ', 'T') + (/[zZ+]/.test(ts.slice(10)) ? '' : 'Z'))
  if (isNaN(d)) return ts
  const k = new Date(d.getTime() + 8 * 3600_000).toISOString()
  return `${fmtDate(k.slice(0, 10))}, ${k.slice(11, 16)} MYT`
}
const plural = (n, w, p) => `${n} ${n === 1 ? w : p || w + 's'}`
const isLicensed = (u) => /isentia\.(asia|com)/i.test(u || '')
const LANG = { en: 'EN', ms: 'BM', zh: '中文', ta: 'TA' }

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { 'x-requested-with': 'mmcb' } }
  if (opts.body instanceof FormData) init.body = opts.body
  else if (opts.body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(opts.body) }
  const r = await fetch(path, init)
  if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent('/'); throw new Error('Signed out') }
  const j = await r.json().catch(() => ({ ok: false, error: 'Unexpected response' }))
  if (!r.ok && !opts.allowError) { const e = new Error(j.error || `Request failed (${r.status})`); e.data = j; e.status = r.status; throw e }
  return Object.assign(j, { _status: r.status })
}
function toast(msg, ms = 3200) {
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg
  document.body.appendChild(t); setTimeout(() => t.remove(), ms)
}
function track(action, detail = '', extra = {}) {
  api('/api/track', { method: 'POST', body: { action, detail, report_type: S.product, edition_id: S.editionId, ...extra }, allowError: true }).catch(() => {})
}
function closePops() { $$('.pop').forEach((p) => p.remove()) }
document.addEventListener('click', (e) => { if (!e.target.closest('.pop') && !e.target.closest('[data-pop]')) closePops() })
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePops(); $$('.modal-back').forEach((m) => m.remove()) } })
function popover(anchor, html) {
  closePops()
  const p = document.createElement('div'); p.className = 'pop'; p.innerHTML = html
  document.body.appendChild(p)
  const r = anchor.getBoundingClientRect()
  const left = Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - p.offsetWidth - 8)
  p.style.left = Math.max(8, left) + 'px'; p.style.top = window.scrollY + r.bottom + 6 + 'px'
  return p
}
function modal(html) {
  const back = document.createElement('div'); back.className = 'modal-back'
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`
  back.addEventListener('click', (e) => { if (e.target === back) back.remove() })
  document.body.appendChild(back)
  return back
}
// Tooltip for chart marks: elements with data-tip.
const tipEl = () => $('#tip')
document.addEventListener('pointerover', (e) => {
  const t = e.target.closest('[data-tip]'); if (!t) return
  const el = tipEl(); el.innerHTML = t.getAttribute('data-tip'); el.classList.remove('hidden')
})
document.addEventListener('pointermove', (e) => {
  const el = tipEl(); if (el.classList.contains('hidden')) return
  el.style.left = Math.min(e.clientX + 14, window.innerWidth - el.offsetWidth - 8) + 'px'; el.style.top = e.clientY + 14 + 'px'
})
document.addEventListener('pointerout', (e) => { if (e.target.closest('[data-tip]')) tipEl().classList.add('hidden') })

// --------------------------------------------------------------- state
const S = {
  me: null, boot: null, product: 'daily', editionId: null, tab: 'summary', group: 'all', company: '', mode: 'cards',
  cache: {}, companies: {}, adminTab: 'editions', lang: (() => { try { return localStorage.getItem('mmcb-lang') === 'ms' ? 'ms' : 'en' } catch { return 'en' } })(), tr: {},
}
// ------------------------------------------------------------ language (EN / BM)
// Interface wording in Bahasa Melayu; report text comes from the edition's own BM version.
const BM = {
  'Executive Summary': 'Ringkasan Eksekutif', 'Full Report': 'Laporan Penuh', 'Ask': 'Tanya', 'Trends': 'Trend', 'Macro Indicators': 'Penunjuk Makro', 'Search Archive': 'Cari Arkib', 'Watchlist': 'Senarai Pantau', 'Admin': 'Admin',
  'Daily Brief': 'Ringkasan Harian', 'Weekly Brief': 'Ringkasan Mingguan', 'Sign out': 'Log keluar', 'Signed in as': 'Log masuk sebagai', 'Guide': 'Panduan',
  'Published': 'Diterbitkan', 'Share ▾': 'Kongsi ▾', 'Export ▾': 'Eksport ▾', '+ Add news': '+ Tambah berita', '+ Add news ▾': '+ Tambah berita ▾', 'Isentia alert': 'Amaran Isentia', 'Upload the Isentia daily alert email (.eml)': 'Muat naik e-mel amaran harian Isentia (.eml)', 'Source': 'Sumber', 'Search for this article': 'Cari artikel ini', 'No link was supplied with this item, so this searches for it': 'Tiada pautan dibekalkan untuk berita ini, jadi ini mencarinya', 'Edit highlight': 'Sunting serlahan', 'Your highlight': 'Serlahan anda', 'Highlighted by': 'Diserlahkan oleh', 'Colour': 'Warna', 'Your comment (optional, private)': 'Komen anda (pilihan, peribadi)', 'Why this matters to you…': 'Mengapa ini penting kepada anda…', 'Save': 'Simpan', 'Delete highlight': 'Padam serlahan', 'Delete this highlight?': 'Padam serlahan ini?', 'Highlight saved.': 'Serlahan disimpan.', 'Highlight deleted.': 'Serlahan dipadam.', 'Your highlight — click to edit or delete': 'Serlahan anda — klik untuk sunting atau padam', 'Edit': 'Sunting', 'Open': 'Buka', 'Delete': 'Padam', 'One story': 'Satu berita', 'GSC report': 'Laporan GSC', 'Link, PDF, screenshot or pasted text': 'Pautan, PDF, tangkapan skrin atau teks', 'Paste text or email, or upload .eml, HTML or PDF': 'Tampal teks atau e-mel, atau muat naik .eml, HTML atau PDF', 'Coverage': 'Liputan',
  'Combined news: <b>supplied by GSC</b> and <b>wider news</b>': 'Berita gabungan: <b>dibekalkan oleh GSC</b> dan <b>berita lain</b>',
  'All Groups': 'Semua Kumpulan', 'MMC Group': 'Kumpulan MMC', 'Albukhary Group': 'Kumpulan Albukhary', 'All companies': 'Semua syarikat', 'Cards': 'Kad', 'Table': 'Jadual', 'Wording': 'Teks asal',
  'Daily Brief · MMC Group Media Monitoring': 'Ringkasan Harian · Pemantauan Media Kumpulan MMC',
  'Combined news for MMC Group and the Albukhary Group: news supplied by GSC and wider news.': 'Berita gabungan untuk Kumpulan MMC dan Kumpulan Albukhary: berita yang dibekalkan oleh GSC dan berita lain.',
  'GSC key highlights': 'Sorotan utama GSC', 'in current filter': 'dalam tapisan semasa', 'MMC Group stories': 'Berita Kumpulan MMC', 'Albukhary Group stories': 'Berita Kumpulan Albukhary',
  'wider news': 'berita lain', 'Media records': 'Rekod media', 'unique stories': 'berita unik', 'Wider news': 'Berita lain', 'sorted into the sections below': 'disusun dalam bahagian di bawah',
  'New stories': 'Berita baharu', 'continuing': 'berterusan', 'no earlier edition': 'tiada edisi terdahulu',
  'Daily Executive Highlights': 'Sorotan Eksekutif Harian', 'What has changed since the previous edition': 'Apa yang berubah sejak edisi sebelumnya', 'What Has Changed Since the Previous Edition': 'Apa yang Berubah Sejak Edisi Sebelumnya',
  'No highlights in this filter.': 'Tiada sorotan dalam tapisan ini.', 'Company not tagged': 'Syarikat tidak ditanda',
  'Overall Key Takeaways': 'Rumusan Utama', 'as supplied by GSC': 'seperti dibekalkan oleh GSC', 'Wider News': 'Berita Lain',
  'A. MMC Group': 'A. Kumpulan MMC', 'Other key highlights': 'Sorotan utama lain', 'B. DRB-HICOM Group': 'B. Kumpulan DRB-HICOM', 'C. Tradewinds Group': 'C. Kumpulan Tradewinds', 'D. Other Albukhary Group': 'D. Kumpulan Albukhary Lain', 'Market, Policy & Other News': 'Pasaran, Dasar & Berita Lain',
  'Brief': 'Ringkasan', 'Insight': 'Analisis', 'Original article': 'Artikel asal', 'Article file ↗': 'Fail artikel ↗', 'Article': 'Artikel', 'What happened': 'Apa yang berlaku', 'Impact': 'Kesan', 'Relevant to:': 'Berkaitan dengan:', 'Source:': 'Sumber:', 'Original headline:': 'Tajuk asal:',
  'Related previous coverage': 'Liputan berkaitan sebelum ini', 'Link not supplied': 'Pautan tidak dibekalkan', 'Market & policy': 'Pasaran & dasar',
  'Key Highlights — MMC Group': 'Sorotan Utama — Kumpulan MMC', 'Other Key Highlights': 'Sorotan Utama Lain', 'MMC Group Company Media Coverage': 'Liputan Media Syarikat Kumpulan MMC',
  'Key Highlights — DRB-HICOM Group': 'Sorotan Utama — Kumpulan DRB-HICOM', 'Key Highlights — Tradewinds Group': 'Sorotan Utama — Kumpulan Tradewinds', 'Other Albukhary Group Media Coverage': 'Liputan Media Kumpulan Albukhary Lain',
  'Front-Page Business News Highlights': 'Sorotan Berita Perniagaan Muka Depan', 'Signals and watch items': 'Isyarat dan perkara untuk dipantau',
  'Date': 'Tarikh', 'Headline': 'Tajuk', 'Company': 'Syarikat', 'Media title': 'Media', 'Attachment': 'Lampiran', 'View': 'Lihat', 'Not supplied': 'Tidak dibekalkan', 'No front-page records.': 'Tiada rekod muka depan.',
  'No records in this filter.': 'Tiada rekod dalam tapisan ini.', 'No highlights in this section for the current filter.': 'Tiada sorotan dalam bahagian ini bagi tapisan semasa.', 'same story': 'berita yang sama', 'sources · related coverage': 'sumber · liputan berkaitan',
  'Relevant to': 'Berkaitan dengan', 'Source': 'Sumber', 'All': 'Semua',
  'Ports & Logistics': 'Pelabuhan & Logistik', 'Energy & Utilities': 'Tenaga & Utiliti', 'Engineering & Construction': 'Kejuruteraan & Pembinaan', 'Aviation': 'Penerbangan', 'Property': 'Hartanah', 'Automotive': 'Automotif',
  'Agribusiness & Food Security': 'Agroperniagaan & Keselamatan Makanan', 'Financial Services': 'Perkhidmatan Kewangan', 'Media & Technology': 'Media & Teknologi', 'Market & Policy': 'Pasaran & Dasar',
  'Check the original source before relying on any item.': 'Semak sumber asal sebelum bergantung pada mana-mana berita.',
  'No earlier edition is available to compare with.': 'Tiada edisi terdahulu untuk dibandingkan.', 'NEW': 'BAHARU', 'CONTINUING': 'BERTERUSAN', 'untagged': 'tidak ditanda',
  '📝 Add note': '📝 Tambah nota', '💬 Feedback': '💬 Maklum balas', '🖍 Highlight': '🖍 Serlahkan', 'My notes': 'Nota saya', "Everyone's": 'Semua orang',
  'Select any text in the Brief, then pick a colour.': 'Pilih mana-mana teks dalam Ringkasan, kemudian pilih warna.',
  '🔊 Listen': '🔊 Dengar',
  'Ports & Marine Logistics': 'Pelabuhan & Logistik Marin', 'Postal, Courier & Logistics Services': 'Perkhidmatan Pos, Kurier & Logistik', 'Engineering, Construction & Infrastructure': 'Kejuruteraan, Pembinaan & Infrastruktur',
  'Real Estate, Property & Hospitality': 'Hartanah & Hospitaliti', 'Aviation Infrastructure': 'Infrastruktur Penerbangan', 'Energy & Power Generation': 'Tenaga & Penjanaan Kuasa', 'Food Security & Agro-Business': 'Keselamatan Makanan & Agroperniagaan',
  'Automotive Manufacturing & Distribution': 'Pembuatan & Pengedaran Automotif', 'Media & Broadcasting': 'Media & Penyiaran',
}
const T = (en) => (S.lang === 'ms' && BM[en]) || en
const trOf = () => (S.lang === 'ms' && S.product === 'daily' && S.tr[S.editionId]) || null
const hx = (h, f) => trOf()?.items['h:' + h.id]?.[f] || h[f]
const wx = (it, f) => trOf()?.items['w:' + it.id]?.[f] || it[f]
const tkx = (tk, i) => trOf()?.items['t:' + i]?.text || tk
// Archived for now (the user's decision, 22 Dec 2026): hidden from readers and from Admin; data is kept.
const ARCHIVED_TABS = new Set(['indicators'])
const TABS_ALL = [
  ['summary', 'Executive Summary'], ['report', 'Full Report'], ['ask', 'Ask'], ['trends', 'Trends'],
  ['indicators', 'Macro Indicators'], ['archive', 'Search Archive'], ['watchlist', 'Watchlist', 'weekly'], ['admin', 'Admin', 'staff'],
]
const TABS = TABS_ALL.filter((t) => !ARCHIVED_TABS.has(t[0]))
const GROUP_LABEL_EN = { mmc: 'A. MMC Group', other: 'Other key highlights', drb_hicom: 'B. DRB-HICOM Group', tradewinds: 'C. Tradewinds Group', albukhary: 'D. Other Albukhary Group', market: 'Market, Policy & Other News' }
const GROUP_LABEL = new Proxy({}, { get: (_, k) => T(GROUP_LABEL_EN[k]) })
const SECTION_ORDER = ['mmc', 'other', 'drb_hicom', 'tradewinds', 'albukhary', 'market']
const GROUP_ORDER = ['mmc', 'other', 'drb_hicom', 'tradewinds']
const isStaff = () => S.me && S.me.permissions.includes('admin_area')
const can = (p) => S.me && S.me.permissions.includes(p)
const editions = (type) => S.boot.editions.filter((e) => e.type === type).sort((a, b) => b.edition_date.localeCompare(a.edition_date))
const companyName = (id) => S.companies[id]?.name || id
const wsOfCompany = (id) => S.companies[id]?.group || ''
function companyAndChildren(id) {
  const set = new Set([id]); let grew = true
  while (grew) { grew = false; for (const c of Object.values(S.companies)) if (c.parent && set.has(c.parent) && !set.has(c.id)) { set.add(c.id); grew = true } }
  return set
}

// -------------------------------------------------------------- routing
function parseHash() {
  const [, type, id, tab] = (location.hash || '').replace(/^#/, '').split('/')
  return { type: type === 'weekly' || type === 'daily' ? type : null, id: id || null, tab: tab || null }
}
function setHash(replace) {
  const h = `#/${S.product}/${S.editionId || ''}/${S.tab}`
  if (location.hash !== h) { replace ? history.replaceState(null, '', h) : history.pushState(null, '', h) }
}
function defaultEdition(type) {
  const list = editions(type)
  return (list.find((e) => !e.placeholder) || list[0] || {}).id || null
}
async function route(replace) {
  if (!S.me || !S.boot) return
  const h = parseHash()
  const allowed = S.me.report_types
  S.product = h.type && allowed.includes(h.type) ? h.type : allowed.includes(S.product) ? S.product : allowed[0]
  const list = editions(S.product)
  S.editionId = h.id && list.some((e) => e.id === h.id) ? h.id : defaultEdition(S.product)
  const tabOk = (t) => TABS.some(([id, , only]) => id === t && (!only || only === S.product || (only === 'staff' && isStaff())))
  S.tab = h.tab && tabOk(h.tab) ? h.tab : tabOk(S.tab) ? S.tab : 'summary'
  setHash(replace !== false)
  await render()
}
window.addEventListener('popstate', () => route(true))
function go(patch) { Object.assign(S, patch); setHash(false); render() }

// ------------------------------------------------------------- loading
async function loadEdition(id) {
  if (!id) return null
  if (!S.cache[id]) S.cache[id] = await api(`/api/edition/${encodeURIComponent(id)}`)
  return S.cache[id]
}

async function boot() {
  const [me, b] = await Promise.all([api('/api/me'), api('/api/bootstrap')])
  S.me = me; S.boot = b
  S.companies = Object.fromEntries(b.companies.map((c) => [c.id, c]))
  $('#userName').textContent = me.name
  $$('#productSwitch button').forEach((btn) => {
    if (!me.report_types.includes(btn.dataset.product)) btn.classList.add('hidden')
    btn.addEventListener('click', () => { if (S.product !== btn.dataset.product) { S.cache.trends = null; go({ product: btn.dataset.product, editionId: defaultEdition(btn.dataset.product), tab: ['watchlist'].includes(S.tab) ? 'summary' : S.tab }) } })
  })
  if (me.report_types.length < 2) $('#productSwitch').classList.add('hidden')
  $('#logoutBtn').addEventListener('click', async () => { await api('/api/logout', { method: 'POST', allowError: true }); location.href = '/login' })
  $('#themeBtn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try { localStorage.setItem('mmcb-theme', next) } catch (e) {}
  })
  $('#guideBtn').addEventListener('click', (e) => openGuideMenu(e.currentTarget))
  $$('#langSwitch [data-lang]').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)))
  applyChrome()
  const notice = new URLSearchParams(location.search).get('notice')
  if (notice) { toast(notice === 'share_expired' ? 'That shared link has expired. Showing the latest edition.' : 'That shared edition is not available to your access code.'); history.replaceState(null, '', '/' + location.hash) }
  await route(true)
  maybeAutoTour()
}

// --------------------------------------------------------------- render
let lastOpened = ''
async function render() {
  $$('#productSwitch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.product === S.product)))
  renderTabs()
  const view = $('#view')
  let ed = null
  try { ed = S.editionId ? await loadEdition(S.editionId) : null } catch (e) { view.innerHTML = `<div class="banner banner-err">${esc(e.message)}</div>` }
  renderEditionBar(ed)
  if (S.lang === 'ms' && S.product === 'daily' && ed?.view && ed.meta.published_at && !S.tr[S.editionId]) loadTranslation(S.editionId)
  if (ed && lastOpened !== S.editionId) { lastOpened = S.editionId; track('open_edition') }
  track('view_tab', S.tab)
  if (ARCHIVED_TABS.has(S.tab)) S.tab = 'summary'
  const fn = { summary: renderSummary, report: renderReport, ask: renderAsk, trends: renderTrends, indicators: renderIndicators, archive: renderArchive, watchlist: renderWatchlist, admin: renderAdmin }[S.tab]
  try { await fn(view, ed) } catch (e) { console.error(e); view.innerHTML = `<div class="banner banner-err">Could not display this view: ${esc(e.message)}</div>` }
  notesLayer(view, ed).catch((e) => console.error(e))
}

function renderTabs() {
  $('#tabs').innerHTML = TABS.filter(([, , only]) => !only || only === S.product || (only === 'staff' && isStaff()))
    .map(([id, label]) => `<button class="tab" role="tab" aria-selected="${S.tab === id}" data-tab="${id}">${T(label)}</button>`).join('')
  $$('#tabs .tab').forEach((b) => b.addEventListener('click', () => go({ tab: b.dataset.tab })))
}

function statusChips(m) {
  const out = []
  if (m.placeholder) out.push('<span class="chip chip-demo">Placeholder — awaiting GSC report</span>')
  else if (m.is_demo) out.push(`<span class="chip chip-demo">${m.type === 'weekly' ? 'Representative edition' : 'Demo content'}</span>`)
  else out.push(`<span class="chip chip-ok">${T('Published')}</span>`)
  return out.join('')
}

function renderEditionBar(ed) {
  const bar = $('#editionBar')
  const list = editions(S.product)
  const m = ed?.meta
  if (!list.length) { bar.innerHTML = `<span class="muted small">No ${S.product} editions are available to you yet.</span>`; return }
  const idx = list.findIndex((e) => e.id === S.editionId)
  const older = list[idx + 1], newer = list[idx - 1]
  let nav
  if (S.product === 'daily') {
    nav = `<div class="ed-nav">
      <button class="btn btn-icon" id="edPrev" ${older ? '' : 'disabled'} aria-label="Previous edition" title="${older ? esc(fmtDate(older.edition_date, { dow: true })) : ''}">‹</button>
      <button class="ed-date" id="edCal" data-pop aria-haspopup="dialog" aria-label="Choose edition date">📅 ${m ? esc(fmtDate(m.edition_date, { dow: true })) : '—'}</button>
      <button class="btn btn-icon" id="edNext" ${newer ? '' : 'disabled'} aria-label="Next edition" title="${newer ? esc(fmtDate(newer.edition_date, { dow: true })) : ''}">›</button></div>`
  } else {
    nav = `<label class="sr-only" for="edSel">Week</label><select class="input" id="edSel">${list.map((e) => `<option value="${esc(e.id)}" ${e.id === S.editionId ? 'selected' : ''}>Week ${+e.id.split('-')[2]}, ${e.id.split('-')[1]} · ${esc(fmtShort(e.period_start))} – ${esc(fmtDate(e.period_end))}</option>`).join('')}</select>`
  }
  bar.innerHTML = `${nav}
    ${m ? `<div class="row">${statusChips(m)}</div>
    <div class="ed-meta"><span>${m.type === 'daily' ? T('Combined news: <b>supplied by GSC</b> and <b>wider news</b>') : `Prepared by <b>${esc(m.owner)}</b>`}</span>
      ${m.period_start ? `<span>${T('Coverage')} <b>${esc(fmtShort(m.period_start))} – ${esc(fmtDate(m.period_end))}</b></span>` : ''}
      ${m.published_at ? `<span class="hide-sm">${S.lang === 'ms' ? 'Diterbitkan' : 'Published'} <b>${esc(fmtTs(m.published_at))}</b></span>` : ''}</div>` : ''}
    <span class="spacer"></span>
    ${m && m.type === 'daily' && can('daily_edit') ? `<button class="btn btn-sm btn-primary no-print" id="addNewsBtn" data-pop>${T('+ Add news ▾')}</button>` : ''}
    ${m && !m.placeholder ? `<div class="row no-print">${m.type === 'daily' ? `<button class="btn btn-sm btn-listen" id="listenBtn" aria-label="Read this Brief to me">${T('🔊 Listen')}</button>` : ''}<button class="btn btn-sm" id="shareBtn" data-pop>${T('Share ▾')}</button><button class="btn btn-sm" id="exportBtn" data-pop>${T('Export ▾')}</button></div>` : ''}`
  $('#listenBtn')?.addEventListener('click', () => startListen(m))
  $('#edPrev')?.addEventListener('click', () => go({ editionId: older.id }))
  $('#edNext')?.addEventListener('click', () => go({ editionId: newer.id }))
  $('#edSel')?.addEventListener('change', (e) => go({ editionId: e.target.value }))
  $('#edCal')?.addEventListener('click', (e) => openCalendar(e.currentTarget, m ? m.edition_date : list[0].edition_date))
  $('#shareBtn')?.addEventListener('click', (e) => openShare(e.currentTarget, m))
  $('#addNewsBtn')?.addEventListener('click', (e) => openAddMenu(e.currentTarget, m))
  $('#exportBtn')?.addEventListener('click', (e) => openExport(e.currentTarget, m))
}

function openCalendar(anchor, iso) {
  const list = editions('daily')
  const byDate = Object.fromEntries(list.map((e) => [e.edition_date, e]))
  let cur = d0(iso)
  const draw = () => {
    const y = cur.getUTCFullYear(), mo = cur.getUTCMonth()
    const first = new Date(Date.UTC(y, mo, 1)), days = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate()
    const lead = (first.getUTCDay() + 6) % 7
    let cells = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => `<div class="dow">${d}</div>`).join('')
    for (let i = 0; i < lead; i++) cells += '<div></div>'
    for (let d = 1; d <= days; d++) {
      const k = `${y}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      const e = byDate[k]
      cells += `<button type="button" ${e ? `data-id="${esc(e.id)}"` : 'disabled'} class="${e ? 'has' : ''} ${e?.placeholder ? 'ph' : ''} ${e?.id === S.editionId ? 'sel' : ''}" aria-label="${fmtDate(k, { dow: true })}${e ? (e.placeholder ? ' — placeholder' : ' — edition available') : ' — no edition'}">${d}</button>`
    }
    pop.innerHTML = `<div class="cal"><div class="cal-head"><button class="btn btn-sm btn-ghost" data-m="-1" aria-label="Previous month">‹</button><span>${MONTHS[mo]} ${y}</span><button class="btn btn-sm btn-ghost" data-m="1" aria-label="Next month">›</button></div>
      <div class="cal-grid">${cells}</div><p class="tiny muted" style="margin:.5rem .2rem 0"><span class="dot dot-mmc"></span> edition &nbsp; <span class="dot" style="background:#f79009"></span> placeholder &nbsp; blank = no edition</p></div>`
    $$('[data-m]', pop).forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); cur = new Date(Date.UTC(y, mo + +b.dataset.m, 1)); draw() }))
    $$('[data-id]', pop).forEach((b) => b.addEventListener('click', () => { closePops(); go({ editionId: b.dataset.id }) }))
  }
  const pop = popover(anchor, '')
  draw()
}

function openShare(anchor, m) {
  const p = popover(anchor, `<div class="menu"><p class="tiny muted" style="margin:.2rem .5rem .4rem;max-width:240px">Shares a protected link. Recipients must sign in with their own access code; no report content or codes are included.</p>
    <button data-s="whatsapp">WhatsApp</button><button data-s="telegram">Telegram</button><button data-s="email">Email</button><button data-s="copy">Copy link</button></div>`)
  $$('[data-s]', p).forEach((b) => b.addEventListener('click', async () => {
    const r = await api('/api/share', { method: 'POST', body: { edition_id: m.id, view: S.tab === 'admin' ? 'summary' : S.tab } })
    const text = `MMC Group ${m.type === 'daily' ? 'Daily' : 'Weekly'} Brief — ${fmtDate(m.edition_date)} (sign-in required): ${r.url}`
    const how = b.dataset.s
    track('share', how)
    closePops()
    if (how === 'whatsapp') window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener')
    else if (how === 'telegram') window.open('https://t.me/share/url?url=' + encodeURIComponent(r.url) + '&text=' + encodeURIComponent(`MMC Group ${m.type === 'daily' ? 'Daily' : 'Weekly'} Brief — ${fmtDate(m.edition_date)} (sign-in required)`), '_blank', 'noopener')
    else if (how === 'email') location.href = 'mailto:?subject=' + encodeURIComponent(`MMC Group Brief — ${fmtDate(m.edition_date)}`) + '&body=' + encodeURIComponent(text)
    else { try { await navigator.clipboard.writeText(r.url); toast('Link copied — valid for 14 days, sign-in required.') } catch (e) { prompt('Copy this link', r.url) } }
  }))
}

function openAddMenu(anchor, m) {
  const p = popover(anchor, `<div class="menu">
    <button data-add="story"><b>${T('One story')}</b><br><span class="tiny muted">${T('Link, PDF, screenshot or pasted text')}</span></button>
    <button data-add="gsc"><b>${T('GSC report')}</b><br><span class="tiny muted">${T('Paste text or email, or upload .eml, HTML or PDF')}</span></button>
    <button data-add="isentia"><b>${T('Isentia alert')}</b><br><span class="tiny muted">${T('Upload the Isentia daily alert email (.eml)')}</span></button>
    <button data-add="wn"><b>${T('Wider news')}</b><br><span class="tiny muted">${T('Paste text or email, or upload .eml, HTML or PDF')}</span></button></div>`)
  $$('[data-add]', p).forEach((b) => b.addEventListener('click', () => {
    p.remove()
    if (b.dataset.add === 'story') return openAddNews(m.edition_date)
    S.adminTab = 'import'; S.importDate = m.edition_date; S.importFocus = b.dataset.add; go({ tab: 'admin' })
  }))
}
function openExport(anchor, m) {
  const p = popover(anchor, `<div class="menu">
    <a href="/api/export/${esc(m.id)}.docx?mode=summary" data-x="docx_summary">Word — ${m.type === 'daily' ? 'summary (key highlights)' : 'full brief'}</a>
    ${m.type === 'daily' ? `<a href="/api/export/${esc(m.id)}.docx?mode=full" data-x="docx_full">Word — full report with media tables</a>` : ''}
    <button data-x="print">Print / save as PDF</button></div>`)
  $$('[data-x]', p).forEach((b) => b.addEventListener('click', () => {
    track('export', b.dataset.x === 'print' ? 'print' : b.dataset.x)
    closePops()
    if (b.dataset.x === 'print') { if (S.tab !== 'report') go({ tab: 'report' }); setTimeout(() => window.print(), 600) }
  }))
}

// ------------------------------------------------------------- shared bits
function demoBanner(m) {
  if (!m) return ''
  if (m.placeholder) return `<div class="banner banner-demo"><b>Placeholder.</b>&nbsp;${esc(m.demo_note)}</div>`
  if (m.is_demo) return `<div class="banner banner-demo"><span>⚠</span><span><b>${m.type === 'weekly' ? 'Representative edition.' : 'Demonstration content.'}</b> ${esc(m.demo_note)}</span></div>`
  return ''
}
function filterBar(opts = {}) {
  const groups = [['all', T('All Groups')]].concat(S.me.workspaces.includes('mmc') ? [['mmc', T('MMC Group')]] : []).concat(S.me.workspaces.includes('albukhary') ? [['albukhary', T('Albukhary Group')]] : [])
  const comps = Object.values(S.companies).filter((c) => S.group === 'all' || c.group === S.group)
  const opt = (g, label) => { const cs = comps.filter((c) => c.group === g); return cs.length ? `<optgroup label="${label}">${cs.map((c) => `<option value="${esc(c.id)}" ${S.company === c.id ? 'selected' : ''}>${esc(c.name)}${c.confirmed ? '' : ' (to confirm)'}</option>`).join('')}</optgroup>` : '' }
  return `<div class="filterbar no-print">
    ${groups.length > 2 ? `<div class="seg" role="group" aria-label="Group filter">${groups.map(([g, l]) => `<button type="button" data-g="${g}" aria-pressed="${S.group === g}">${g !== 'all' ? `<span class="dot dot-${g === 'mmc' ? 'mmc' : 'ab'}"></span>` : ''}${l}</button>`).join('')}</div>` : ''}
    <label class="sr-only" for="coSel">Company</label>
    <select class="input" id="coSel"><option value="">${T('All companies')}</option>${opt('mmc', 'MMC Group')}${opt('albukhary', 'Albukhary Group')}</select>
    ${opts.modes ? `<span class="spacer"></span><div class="seg" role="group" aria-label="View mode">${[['cards', T('Cards')], ['table', T('Table')], ['wording', T('Wording')]].map(([k, l]) => `<button type="button" data-mode="${k}" aria-pressed="${S.mode === k}">${l}</button>`).join('')}</div>` : ''}
  </div>`
}
function wireFilterBar(root) {
  $$('[data-g]', root).forEach((b) => b.addEventListener('click', () => { S.group = b.dataset.g; if (S.company && S.group !== 'all' && wsOfCompany(S.company) !== S.group) S.company = ''; track('filter_group', S.group); render() }))
  $('#coSel', root)?.addEventListener('change', (e) => { S.company = e.target.value; if (S.company) track('filter_company', S.company); render() })
  $$('[data-mode]', root).forEach((b) => b.addEventListener('click', () => { S.mode = b.dataset.mode; track('view_mode', S.mode); render() }))
}
// No link supplied: a clearly labelled web search for the headline at its publisher.
function searchLink(headline, publisher) {
  const q = encodeURIComponent(`"${headline}"${publisher ? ' ' + publisher : ''}`)
  return `<a href="https://www.google.com/search?q=${q}" target="_blank" rel="noopener noreferrer" title="${esc(T('No link was supplied with this item, so this searches for it'))}">${T('Search for this article')} ↗</a>`
}
// Search Archive: the source name opens the article; with no link, a labelled search for it.
function archiveSource(h) {
  const name = String(h.source || '').replace(/\s+—\s+wider news$/i, '').trim()
  const u = safeUrl(h.url)
  if (u) return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(name || wnHost(u) || T('Original article'))} ↗</a>${isLicensed(u) ? ' <span class="chip chip-grey" title="Licensed media service: a subscription may be needed and links can expire">Isentia</span>' : ''}`
  if (h.title === 'Watchlist' || !h.title) return esc(name)
  return `${esc(name)}${name ? '<br>' : ''}${searchLink(h.title, name.split('·')[0].replace(/,.*$/, '').trim())}`
}
function linkOut(url, label = 'Original article') {
  const u = safeUrl(url)
  if (!u) return `<span class="muted">${T('Link not supplied')}</span>`
  return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(T(label))} ↗</a>${isLicensed(u) ? ' <span class="chip chip-grey" title="Licensed media service: a subscription may be needed and links can expire">Isentia · licensed</span>' : ''}`
}
function companyChips(ids, label) {
  if (!ids?.length) return label ? `<span class="chip chip-grey">${esc(label)}</span>` : '<span class="chip chip-grey">Company not tagged</span>'
  return ids.map((id) => `<span class="chip ${wsOfCompany(id) === 'albukhary' ? 'chip-ab' : 'chip-mmc'}">${esc(companyName(id))}</span>`).join('')
}
function sectionTitle(n, title, extra = '') {
  return `<div class="section-title"><span class="num">${n}</span><h2>${esc(title)}</h2>${extra}<span class="line"></span></div>`
}
function scrollToAnchor(id) {
  setTimeout(() => { const el = document.getElementById(id); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1700) } }, 80)
}
function placeholderView(m) {
  return `${demoBanner(m)}<div class="empty" style="margin-top:1rem"><h3>No published content for ${esc(fmtDate(m.edition_date, { dow: true }))}</h3>
    <p>This edition is shown for navigation only. It is not a zero-news day: content appears once GSC approves and publishes the report.</p>
    ${can('daily_edit') ? '<button class="btn btn-primary" id="goImport">Import this report</button>' : ''}</div>`
}

// ================================================================= DAILY
function hlVisible(h) {
  const ws = h.group === 'mmc' ? 'mmc' : h.group === 'other' ? (h.company_ids.map(wsOfCompany).find(Boolean) || 'mmc') : 'albukhary'
  if (S.group !== 'all' && ws !== S.group) return false
  if (S.company) { const set = companyAndChildren(S.company); if (!h.company_ids.some((c) => set.has(c))) return false }
  return true
}
function rowVisible(r, table) {
  const ws = table === 'mmc_table' ? 'mmc' : 'albukhary'
  if (S.group !== 'all' && ws !== S.group) return false
  if (S.company) { const set = companyAndChildren(S.company); if (!(r.company_ids || [r.company_id]).some((c) => set.has(c))) return false }
  return true
}
function sortedHighlights(v) {
  return v.data.highlights.filter(hlVisible).sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group))
}
function storyCard(h, v, opts = {}) {
  const ab = h.group === 'drb_hicom' || h.group === 'tradewinds' || (h.group === 'other' && h.company_ids.some((c) => wsOfCompany(c) === 'albukhary'))
  const rel = v.related[h.id] || []
  const u = safeUrl(h.url)
  return `<article class="story ${ab ? 'ab' : ''}" id="hl-${esc(h.id)}">
    <div class="story-top">${companyChips(h.company_ids, h.source_company_label)}${h.lang && h.lang !== 'en' ? `<span class="lang" title="Original-language headline preserved">${LANG[h.lang] || esc(h.lang)}</span>` : ''}${opts.groupChip ? `<span class="chip chip-grey">${esc(GROUP_LABEL[h.group])}</span>` : ''}</div>
    <h3>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(hx(h, 'headline'))}</a>` : esc(hx(h, 'headline'))}</h3>
    ${hx(h, 'headline') !== h.headline ? `<p class="tiny muted orig-h">${T('Original headline:')} ${esc(h.headline)}</p>` : ''}
    ${h.brief ? `<p><span class="lbl">${T('Brief')}</span> ${esc(hx(h, 'brief'))}</p>` : ''}
    ${!h.insight ? '' : opts.compact ? `<details class="related"><summary>${T('Insight')}</summary><div class="insight">${esc(hx(h, 'insight'))}</div></details>` : `<div class="insight"><span class="lbl">${T('Insight')}</span> ${esc(hx(h, 'insight'))}</div>`}
    <div class="story-meta">${h.publisher ? `<span>${esc(h.publisher)}</span>` : ''}${h.article_date ? `<span>${esc(fmtDate(h.article_date))}</span>` : ''}${safeUrl(h.url) ? linkOut(h.url) : h.source_attachment ? '' : searchLink(h.headline, h.publisher)}${h.source_attachment ? `<a href="/api/attachments/${esc(h.source_attachment)}" target="_blank" rel="noopener">${T('Article file ↗')}</a>` : ''}</div>
    ${rel.length ? `<details class="related"><summary>${T('Related previous coverage')} (${rel.length})</summary><ul>${rel.map((r) => `<li><a href="#/daily/${esc(r.edition_id)}/report">${esc(fmtShort(r.edition_date))} edition</a> — ${esc(r.headline)}${r.media ? ` <span class="muted">(${esc(r.media)})</span>` : ''}</li>`).join('')}</ul></details>` : ''}
  </article>`
}
// Closed by default: the title shows the counts, a click opens the list.
function changesCount(v) {
  const c = v.changes
  if (!c.previous) return ''
  const vis = changesVis()
  const n = c.new.filter(vis).length, k = c.continuing.filter(vis).length
  return [n ? `${n} ${S.lang === 'ms' ? 'baharu' : 'new'}` : '', k ? `${k} ${S.lang === 'ms' ? 'berterusan' : 'continuing'}` : ''].filter(Boolean).join(' · ')
}
function changesVis() { return (x) => (S.company ? companyAndChildren(S.company).has(x.company_id) : S.group === 'all' || wsOfCompany(x.company_id) === S.group || (!x.company_id && S.group === 'mmc')) }
// Printing shows the list in full.
window.addEventListener('beforeprint', () => document.querySelectorAll('details.chg-fold').forEach((d) => { d.open = true }))
function changesFold(v, head, cls = '') {
  const cnt = changesCount(v)
  return `<details class="chg-fold ${cls}"><summary>${head}<span class="chg-meta">${cnt ? `<span class="chg-count">${esc(cnt)}</span>` : ''}<span class="chg-tog" aria-hidden="true"></span></span></summary>${cls === 'chg-section' ? `<section class="panel">${changesPanel(v)}</section>` : changesPanel(v)}</details>`
}
function changesPanel(v) {
  const c = v.changes
  if (!c.previous) return `<p class="muted small">${T('No earlier edition is available to compare with.')}</p>`
  const vis = changesVis()
  const rows = [
    ...c.new.filter(vis).map((x) => `<div class="change-row"><span class="badge badge-new">${T('NEW')}</span><span>${esc(x.headline)} <span class="muted small">· ${esc(x.company_id ? companyName(x.company_id) : T('untagged'))}${x.records > 1 ? ` · ${x.records} sources` : ''}</span></span></div>`),
    ...c.continuing.filter(vis).map((x) => `<div class="change-row"><span class="badge badge-cont">${T('CONTINUING')}</span><span>${esc(x.headline)} <span class="muted small">· ${esc(x.company_id ? companyName(x.company_id) : T('untagged'))} · ${x.records} source${x.records > 1 ? 's' : ''} today, ${x.previous_records} previously</span></span></div>`),
  ]
  const gone = c.not_repeated.filter(vis)
  return `<p class="small muted" style="margin:0 0 .4rem">${S.lang === 'ms' ? `Berbanding edisi <a href="#/daily/${esc(c.previous.id)}/summary">${esc(fmtDate(c.previous.edition_date, { dow: true }))}</a>. Bilangan liputan ialah jumlah media, bukan ukuran prestasi perniagaan.` : `Compared with the <a href="#/daily/${esc(c.previous.id)}/summary">${esc(fmtDate(c.previous.edition_date, { dow: true }))}</a> edition. Coverage counts are media volume, not a measure of business performance.`}</p>
    ${rows.join('') || '<p class="muted small">No stories in this filter.</p>'}
    ${gone.length ? `<details class="related"><summary>${gone.length} earlier ${gone.length === 1 ? 'story' : 'stories'} not repeated today</summary><ul>${gone.map((g) => `<li>${esc(g.headline)}</li>`).join('')}</ul></details>` : ''}`
}
function dailyKpis(v) {
  const d = v.data, st = v.stats
  const hs = d.highlights.filter(hlVisible)
  const mmc = hs.filter((h) => h.group === 'mmc' || (h.group === 'other' && !h.company_ids.some((c) => wsOfCompany(c) === 'albukhary'))).length
  const supplied = d.tables_supplied !== false
  const wnI = digestItems(d), wnMmc = wnI.filter((it) => wnGroup(it) === 'mmc').length, wnAb = wnI.filter((it) => ['drb_hicom', 'tradewinds', 'albukhary'].includes(wnGroup(it))).length
  return `<div class="kpis">
    <div class="kpi"><div class="v">${hs.length}</div><div class="l">${T('GSC key highlights')}</div><div class="s">${T('in current filter')}</div></div>
    <div class="kpi"><div class="v"><span class="dot dot-mmc"></span> ${mmc + wnMmc}</div><div class="l">${T('MMC Group stories')}</div><div class="s">${mmc} GSC · ${wnMmc} ${T('wider news')}</div></div>
    <div class="kpi"><div class="v"><span class="dot dot-ab"></span> ${hs.length - mmc + wnAb}</div><div class="l">${T('Albukhary Group stories')}</div><div class="s">${hs.length - mmc} GSC · ${wnAb} ${T('wider news')}</div></div>
    ${supplied ? `<div class="kpi"><div class="v">${st.source_records}</div><div class="l">${T('Media records')}</div><div class="s">${st.unique_stories} ${T('unique stories')}</div></div>` : d.digest?.items?.length ? `<div class="kpi"><div class="v">${digestItems(d).length}</div><div class="l">${T('Wider news')}</div><div class="s">${T('sorted into the sections below')}</div></div>` : ''}
    <div class="kpi"><div class="v">${v.changes.previous ? st.new_stories : '—'}</div><div class="l">${T('New stories')}</div><div class="s">${v.changes.previous ? `${st.continuing_stories} ${T('continuing')}` : T('no earlier edition')}</div></div>
  </div>`
}

function renderDailySummary(view, ed) {
  const m = ed.meta, v = ed.view
  const hs = sortedHighlights(v)
  const wn = digestItems(v.data)
  const groups = SECTION_ORDER.map((g) => [g, hs.filter((h) => h.group === g), []]).filter(([, l]) => l.length)
  view.innerHTML = `${demoBanner(m)}
    <div class="hero"><div><div class="eyebrow">${T('Daily Brief · MMC Group Media Monitoring')}</div><h1>${esc(fmtDate(m.edition_date, { dow: true }))}</h1>
      <p>${T('Combined news for MMC Group and the Albukhary Group: news supplied by GSC and wider news.')}</p>${trNote()}</div></div>
    ${filterBar()}
    <div style="margin-top:1rem">${dailyKpis(v)}</div>
    <div class="grid g-side" style="margin-top:1rem">
      <section class="panel panel-navy"><h2>${T('Daily Executive Highlights')}</h2>
        ${hs.length ? `<ol class="hl-list">${hs.map((h, i) => `<li><span class="idx">${i + 1}</span><span><button class="linkish" data-jump="hl-${esc(h.id)}">${esc(hx(h, 'headline'))}</button><br><span class="small muted">${esc(h.company_ids.map(companyName).join(', ') || h.source_company_label || T('Company not tagged'))} · ${esc(GROUP_LABEL[h.group].replace(/^[A-D]\. /, ''))}</span></span></li>`).join('')}</ol>` : `<p class="muted">${T('No highlights in this filter.')}</p>`}
      </section>
      <section class="panel">${changesFold(v, `<h2>${T('What has changed since the previous edition')}</h2>`)}</section>
    </div>
    ${groups.map(([g, list, w]) => `<div class="section-title"><h2>${esc(GROUP_LABEL[g])}</h2><span class="chip ${g === 'mmc' ? 'chip-mmc' : g === 'other' || g === 'market' ? 'chip-grey' : 'chip-ab'}">${S.lang === 'ms' ? `${list.length + w.length} berita` : plural(list.length + w.length, 'story', 'stories')}</span><span class="line"></span></div>
      ${list.length ? `<div class="stories">${list.map((h) => storyCard(h, v, { compact: true })).join('')}</div>` : ''}
`).join('')}
    ${wn.length ? `<div class="section-title" id="sec-wn"><h2>${T('Wider News')}</h2><span class="chip chip-wn">${S.lang === 'ms' ? `${wn.length} berita` : plural(wn.length, 'item')}</span><span class="line"></span></div>${wnSection(v.data, { compact: true })}` : ''}
    ${v.data.takeaways?.length && S.group === 'all' && !S.company ? `<section class="panel" style="margin-top:1.2rem"><h2>${T('Overall Key Takeaways')} <span class="chip chip-grey">${T('as supplied by GSC')}</span></h2><ul class="takeaways">${v.data.takeaways.map((tk, i) => `<li>${esc(tkx(tk, i))}</li>`).join('')}</ul></section>` : ''}
`
  wireFilterBar(view)
  $$('[data-jump]', view).forEach((b) => b.addEventListener('click', () => scrollToAnchor(b.dataset.jump)))
  $$('[data-goreport]', view).forEach((b) => b.addEventListener('click', () => { go({ tab: 'report' }) }))
  wireWn(view, () => renderDailySummary(view, ed))
}

function mediaTable(rows, clusters, tableKey) {
  const vis = rows.filter((r) => rowVisible(r, tableKey))
  if (!vis.length) return `<div class="empty">${T('No records in this filter.')}</div>`
  const byCluster = clusters.filter((c) => c.records.some((r) => vis.includes(r)))
  return `<div class="table-wrap"><table class="data"><thead><tr><th>${T('Date')}</th><th>${T('Headline')}</th><th>${T('Company')}</th><th>${T('Media title')}</th></tr></thead><tbody>
    ${byCluster.map((c) => c.records.filter((r) => vis.includes(r)).map((r, i) => `<tr id="row-${esc(r.id)}" ${i === 0 && c.records.length > 1 ? 'class="cluster-head"' : ''}>
      <td class="nowrap">${esc(fmtShort(r.date))}</td>
      <td>${safeUrl(r.url) ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.headline)}</a>` : esc(r.headline)} ${r.lang && r.lang !== 'en' ? `<span class="lang">${LANG[r.lang] || esc(r.lang)}</span>` : ''}
        ${i === 0 && c.records.length > 1 ? `<br><span class="chip chip-grey" title="Repeated coverage of one story, grouped; every source record is kept">${c.records.length} ${T('sources · related coverage')}</span>` : ''}${i > 0 ? `<span class="tiny muted"> ↳ ${T('same story')}</span>` : ''}</td>
      <td>${r.company_id ? esc((r.company_ids || [r.company_id]).map(companyName).join(', ')) : `${esc(r.company_label)} <span class="chip chip-demo" title="Label not mapped to the taxonomy; kept as supplied">unmapped</span>`}</td>
      <td>${esc(r.media)}</td></tr>`).join('')).join('')}
  </tbody></table></div>`
}

function renderDailyReport(view, ed) {
  const m = ed.meta, v = ed.view, d = v.data
  const hs = sortedHighlights(v)
  const by = (g) => hs.filter((h) => h.group === g)
  const wnAll = digestItems(d)
  const wnBy = (g) => wnAll.filter((it) => wnGroup(it) === g)
  const supplied = d.tables_supplied !== false
  const hlBlock = (list) => {
    if (!list.length) return `<div class="empty">${T('No highlights in this section for the current filter.')}</div>`
    if (S.mode === 'table') return `<div class="table-wrap"><table class="data"><thead><tr><th>${T('Headline')}</th><th>${T('Company')}</th><th>${T('Brief')}</th><th>${T('Insight')}</th><th>${T('Source')}</th></tr></thead><tbody>${list.map((h) => `<tr id="hl-${esc(h.id)}"><td><b>${esc(hx(h, 'headline'))}</b></td><td>${esc(h.company_ids.map(companyName).join(', ') || h.source_company_label)}</td><td>${esc(hx(h, 'brief'))}</td><td>${esc(hx(h, 'insight'))}</td><td class="nowrap">${safeUrl(h.url) ? linkOut(h.url, 'Article') : searchLink(h.headline, h.publisher)}</td></tr>`).join('')}</tbody></table></div>`
    if (S.mode === 'wording') return `<div class="wording">${list.map((h, i) => `<div id="hl-${esc(h.id)}"><h3>${i + 1}. ${safeUrl(h.url) ? `<a href="${esc(h.url)}" target="_blank" rel="noopener noreferrer">${esc(h.headline)}</a>` : esc(h.headline)}</h3><p><b>Brief:</b> ${esc(h.brief)}</p><p><b>Insight:</b> ${esc(h.insight)}</p></div>`).join('')}</div>`
    return `<div class="stories">${list.map((h) => storyCard(h, v)).join('')}</div>`
  }
  const notSupplied = '<div class="empty">Not supplied in this report. This is not a zero-coverage day — this section was not included in the source report. <span class="tiny">(Shown to editors only.)</span></div>'
  const staffView = can('admin_area')
  const showMMC = S.group !== 'albukhary', showAB = S.group !== 'mmc'
  let n = 0
  view.innerHTML = `${demoBanner(m)}
    <div class="print-head"><img src="/static/mmc-logo.png" alt="MMC" style="height:34px"><h1>MMC Group Daily Brief — ${esc(fmtDate(m.edition_date, { dow: true }))}</h1><p>Confidential — authorised recipients only.</p></div>
    ${trNote()}${filterBar({ modes: true })}
    ${sectionTitle(++n, T('Daily Executive Highlights'))}
    <section class="panel"><ol class="hl-list">${hs.map((h, i) => `<li><span class="idx">${i + 1}</span><button class="linkish" data-jump="hl-${esc(h.id)}">${esc(hx(h, 'headline'))}</button></li>`).join('') || `<li class="muted">${T('No highlights in this filter.')}</li>`}</ol></section>
    ${changesFold(v, sectionTitle(++n, T('What Has Changed Since the Previous Edition')), 'chg-section')}
    ${showMMC && (by('mmc').length || staffView) ? sectionTitle(++n, T('Key Highlights — MMC Group')) + hlBlock(by('mmc')) : ''}
    ${by('other').length ? sectionTitle('•', T('Other Key Highlights')) + hlBlock(by('other')) : ''}
    ${showMMC && (supplied || staffView) ? sectionTitle(++n, T('MMC Group Company Media Coverage')) + (supplied ? mediaTable(d.mmc_table, v.clusters.mmc, 'mmc_table') : notSupplied) : ''}
    ${showAB && (by('drb_hicom').length || staffView) ? sectionTitle(++n, T('Key Highlights — DRB-HICOM Group')) + hlBlock(by('drb_hicom')) : ''}
    ${showAB && (by('tradewinds').length || staffView) ? sectionTitle(++n, T('Key Highlights — Tradewinds Group')) + hlBlock(by('tradewinds')) : ''}
    ${showAB && (supplied || staffView) ? sectionTitle(++n, T('Other Albukhary Group Media Coverage')) + (supplied ? mediaTable(d.others_table, v.clusters.others, 'others_table') : notSupplied) : ''}
    ${supplied || staffView ? sectionTitle(++n, T('Front-Page Business News Highlights')) : ''}
    ${!supplied ? (staffView ? notSupplied : '') : d.front_page.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>${T('Date')}</th><th>${T('Headline')}</th><th>${T('Media title')}</th><th>${T('Attachment')}</th></tr></thead><tbody>${d.front_page.map((f) => `<tr id="fp-${esc(f.id)}"><td class="nowrap">${esc(fmtShort(f.date))}</td><td>${esc(f.headline)} ${f.lang && f.lang !== 'en' ? `<span class="lang">${LANG[f.lang] || esc(f.lang)}</span>` : ''}</td><td>${esc(f.media)}</td><td>${f.attachment ? `<a href="/api/attachments/${esc(f.attachment)}" target="_blank" rel="noopener">${T('View')}</a>` : `<span class="muted">${T('Not supplied')}</span>`}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">${T('No front-page records.')}</div>`}
    ${wnAll.length || (d.digest?.watch?.length && S.group === 'all' && !S.company) ? `<div id="sec-wn">${sectionTitle(++n, T('Wider News'), `<span class="chip chip-wn">${S.lang === 'ms' ? `${wnAll.length} berita` : plural(wnAll.length, 'item')}</span>`)}${wnSection(d, { full: true })}${d.digest?.watch?.length && S.group === 'all' && !S.company ? `<section class="panel" style="margin-top:.8rem"><h3 style="margin-top:0">${T('Signals and watch items')}</h3><ol class="takeaways">${d.digest.watch.map((w) => `<li>${esc(w)}</li>`).join('')}</ol></section>` : ''}</div>` : ''}
    ${d.takeaways?.length ? sectionTitle('•', T('Overall Key Takeaways'), `<span class="chip chip-grey">${T('as supplied by GSC')}</span>`) + `<section class="panel"><ul class="takeaways">${d.takeaways.map((tk, i) => `<li>${esc(tkx(tk, i))}</li>`).join('')}</ul></section>` : ''}`
  wireFilterBar(view)
  $$('[data-jump]', view).forEach((b) => b.addEventListener('click', () => scrollToAnchor(b.dataset.jump)))
  wireWn(view, () => renderDailyReport(view, ed))
}


// ------------------------------------------------------------ wider news
const WN_NOTE_EN = 'Check the original source before relying on any item.'
function digestRank(it) {
  const gs = it.company_ids.map(wsOfCompany)
  return gs.includes('mmc') ? 0 : gs.includes('albukhary') ? 1 : 2
}
function digestItems(d) {
  const items = (d.digest?.items || []).filter((it) => {
    if (S.company) { const set = companyAndChildren(S.company); return it.company_ids.some((c) => set.has(c)) }
    if (S.group !== 'all') return it.company_ids.some((c) => wsOfCompany(c) === S.group)
    return true
  })
  return items.map((it, i) => ({ it, i })).sort((a, b) => digestRank(a.it) - digestRank(b.it) || a.i - b.i).map((x) => x.it)
}
// Which section a wider-news item belongs in: MMC first, then the Albukhary company group.
function wnTop(id) {
  let c = S.companies[id], guard = 0
  while (c && guard++ < 6) {
    if (c.group === 'mmc') return 'mmc'
    if (c.id === 'drb_hicom' || c.id === 'tradewinds') return c.id
    if (!c.parent) return c.group === 'albukhary' ? 'albukhary' : ''
    c = S.companies[c.parent]
  }
  return ''
}
function wnGroup(it) {
  const tops = it.company_ids.map(wnTop)
  for (const g of ['mmc', 'drb_hicom', 'tradewinds', 'albukhary']) if (tops.includes(g)) return g
  return 'market'
}
// Industries, Maida Vale style; MMC's industries first.
const WN_INDUSTRIES = [
  ['ports', 'Ports & Logistics', /ports|marine|postal|courier|logistic/i],
  ['energy', 'Energy & Utilities', /energy|power|utilit|water|gas\b|sustainab/i],
  ['engineering', 'Engineering & Construction', /engineering|construction/i],
  ['aviation', 'Aviation', /aviation|airport|airline/i],
  ['property', 'Property', /real estate|property|hospitality|industrial land/i],
  ['automotive', 'Automotive', /automotive|vehicle/i],
  ['agri', 'Agribusiness & Food Security', /food|agro|agri|plantation|palm/i],
  ['finance', 'Financial Services', /financ|bank|insur/i],
  ['media', 'Media & Technology', /media|broadcast|digital|technolog|telecom/i],
  ['market', 'Market & Policy', null],
]
function wnIndustry(it) {
  for (const p of it.pillars || []) for (const [k, , re] of WN_INDUSTRIES) if (re && re.test(p)) return k
  return 'market'
}
function wnSorted(items) { return [...items].sort((a, b) => digestRank(a) - digestRank(b)) }
function wnSection(d, opts = {}) {
  const all = digestItems(d)
  if (!all.length && !(opts.full && d.digest?.watch?.length)) return ''
  const by = Object.fromEntries(WN_INDUSTRIES.map(([k]) => [k, wnSorted(all.filter((it) => wnIndustry(it) === k))]))
  const sel = S.wnInd && by[S.wnInd]?.length ? S.wnInd : 'all'
  const chips = `<div class="ind-chips" role="group" aria-label="Filter wider news by industry"><button type="button" data-wnind="all" aria-pressed="${sel === 'all'}">${T('All')} <b>${all.length}</b></button>${WN_INDUSTRIES.filter(([k]) => by[k].length).map(([k, l]) => `<button type="button" data-wnind="${k}" aria-pressed="${sel === k}">${esc(T(l))} <b>${by[k].length}</b></button>`).join('')}</div>`
  const blocks = WN_INDUSTRIES.filter(([k]) => by[k].length && (sel === 'all' || sel === k)).map(([k, l]) => `<div class="ind-block" id="wnind-${k}"><h3 class="ind-h">${esc(T(l))} <span>${by[k].length}</span></h3>${opts.compact ? wnList(by[k]) : S.mode === 'table' ? wnTable(by[k]) : `<div class="stories">${by[k].map(digestCard).join('')}</div>`}</div>`).join('')
  return `${chips}${blocks}<p class="tiny muted" style="margin-top:.5rem">${esc(T(WN_NOTE_EN))}</p>`
}
function wnTable(items) {
  return `<div class="table-wrap"><table class="data"><thead><tr><th>${T('Headline')}</th><th>${T('Relevant to')}</th><th>${T('What happened')}</th><th>${T('Impact')}</th><th>${T('Source')}</th></tr></thead><tbody>${items.map((it) => `<tr id="wn-${esc(it.id)}"><td><b>${esc(wx(it, 'headline'))}</b></td><td class="small">${esc(it.company_ids.map(companyName).join(', ') || '—')}</td><td class="small">${esc(wx(it, 'what'))}</td><td class="small">${esc(wx(it, 'impact'))}</td><td class="small">${(it.links || []).filter((l) => safeUrl(l.url)).length ? (it.links || []).filter((l) => safeUrl(l.url)).map((l) => `<a href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener noreferrer">${esc(l.label || wnHost(l.url))} ↗</a>`).join(', ') : esc(it.source)}${it.source_date ? ' · ' + esc(fmtShort(it.source_date)) : ''}</td></tr>`).join('')}</tbody></table></div>`
}
function wireWn(view, rerender) {
  $$('[data-wnind]', view).forEach((b) => b.addEventListener('click', () => { S.wnInd = b.dataset.wnind; const y = scrollY; rerender(); scrollTo(0, y) }))
}
function wnList(items, limit) {
  const shown = limit ? items.slice(0, limit) : items
  return `<div class="panel brief-list">${shown.map((it) => `<details class="bl-item" id="wn-${esc(it.id)}"><summary><span class="bl-h">${esc(wx(it, 'headline'))}</span><span class="bl-m">${it.company_ids.length ? `<span class="dot ${digestRank(it) === 0 ? 'dot-mmc' : 'dot-ab'}"></span> ` : ''}${esc(it.company_ids.map(companyName).slice(0, 2).join(' · ') || T('Market & policy'))}${it.source ? ' · ' + esc(it.source) : ''}</span></summary>
    ${it.what ? `<p><span class="lbl">${T('What happened')}</span> ${esc(wx(it, 'what'))}</p>` : ''}${it.impact ? `<div class="insight wn"><span class="lbl">${T('Impact')}</span> ${esc(wx(it, 'impact'))}</div>` : ''}${wnSource(it)}</details>`).join('')}</div>`
}
// Source links for a wider-news item, shown straight after the story.
function wnHost(u) { try { return new URL(u).hostname.replace(/^www\d*\./, '') } catch { return '' } }
function wnSource(it, opts = {}) {
  const links = (it.links || []).filter((l) => safeUrl(l.url))
  const when = it.source_date ? ` · ${esc(fmtDate(it.source_date))}` : ''
  if (links.length) return `<div class="src-line${opts.cls ? ' ' + opts.cls : ''}">${T('Source:')} ${links.map((l) => `<a href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener noreferrer" data-src-link>${esc(l.label || wnHost(l.url) || T('Original article'))} ↗</a>`).join(' · ')}${when}</div>`
  if (!it.source) return ''
  return `<div class="src-line${opts.cls ? ' ' + opts.cls : ''}">${T('Source:')} ${esc(it.source)}${when} · ${searchLink(it.headline, it.source.split('·')[0].replace(/,.*$/, '').trim())}</div>`
}
function digestCard(it) {
  const r = digestRank(it)
  return `<article class="story wn ${r === 1 ? 'ab' : r === 2 ? 'neutral' : ''}" id="wn-${esc(it.id)}">
    <div class="story-top"><span class="chip chip-wn">${T('Wider news')}</span>${it.company_ids.length ? `<span class="tiny muted">${T('Relevant to:')}</span> ${companyChips(it.company_ids)}` : ''}${it.pillars.map((p) => `<span class="chip chip-grey">${esc(T(p))}</span>`).join('')}</div>
    <h3>${esc(wx(it, 'headline'))}</h3>
    ${it.what ? `<p><span class="lbl">${T('What happened')}</span> ${esc(wx(it, 'what'))}</p>` : ''}
    ${it.impact ? `<div class="insight wn"><span class="lbl">${T('Impact')}</span> ${esc(wx(it, 'impact'))}</div>` : ''}
    ${wnSource(it)}
  </article>`
}

// ================================================================ WEEKLY
const gradeChip = (g) => (g ? `<span class="grade grade-${esc(g.toLowerCase())}">${esc(g)}</span>` : '')
function wiVisible(i) {
  const ws = /^MMC Group/.test(i.section) ? 'mmc' : /^Albukhary/i.test(i.section) ? 'albukhary' : 'shared'
  if (S.group !== 'all' && ws !== 'shared' && ws !== S.group) return false
  if (S.group !== 'all' && ws === 'shared' && !(i.entities || []).some((e) => wsOfCompany(e) === S.group)) return false
  if (S.company) { const set = companyAndChildren(S.company); if (!(i.entities || []).some((e) => set.has(e))) return false }
  return true
}
function weeklyItemCard(i) {
  const ws = /^Albukhary/i.test(i.section) ? 'ab' : ''
  return `<article class="story ${ws}" id="wi-${esc(i.id)}">
    <div class="story-top">${gradeChip(i.grade)}${(i.entities || []).filter((e) => S.companies[e]).slice(0, 5).map((e) => `<span class="chip ${wsOfCompany(e) === 'albukhary' ? 'chip-ab' : 'chip-mmc'}">${esc(companyName(e))}</span>`).join('')}</div>
    <h3>${esc(i.headline)}</h3>
    <p><span class="lbl">Summary</span> ${esc(i.summary)}</p>
    ${i.impact ? `<div class="insight"><span class="lbl">Near-term impact &amp; strategic implications</span> ${esc(i.impact)}</div>` : ''}
    ${i.regulatory ? `<div class="insight" style="margin-top:.4rem"><span class="lbl">Regulatory / policy changes</span> ${esc(i.regulatory)}</div>` : ''}
    <div class="story-meta"><span>Source: ${esc(i.source || 'not stated')}</span>${safeUrl(i.source_url) ? linkOut(i.source_url, 'Original source') : ''}</div>
  </article>`
}
function renderWeeklySummary(view, ed) {
  const m = ed.meta, v = ed.view
  const lead = v.mmc_lead.filter((x) => !S.company || (x.entities || []).some((e) => companyAndChildren(S.company).has(e)))
  const heat = v.sector_heat.filter((h) => S.group === 'all' || h.workspace === S.group || h.workspace === 'shared')
  const wk = +m.id.split('-')[2]
  view.innerHTML = `${demoBanner(m)}
    <div class="hero"><div><div class="eyebrow">Weekly Brief · Strategic intelligence</div><h1>Week ${wk}, ${esc(m.id.split('-')[1])}</h1>
      <p>Coverage ${esc(fmtDate(m.period_start))} – ${esc(fmtDate(m.period_end))}. A curated assessment, prepared by Maida Vale.</p></div></div>
    ${filterBar()}
    <div class="grid g-side" style="margin-top:1rem">
      <div class="grid">
        ${S.group !== 'albukhary' ? `<section class="panel panel-navy"><h2><span class="dot dot-mmc"></span> MMC Group at a glance</h2>
          ${lead.length ? `<ol class="hl-list">${lead.map((x, i) => `<li><span class="idx">${i + 1}</span><span><button class="linkish" data-item="${esc(x.id)}">${esc(x.headline)}</button><br><span class="small muted">${esc(x.section.replace('MMC Group — ', ''))}</span> ${gradeChip(x.grade)}</span></li>`).join('')}</ol>` : '<p class="muted">No MMC items in this filter.</p>'}
          <p class="tiny muted" style="margin:.5rem 0 0">Retrieved from this edition's MMC sections, ordered by severity. No new text is generated.</p></section>` : ''}
        <section class="panel"><h2>Executive Summary</h2><div class="prose">${v.data.exec_summary.split(/\n+/).map((p) => `<p>${esc(p)}</p>`).join('')}</div></section>
        <section class="panel"><h2>Ranked Speed Read</h2><ol class="hl-list">${v.speed_read_ranked.map((s, i) => `<li><span class="idx">${i + 1}</span><span>${s.item_id ? `<button class="linkish" data-item="${esc(s.item_id)}">${esc(s.text)}</button>` : esc(s.text)} ${s.mmc ? '<span class="chip chip-mmc">MMC</span>' : ''}</span></li>`).join('')}</ol></section>
      </div>
      <div class="grid" style="align-content:start">
        <section class="panel"><h2>What changed since last week</h2>
          ${v.changes.previous ? `<p class="small muted" style="margin:0 0 .4rem">Compared with <a href="#/weekly/${esc(v.changes.previous.id)}/summary">week ${+v.changes.previous.id.split('-')[2]}</a>.</p>
            ${v.changes.new_items.filter((x) => S.group === 'all' || !/^(MMC|Albukhary)/.test(x.section) || (S.group === 'mmc') === /^MMC/.test(x.section)).slice(0, 8).map((x) => `<div class="change-row"><span class="badge badge-new">${T('NEW')}</span><span><button class="linkish" style="all:unset;cursor:pointer" data-item="${esc(x.id)}">${esc(x.headline)}</button> <span class="muted small">· ${esc(x.section)}</span></span></div>`).join('')}
            ${v.changes.watch_new.length ? `<h3>New on the watchlist</h3>${v.changes.watch_new.slice(0, 4).map((w) => `<div class="change-row"><span class="badge badge-cont">WATCH</span><span class="small">${esc(w)}</span></div>`).join('')}` : ''}`
            : '<p class="muted small">No earlier weekly edition is available to compare with.</p>'}
          <h3>Macro Pulse moves</h3>${v.changes.pulse_moves.slice(0, 6).map((p) => `<div class="change-row"><span class="${/↑/.test(p.direction) ? 'dir-up' : /↓/.test(p.direction) ? 'dir-down' : 'dir-flat'}">${/↑/.test(p.direction) ? '▲' : /↓/.test(p.direction) ? '▼' : '■'}</span><span class="small"><b>${esc(p.indicator)}</b>: ${esc(p.weekly)} <span class="muted">(was ${esc(p.previous)}; ${esc(p.direction)})</span></span></div>`).join('')}
          <p class="tiny muted">Arrows show the published direction of the value, not whether the move is good or bad.</p>
        </section>
        <section class="panel"><h2>Sector heat</h2><div class="sector-heat">${heat.map((h) => `<button class="heat" data-sec="${esc(h.section)}" type="button"><div class="t">${esc(h.section)}</div><div class="small muted">${plural(h.items, 'item')} · ${h.negative} negative · ${h.positive} positive · ${h.mixed} mixed/neutral</div>
          <div class="bar" aria-hidden="true">${h.negative ? `<span style="flex:${h.negative};background:var(--danger)"></span>` : ''}${h.mixed ? `<span style="flex:${h.mixed};background:var(--muted)"></span>` : ''}${h.positive ? `<span style="flex:${h.positive};background:var(--ok)"></span>` : ''}</div></button>`).join('')}</div></section>
      </div>
    </div>`
  wireFilterBar(view)
  $$('[data-item]', view).forEach((b) => b.addEventListener('click', () => { go({ tab: 'report' }); scrollToAnchor('wi-' + b.dataset.item) }))
  $$('[data-sec]', view).forEach((b) => b.addEventListener('click', () => { go({ tab: 'report' }); scrollToAnchor('sec-' + slug(b.dataset.sec)) }))
}
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-')
function renderWeeklyReport(view, ed) {
  const m = ed.meta, v = ed.view
  const secs = v.sections.map((s) => ({ ...s, items: s.items.filter(wiVisible) })).filter((s) => s.items.length)
  const regs = v.regulatory.filter((r) => wiVisible({ section: r.section, entities: r.entities }))
  const body = (s) => S.mode === 'table'
    ? `<div class="table-wrap"><table class="data"><thead><tr><th>Headline</th><th>Grade</th><th>Summary</th><th>Near-term impact &amp; implications</th><th>Source</th></tr></thead><tbody>${s.items.map((i) => `<tr id="wi-${esc(i.id)}"><td><b>${esc(i.headline)}</b></td><td>${gradeChip(i.grade)}</td><td>${esc(i.summary)}</td><td>${esc(i.impact)}</td><td>${esc(i.source)}</td></tr>`).join('')}</tbody></table></div>`
    : S.mode === 'wording' ? `<div class="wording">${s.items.map((i) => `<div id="wi-${esc(i.id)}"><h3>${esc(i.headline)}</h3><p>${esc(i.summary)}</p>${i.impact ? `<p><b>Near-term Impact &amp; Strategic Implications:</b> ${esc(i.impact)}</p>` : ''}${i.regulatory ? `<p><b>Regulatory/Policy Changes:</b> ${esc(i.regulatory)}</p>` : ''}<p class="small muted">Source: ${esc(i.source)}</p></div>`).join('')}</div>`
    : `<div class="stories">${s.items.map(weeklyItemCard).join('')}</div>`
  let n = 0
  view.innerHTML = `${demoBanner(m)}
    <div class="print-head"><img src="/static/mmc-logo.png" alt="MMC" style="height:34px"><h1>MMC Group Weekly Brief — Week ${+m.id.split('-')[2]}, ${esc(m.id.split('-')[1])}</h1><p>Confidential — authorised recipients only.</p></div>
    ${filterBar({ modes: true })}
    ${secs.map((s) => `<div id="sec-${slug(s.title)}">${sectionTitle(++n, s.title, `<span class="dot dot-${s.workspace === 'albukhary' ? 'ab' : s.workspace === 'mmc' ? 'mmc' : 'weekly'}"></span>`)}${body(s)}</div>`).join('') || '<div class="empty" style="margin-top:1rem">No items match this filter.</div>'}
    ${v.data.structural && S.group === 'all' && !S.company ? sectionTitle(++n, 'Structural & Strategic Positioning') + `<section class="panel prose">${v.data.structural.split(/\n+/).map((p) => `<p>${esc(p)}</p>`).join('')}</section>` : ''}
    ${regs.length ? sectionTitle(++n, 'Regulatory & Policy Changes') + `<section class="panel">${regs.map((r) => `<div class="change-row"><span class="badge badge-cont">POLICY</span><span><button class="linkish" style="all:unset;cursor:pointer;font-weight:600" data-item="${esc(r.id)}">${esc(r.headline)}</button><br><span class="small">${esc(r.text)}</span></span></div>`).join('')}</section>` : ''}
    ${v.data.source_reference ? `<p class="tiny muted" style="margin-top:1rem">Content of record: ${esc(v.data.source_reference)}.</p>` : ''}`
  wireFilterBar(view)
  $$('[data-item]', view).forEach((b) => b.addEventListener('click', () => scrollToAnchor('wi-' + b.dataset.item)))
}

function renderSummary(view, ed) {
  if (!ed) return (view.innerHTML = '<div class="empty" style="margin-top:1rem">No editions are available to you yet.</div>')
  if (ed.meta.placeholder) { view.innerHTML = placeholderView(ed.meta); $('#goImport')?.addEventListener('click', () => { S.adminTab = 'import'; S.importDate = ed.meta.edition_date; go({ tab: 'admin' }) }); return }
  return S.product === 'daily' ? renderDailySummary(view, ed) : renderWeeklySummary(view, ed)
}
function renderReport(view, ed) {
  if (!ed) return (view.innerHTML = '<div class="empty" style="margin-top:1rem">No editions are available to you yet.</div>')
  if (ed.meta.placeholder) { view.innerHTML = placeholderView(ed.meta); $('#goImport')?.addEventListener('click', () => { S.adminTab = 'import'; S.importDate = ed.meta.edition_date; go({ tab: 'admin' }) }); return }
  return S.product === 'daily' ? renderDailyReport(view, ed) : renderWeeklyReport(view, ed)
}

// ------------------------------------------------------- indicators/watch
function sparkline(series, opts = {}) {
  const W = opts.w || 260, H = opts.h || 70, P = 6
  if (!series.length) return ''
  const vals = series.map((p) => p.value), min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1
  const x = (i) => P + (i * (W - 2 * P)) / Math.max(1, series.length - 1)
  const y = (val) => H - 18 - ((val - min) / span) * (H - 30)
  const pts = series.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.label || 'trend')}">
    <polyline points="${pts}" fill="none" stroke="var(--s-mmc)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    ${series.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.value)}" r="4" fill="var(--s-mmc)" stroke="var(--surface)" stroke-width="2"/><circle cx="${x(i)}" cy="${y(p.value)}" r="12" fill="transparent" data-tip="${esc(fmtDate(p.date))}<br><b>${esc(p.value)}${esc(opts.unit ? ' ' + opts.unit : '')}</b>"/>`).join('')}
    ${series.map((p, i) => `<text x="${x(i)}" y="${H - 3}" text-anchor="${i === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle'}">${esc(fmtShort(p.date))}</text>`).join('')}
  </svg>`
}
// Maida Vale-style indicator table: Current, Prior, Δ, 4-week average, trend, source.
// Values are only ever the published ones entered by editors; nothing is estimated.
function miniSpark(series, bad) {
  if (series.length < 3) return '<span class="muted">—</span>'
  const W = 90, H = 30, vals = series.map((p) => p.value), min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1
  const pts = series.map((p, i) => `${(2 + (i * (W - 4)) / (series.length - 1)).toFixed(1)},${(H - 3 - ((p.value - min) / span) * (H - 6)).toFixed(1)}`).join(' ')
  return `<svg class="mspark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="trend"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`
}
const numFmt = (v) => (Math.abs(v) >= 1000 ? v.toLocaleString('en-MY', { maximumFractionDigits: 2 }) : String(+v.toFixed(4)))
function indicatorRow(i) {
  const s = i.series || [], last = s[s.length - 1], prev = s[s.length - 2]
  const show = (p) => (p ? `${esc(p.display || numFmt(p.value) + (i.unit && !/^(pts|%)$/.test(i.unit) ? ' ' + i.unit : i.unit === '%' ? '%' : ''))} <span class="ind-d">(${esc(fmtShort(p.date))})</span>` : '<span class="muted">—</span>')
  const d = last && prev ? last.value - prev.value : null
  const bad = d !== null && i.direction_bad && ((i.direction_bad === 'up' && d > 0) || (i.direction_bad === 'down' && d < 0))
  const good = d !== null && i.direction_bad && d !== 0 && !bad
  const last4 = s.slice(-4), avg = last4.length ? last4.reduce((a, p) => a + p.value, 0) / last4.length : null
  return `<tr><td class="ind-name">${esc(i.label)}${i.unit ? ` <span class="muted small">(${esc(i.unit)})</span>` : ''}</td>
    <td class="num ind-mono">${show(last)}</td><td class="num ind-mono">${show(prev)}</td>
    <td class="num ind-mono ${bad ? 'ind-bad' : good ? 'ind-good' : 'ind-flat'}">${d === null ? '—' : `${d > 0 ? '▲' : d < 0 ? '▼' : '►'} ${d > 0 ? '+' : ''}${numFmt(+d.toFixed(4))}`}</td>
    <td class="num ind-mono">${avg === null || last4.length < 2 ? '—' : numFmt(+avg.toFixed(2))}</td>
    <td class="ind-trend ${bad ? 'ind-bad' : 'ind-line'}">${miniSpark(s.slice(-8))}</td>
    <td class="small muted ind-note" title="${esc([i.note, i.source].filter(Boolean).join(' — '))}"><div class="clamp3">${esc(i.note || '')}</div>${i.source ? `<div class="tiny clamp1">${esc(i.source)}</div>` : ''}</td></tr>`
}
async function renderIndicators(view, ed) {
  const t = await api('/api/trends?type=weekly')
  const inds = t.indicators || []
  const latest = inds.flatMap((i) => i.series || []).map((p) => p.date).sort().pop()
  const groups = [...new Set(inds.map((i) => i.group || 'Weekly pulse'))]
  view.innerHTML = `${demoBanner(ed?.meta)}
    <div class="hero"><div><div class="eyebrow">Macro Pulse</div><h1>Macro indicators</h1><p>Published values only — each with its own date. Nothing is estimated or filled in.${latest ? ` Latest value: <b>${esc(fmtDate(latest))}</b>.` : ''}</p></div>${can('admin_area') ? '<button class="btn btn-sm" id="editInd">Update values</button>' : ''}</div>
    ${inds.length ? `<div class="table-wrap ind-wrap"><table class="data ind-table"><thead><tr><th>Indicator</th><th class="num">Current</th><th class="num">Prior</th><th class="num">Δ</th><th class="num">4-wk avg</th><th>Trend</th><th>Notes &amp; source</th></tr></thead>
      <tbody>${groups.map((g) => `<tr class="ind-group"><td colspan="7">${esc(g)}</td></tr>${inds.filter((i) => (i.group || 'Weekly pulse') === g).map(indicatorRow).join('')}`).join('')}</tbody></table></div>
      <p class="tiny muted" style="margin-top:.6rem">Δ = change from the prior published value. Red marks a move in the direction that hurts the Group (e.g. a weaker ringgit or higher fuel prices); green the opposite. 4-wk avg = average of the last four published values.</p>`
    : '<div class="empty">No indicator values have been published yet.</div>'}`
  $('#editInd')?.addEventListener('click', () => { S.adminTab = 'indicators'; go({ tab: 'admin' }) })
}
async function adminIndicators(av) {
  const t = await api('/api/trends?type=weekly')
  let inds = JSON.parse(JSON.stringify(t.indicators || []))
  const draw = () => {
    av.innerHTML = `<section class="panel"><div class="row"><h2 style="margin:0">Macro indicators</h2><span class="spacer"></span><button class="btn btn-sm" id="iAdd">+ Indicator</button><button class="btn btn-primary btn-sm" id="iSave">Save all</button></div>
      <p class="small muted">Enter only published figures with the date they refer to. "Shown as" is optional text when the published value is not a single number (e.g. fuel prices); the number is still used for Δ and the trend.</p>
      ${inds.map((i, k) => `<details class="ind-ed" ${k === 0 ? 'open' : ''}><summary><b>${esc(i.label || 'New indicator')}</b> <span class="tiny muted">${(i.series || []).length} values${i.series?.length ? ' · latest ' + esc(fmtShort(i.series[i.series.length - 1].date)) : ''}</span></summary>
        <div class="grid g3" style="gap:.5rem;margin:.6rem 0">
          <label class="field">Name<input class="input" data-k="${k}" data-f="label" value="${esc(i.label || '')}"></label>
          <label class="field">Unit<input class="input" data-k="${k}" data-f="unit" value="${esc(i.unit || '')}" placeholder="e.g. USD/bbl"></label>
          <label class="field">Bad for the Group when it goes<select class="input" data-k="${k}" data-f="direction_bad"><option value="">—</option><option value="up" ${i.direction_bad === 'up' ? 'selected' : ''}>up</option><option value="down" ${i.direction_bad === 'down' ? 'selected' : ''}>down</option></select></label>
          <label class="field">Group heading<input class="input" data-k="${k}" data-f="group" value="${esc(i.group || '')}" placeholder="Weekly pulse"></label>
          <label class="field">Source<input class="input" data-k="${k}" data-f="source" value="${esc(i.source || '')}"></label>
          <label class="field">Note<input class="input" data-k="${k}" data-f="note" value="${esc(i.note || '')}"></label>
        </div>
        <table class="data"><thead><tr><th>Date</th><th>Value</th><th>Shown as (optional)</th><th></th></tr></thead><tbody>
        ${(i.series || []).map((p, j) => `<tr><td><input class="input" type="date" data-k="${k}" data-j="${j}" data-p="date" value="${esc(p.date)}"></td><td><input class="input" inputmode="decimal" data-k="${k}" data-j="${j}" data-p="value" value="${esc(p.value)}"></td><td><input class="input" data-k="${k}" data-j="${j}" data-p="display" value="${esc(p.display || '')}"></td><td><button class="btn btn-sm" data-rmv="${k}:${j}">Remove</button></td></tr>`).join('')}
        </tbody></table>
        <div class="row" style="margin-top:.4rem"><button class="btn btn-sm" data-addv="${k}">+ Value</button><span class="spacer"></span><button class="btn btn-sm btn-danger" data-rmi="${k}">Delete indicator</button></div></details>`).join('')}</section>`
    $$('[data-f]', av).forEach((el) => el.addEventListener('change', () => { inds[+el.dataset.k][el.dataset.f] = el.value }))
    $$('[data-p]', av).forEach((el) => el.addEventListener('change', () => { inds[+el.dataset.k].series[+el.dataset.j][el.dataset.p] = el.value }))
    $$('[data-addv]', av).forEach((b) => b.addEventListener('click', () => { const i = inds[+b.dataset.addv]; (i.series = i.series || []).push({ date: '', value: '' }); draw(); $$(`details.ind-ed`, av)[+b.dataset.addv].open = true }))
    $$('[data-rmv]', av).forEach((b) => b.addEventListener('click', () => { const [k, j] = b.dataset.rmv.split(':').map(Number); inds[k].series.splice(j, 1); draw(); $$(`details.ind-ed`, av)[k].open = true }))
    $$('[data-rmi]', av).forEach((b) => b.addEventListener('click', () => { if (confirm('Delete this indicator and all its values?')) { inds.splice(+b.dataset.rmi, 1); draw() } }))
    $('#iAdd', av).addEventListener('click', () => { inds.push({ id: 'ind_' + Date.now().toString(36), label: '', unit: '', series: [] }); draw(); const d = $$('details.ind-ed', av); d[d.length - 1].open = true })
    $('#iSave', av).addEventListener('click', async () => {
      const bad = inds.flatMap((i) => (i.series || []).filter((p) => !p.date || p.value === '' || isNaN(+p.value)).map(() => i.label))
      if (bad.length) return toast(`Every value needs a date and a number (${bad[0] || 'new indicator'}).`, 5000)
      try { const r = await api('/api/admin/indicators', { method: 'PUT', body: { indicators: inds } }); toast(`Saved ${r.count} indicators.`); S.cache = {} } catch (err) { toast(err.message, 6000) }
    })
  }
  draw()
}

function renderWatchlist(view, ed) {
  if (!ed?.view) return (view.innerHTML = '<div class="empty">No weekly edition selected.</div>')
  const v = ed.view
  const list = v.watchlist_ranked.filter((w) => (S.group === 'all' || w.workspace === S.group || w.workspace === 'shared') && (!S.company || w.entities.some((e) => companyAndChildren(S.company).has(e))))
  view.innerHTML = `${demoBanner(ed.meta)}
    <div class="hero"><div><div class="eyebrow">Next seven days</div><h1>Watchlist</h1><p>Ordered MMC Group first, then Albukhary Group, then wider developments.</p></div></div>
    ${filterBar()}
    <section class="panel" style="margin-top:1rem"><ol class="hl-list">${list.map((w, i) => `<li><span class="idx">${i + 1}</span><span>${esc(w.text)}<br>${w.entities.filter((e) => S.companies[e]).map((e) => `<span class="chip ${wsOfCompany(e) === 'albukhary' ? 'chip-ab' : 'chip-mmc'}">${esc(companyName(e))}</span>`).join(' ')}</span></li>`).join('') || '<li class="muted">Nothing on the watchlist for this filter.</li>'}</ol></section>`
  wireFilterBar(view)
}

// ---------------------------------------------------------------- trends
function stackedBars(cols, opts) {
  // cols: [{label, sub, missing, values:{mmc, ab}}]
  const W = Math.max(560, cols.length * 64), H = 240, top = 22, bottom = 40, left = 30
  const max = Math.max(1, ...cols.map((c) => (c.values ? c.values.mmc + c.values.ab : 0)))
  const sy = (v) => (v / max) * (H - top - bottom)
  const bw = Math.min(34, (W - left) / cols.length - 18)
  const ticks = [0, Math.ceil(max / 2), max]
  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.label)}">`
  for (const t of ticks) svg += `<line class="grid" x1="${left}" x2="${W}" y1="${H - bottom - sy(t)}" y2="${H - bottom - sy(t)}"/><text x="${left - 6}" y="${H - bottom - sy(t) + 4}" text-anchor="end">${t}</text>`
  cols.forEach((c, i) => {
    const cx = left + 12 + i * ((W - left - 12) / cols.length) + ((W - left - 12) / cols.length - bw) / 2
    if (c.missing) {
      svg += `<rect x="${cx}" y="${top}" width="${bw}" height="${H - top - bottom}" fill="none" stroke="var(--line-strong)" stroke-dasharray="3 3" rx="4" data-tip="${esc(c.label)}<br>No edition — not a zero-news day"/><text x="${cx + bw / 2}" y="${H - bottom - 6}" text-anchor="middle" style="font-size:9px">none</text>`
    } else {
      const hm = sy(c.values.mmc), ha = sy(c.values.ab)
      const tip = `${esc(c.label)}${c.demo ? ' (demo)' : ''}<br><span style="color:#9cc3f5">■</span> MMC Group: <b>${c.values.mmc}</b><br><span style="color:#f7b48a">■</span> Albukhary Group: <b>${c.values.ab}</b>`
      if (hm) svg += `<rect x="${cx}" y="${H - bottom - hm}" width="${bw}" height="${hm}" fill="var(--s-mmc)" rx="${ha ? 0 : 4}" data-tip="${esc(tip)}"/>`
      if (ha) svg += `<rect x="${cx}" y="${H - bottom - hm - ha}" width="${bw}" height="${Math.max(0, ha - 2)}" fill="var(--s-ab)" rx="4" data-tip="${esc(tip)}"/>`
      svg += `<text class="lab" x="${cx + bw / 2}" y="${H - bottom - hm - ha - 6}" text-anchor="middle">${c.values.mmc + c.values.ab}</text>`
      if (c.demo) svg += `<text x="${cx + bw / 2}" y="${H - bottom + 28}" text-anchor="middle" style="font-size:9px">demo</text>`
    }
    svg += `<text x="${cx + bw / 2}" y="${H - bottom + 15}" text-anchor="middle">${esc(c.short)}</text>`
  })
  return svg + '</svg>'
}
function barList(rows, cls = '') {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return `<div class="bars">${rows.map((r) => `<div class="barrow"><span title="${esc(r.label)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.label)}</span><span class="track"><span class="fill ${r.cls || cls}" style="width:${(r.value / max) * 100}%" data-tip="${esc(r.label)}: <b>${r.value}</b>"></span></span><span class="val">${r.value}</span></div>`).join('')}</div>`
}
async function renderTrends(view) {
  if (!S.cache['trends-' + S.product]) S.cache['trends-' + S.product] = await api(`/api/trends?type=${S.product}`)
  const t = S.cache['trends-' + S.product]
  if (S.product === 'daily') {
    const all = [...t.editions.map((e) => ({ ...e, missing: false })), ...t.missing.map((d) => ({ edition_date: d, missing: true }))].sort((a, b) => a.edition_date.localeCompare(b.edition_date))
    const counts = (e) => {
      // highlights per group from company counts is not enough; use stats + company table
      let mmc = 0, ab = 0
      for (const cc of e.company_counts) { if (S.company && !companyAndChildren(S.company).has(cc.company_id)) continue; const g = wsOfCompany(cc.company_id); if (g === 'albukhary') ab += cc.stories; else if (g === 'mmc' || !g) mmc += cc.stories }
      return { mmc: S.group === 'albukhary' ? 0 : mmc, ab: S.group === 'mmc' ? 0 : ab }
    }
    const cols = all.map((e) => ({ label: fmtDate(e.edition_date, { dow: true }), short: fmtShort(e.edition_date), missing: e.missing, demo: e.is_demo, values: e.missing ? null : counts(e) }))
    const agg = {}
    for (const e of t.editions) for (const cc of e.company_counts) { if (!S.companies[cc.company_id]) continue; if (S.group !== 'all' && wsOfCompany(cc.company_id) !== S.group) continue; agg[cc.company_id] = (agg[cc.company_id] || 0) + cc.stories }
    const top = Object.entries(agg).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([id, v]) => ({ label: companyName(id), value: v, cls: wsOfCompany(id) === 'albukhary' ? 'ab' : '' }))
    view.innerHTML = `<div class="hero"><div><div class="eyebrow">Daily Brief</div><h1>Coverage trends</h1><p>Unique stories per edition by group. Story counts measure media attention, not business performance. Missing editions are marked, never shown as zero.</p></div></div>
      ${filterBar()}
      <div class="grid g-side" style="margin-top:1rem">
        <section class="panel"><h2>Stories per edition</h2><div class="legend"><span><span class="dot dot-mmc"></span>MMC Group</span><span><span class="dot dot-ab"></span>Albukhary Group</span></div>
          <div style="overflow-x:auto">${stackedBars(cols, { label: 'Unique stories per daily edition by group' })}</div>
          <details class="related"><summary>Show as table</summary><div class="table-wrap" style="margin-top:.5rem"><table class="data"><thead><tr><th>Edition</th><th class="num">MMC</th><th class="num">Albukhary</th><th>Note</th></tr></thead><tbody>${cols.map((c) => `<tr><td>${esc(c.label)}</td><td class="num">${c.missing ? '—' : c.values.mmc}</td><td class="num">${c.missing ? '—' : c.values.ab}</td><td class="small muted">${c.missing ? 'No edition' : c.demo ? 'Demo content' : ''}</td></tr>`).join('')}</tbody></table></div></details></section>
        <section class="panel"><h2>Most-covered companies</h2><p class="small muted" style="margin-top:-.3rem">Unique stories across ${plural(t.editions.length, 'edition')}.</p>${top.length ? barList(top) : '<p class="muted">No tagged stories in this filter.</p>'}</section>
      </div>`
    wireFilterBar(view)
  } else {
    const trends = t.trends || []
    const cols = t.editions.map((e) => ({ label: `Week ${+e.id.split('-')[2]}`, short: `W${+e.id.split('-')[2]}`, values: { mmc: S.group === 'albukhary' ? 0 : e.mmc, ab: S.group === 'mmc' ? 0 : e.albukhary } }))
    view.innerHTML = `<div class="hero"><div><div class="eyebrow">Weekly Brief</div><h1>Trends across editions</h1><p>Validated macro series and recurring developments from published weekly editions.</p></div></div>
      ${filterBar()}
      <div class="grid g-side" style="margin-top:1rem">
        <section class="panel"><h2>Recurring developments</h2>${trends.filter((x) => !S.company || (x.entities || []).some((e) => companyAndChildren(S.company).has(e))).map((x) => `<div class="change-row"><span class="badge badge-cont">TREND</span><span><b>${esc(x.title)}</b><br><span class="small">${esc(x.detail)}</span><br>${(x.entities || []).filter((e) => S.companies[e]).map((e) => `<span class="chip ${wsOfCompany(e) === 'albukhary' ? 'chip-ab' : 'chip-mmc'}">${esc(companyName(e))}</span>`).join(' ')}</span></div>`).join('') || '<p class="muted">None for this filter.</p>'}</section>
        <section class="panel"><h2>Group items per edition</h2><div class="legend"><span><span class="dot dot-mmc"></span>MMC Group sections</span><span><span class="dot dot-ab"></span>Albukhary Group sections</span></div>${stackedBars(cols, { label: 'Weekly items per edition by group' })}
          ${ARCHIVED_TABS.has('indicators') ? '' : `<h3>Macro series</h3><div class="grid">${t.indicators.slice(0, 4).map((i) => `<div class="spark-card"><div class="t">${esc(i.label)}</div>${sparkline(i.series, { label: i.label, unit: i.unit, h: 60 })}</div>`).join('')}</div>
          <p class="tiny muted">See Macro Indicators for all validated series.</p>`}</section>
      </div>`
    wireFilterBar(view)
  }
}

// ------------------------------------------------------------------- ask
const SUGGESTIONS = [
  'What are the latest developments affecting MMC Ports?',
  'What has changed for Malakoff this week?',
  'What are the implications of recent freight and shipping developments for PTP?',
  'What regulatory changes should MMC management monitor?',
  'Summarise the key developments in Gas Malaysia over the past month.',
  'What is the latest coverage of Proton?',
]
function evidenceCard(e) {
  const label = { daily_highlight: 'Daily · key highlight', daily_media: 'Daily · media record', daily_front_page: 'Daily · front page', weekly_item: 'Weekly · news item', weekly_watch: 'Weekly · watchlist', weekly_pulse: 'Weekly · Macro Pulse', daily_digest: 'Daily · wider news' }[e.kind]
  return `<div class="evidence"><div class="row"><span class="chip ${e.report_type === 'daily' ? 'chip-mmc' : 'chip-grey'}">${esc(label)}</span><span class="small muted">Edition ${esc(fmtDate(e.edition_date))}</span>${e.is_demo ? '<span class="chip chip-demo">demo</span>' : ''}${(e.companies || []).filter((c) => S.companies[c]).slice(0, 3).map((c) => `<span class="chip ${wsOfCompany(c) === 'albukhary' ? 'chip-ab' : 'chip-mmc'}">${esc(companyName(c))}</span>`).join('')}</div>
    <h4>${esc(e.title)}</h4>${e.body ? `<p class="small" style="margin:.2rem 0">${esc(e.body)}</p>` : ''}
    ${e.extra.map((x) => `<p class="small" style="margin:.25rem 0"><b>${esc(x.label)}:</b> ${esc(x.text)}</p>`).join('')}
    <div class="story-meta"><span>Source: ${esc(e.source || 'not stated')}</span>${safeUrl(e.url) ? linkOut(e.url, 'Original') : ''}<a href="#/${esc(e.report_type)}/${esc(e.edition_id)}/report" data-anchor="${esc(e.anchor)}">Open in report →</a></div></div>`
}
function askFilters(prefix) {
  const comps = Object.values(S.companies)
  return `<div class="filterbar">
    <select class="input" id="${prefix}Type" aria-label="Report type"><option value="">Daily and Weekly</option>${S.me.report_types.map((t) => `<option value="${t}">${t === 'daily' ? 'Daily Brief only' : 'Weekly Brief only'}</option>`).join('')}</select>
    <select class="input" id="${prefix}Group" aria-label="Group"><option value="">All groups</option>${S.me.workspaces.map((w) => `<option value="${w}">${w === 'mmc' ? 'MMC Group' : 'Albukhary Group'}</option>`).join('')}</select>
    <select class="input" id="${prefix}Co" aria-label="Company"><option value="">All companies</option>${comps.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
    <label class="small muted">From <input class="input" type="date" id="${prefix}From"></label><label class="small muted">To <input class="input" type="date" id="${prefix}To"></label></div>`
}
const readFilters = (p) => ({ report_type: $(`#${p}Type`).value, group: $(`#${p}Group`).value, company: $(`#${p}Co`).value, from: $(`#${p}From`).value, to: $(`#${p}To`).value })
function wireOpenInReport(root) {
  $$('[data-anchor]', root).forEach((a) => a.addEventListener('click', () => { const id = a.dataset.anchor; setTimeout(() => scrollToAnchor(id), 400) }))
}
function renderAsk(view) {
  view.innerHTML = `<div class="hero"><div><div class="eyebrow">Ask the Brief</div><h1>Ask about approved Daily and Weekly editions</h1>
    <p>Answers are retrieved from published editions you are authorised to read, with the edition date and source for every item. Nothing is generated or inferred; if the evidence is thin, you will be told.</p></div></div>
    <section class="panel"><form id="askForm" class="ask-box"><label class="sr-only" for="askQ">Question</label><input class="input" id="askQ" maxlength="300" placeholder="e.g. What are the latest developments affecting MMC Ports?" autocomplete="off"><button class="btn btn-primary" type="submit">Ask</button></form>
      ${askFilters('ask')}
      <div class="suggest">${SUGGESTIONS.map((s) => `<button type="button" data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div></section>
    <div id="askOut" style="margin-top:1rem" aria-live="polite"></div>`
  const run = async (q) => {
    if (!q.trim()) return
    $('#askQ').value = q
    const out = $('#askOut'); out.innerHTML = '<p class="muted">Searching approved editions…</p>'
    try {
      const { result: r } = await api('/api/ask', { method: 'POST', body: { question: q, filters: readFilters('ask') } })
      out.innerHTML = `<section class="panel ${r.status === 'answered' ? 'panel-navy' : ''}"><h2>${r.status === 'answered' ? 'What the approved editions say' : 'Not enough information'}</h2>
        ${r.interpretation.length ? `<div class="row" style="margin-bottom:.5rem">${r.interpretation.map((i) => `<span class="chip chip-grey">${esc(i)}</span>`).join('')}</div>` : ''}
        ${r.answer_lines.map((l) => `<p>${esc(l)}</p>`).join('')}
        ${r.timeline.length ? `<h3>Recurring across editions</h3>${r.timeline.map((t) => `<div style="margin:.4rem 0"><b>${esc(t.company_name)}</b><div class="timeline">${t.points.map((p) => `<div class="pt"><a href="#/${esc(p.report_type)}/${esc(p.edition_id)}/report">${esc(fmtShort(p.edition_date))} · ${p.report_type === 'daily' ? 'Daily' : 'Weekly'}</a><br><span class="muted">${esc(p.title.slice(0, 90))}</span></div>`).join('')}</div></div>`).join('')}` : ''}
        <p class="tiny muted" style="margin-bottom:0">Retrieved extracts below are quoted from the editions. Brief/Summary lines are factual extracts; Insight and Implication lines are the editors' analytical interpretation.</p></section>
        ${r.evidence.length ? `<div class="grid" style="margin-top:.8rem">${r.evidence.map(evidenceCard).join('')}</div>` : ''}`
      wireOpenInReport(out)
    } catch (e) { out.innerHTML = `<div class="banner banner-err">${esc(e.message)}</div>` }
  }
  $('#askForm').addEventListener('submit', (e) => { e.preventDefault(); run($('#askQ').value) })
  $$('[data-q]', view).forEach((b) => b.addEventListener('click', () => run(b.dataset.q)))
}

// --------------------------------------------------------------- archive
function renderArchive(view) {
  view.innerHTML = `<div class="hero"><div><div class="eyebrow">Search Archive</div><h1>Find coverage across every edition</h1><p>Ranked matches from all published Daily and Weekly editions available to you.</p></div></div>
    <section class="panel"><form id="arcForm" class="ask-box"><label class="sr-only" for="arcQ">Search</label><input class="input" id="arcQ" placeholder="Keyword, company, publisher…"><button class="btn btn-primary">Search</button></form>${askFilters('arc')}</section>
    <div id="arcOut" style="margin-top:1rem"></div>`
  const run = async () => {
    const f = readFilters('arc'); const p = new URLSearchParams({ q: $('#arcQ').value, ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k === 'report_type' ? 'report_type' : k, v])) })
    const out = $('#arcOut'); out.innerHTML = '<p class="muted">Searching…</p>'
    const r = await api('/api/search?' + p.toString())
    out.innerHTML = r.hits.length ? `<p class="small muted">${plural(r.hits.length, 'result')}${r.query ? ` for “${esc(r.query)}”` : ' (latest records)'}.</p><div class="table-wrap"><table class="data"><thead><tr><th>Edition</th><th>Type</th><th>Headline / item</th><th>Company</th><th>Source</th></tr></thead><tbody>
      ${r.hits.map((h) => `<tr><td class="nowrap">${esc(fmtShort(h.edition_date))} ${h.is_demo ? '<span class="chip chip-demo">demo</span>' : ''}</td><td class="nowrap small">${h.report_type === 'daily' ? 'Daily' : 'Weekly'}</td><td><a href="#/${esc(h.report_type)}/${esc(h.edition_id)}/report" data-anchor="${esc(h.anchor)}">${esc(h.title === 'Watchlist' ? h.body.slice(0, 140) : h.title)}</a></td><td class="small">${esc((h.companies || []).filter((c) => S.companies[c]).map(companyName).join(', '))}</td><td class="small">${archiveSource(h)}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">No matching records in the editions available to you.</div>'
    wireOpenInReport(out)
  }
  $('#arcForm').addEventListener('submit', (e) => { e.preventDefault(); run() })
  run()
}

// ================================================================= ADMIN
const ADMIN_TABS_ALL = [['editions', 'Editions', 'admin_area'], ['import', 'Import Daily', 'daily_edit'], ['weekly', 'Upload Weekly PDF', 'weekly_edit'], ['taxonomy', 'Companies', 'manage_taxonomy'], ['access', 'Access codes', 'manage_access'], ['analytics', 'Reader analytics', 'view_analytics'], ['indicators', 'Indicators', 'admin_area'], ['notes', 'Notes & feedback', 'view_audit'], ['audit', 'Audit log', 'view_audit']]
const ADMIN_TABS = ADMIN_TABS_ALL.filter((t) => !ARCHIVED_TABS.has(t[0]))
async function renderAdmin(view) {
  const tabs = ADMIN_TABS.filter(([, , p]) => can(p))
  if (!tabs.some(([k]) => k === S.adminTab)) S.adminTab = tabs[0][0]
  view.innerHTML = `<div class="hero"><div><div class="eyebrow">Administration</div><h1>Report management</h1><p>Roles: ${S.me.roles.map((r) => `<span class="chip chip-grey">${esc(r.replace('_', ' '))}</span>`).join(' ')}</p></div></div>
    <div class="subnav" role="group">${tabs.map(([k, l]) => `<button type="button" data-a="${k}" aria-pressed="${S.adminTab === k}">${l}</button>`).join('')}</div><div id="adminView"></div>`
  $$('[data-a]', view).forEach((b) => b.addEventListener('click', () => { S.adminTab = b.dataset.a; renderAdmin(view) }))
  const av = $('#adminView')
  try {
    if (ARCHIVED_TABS.has(S.adminTab)) S.adminTab = 'editions'
    await ({ editions: adminEditions, import: adminImport, weekly: adminWeekly, taxonomy: adminTaxonomy, access: adminAccess, analytics: adminAnalytics, indicators: adminIndicators, notes: adminNotes, audit: adminAudit }[S.adminTab])(av)
    addTableFilters(av)
    // Tables drawn later (previews, re-renders) get their filter too.
    if (!av._tblObs) { av._tblObs = new MutationObserver(() => addTableFilters(av)); av._tblObs.observe(av, { childList: true, subtree: true }) }
  } catch (e) { av.innerHTML = `<div class="banner banner-err">${esc(e.message)}</div>` }
}
const STATUS_LABEL = { draft: 'Draft', in_review: 'In review', approved: 'Approved — not yet published', published: 'Published', placeholder: 'Placeholder' }
async function refreshBoot() { S.boot = await api('/api/bootstrap'); S.cache = {} }

async function adminEditions(av) {
  const { editions: rows } = await api('/api/admin/editions')
  av.innerHTML = `<section class="panel"><h2>Editions</h2><p class="small muted">Readers only ever see the last published version. Editing creates a new draft that must be submitted, approved and published again; the published version stays live meanwhile.</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>Edition</th><th>Type</th><th>Working copy</th><th>Readers see</th><th>Updated</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><b>${esc(r.type === 'daily' ? fmtDate(r.edition_date, { dow: true }) : r.title)}</b><br><span class="tiny muted">${esc(r.id)}</span></td><td>${r.type === 'daily' ? 'Daily' : 'Weekly'}</td>
      <td><span class="chip ${r.status === 'published' ? 'chip-ok' : r.status === 'placeholder' ? 'chip-demo' : 'chip-grey'}">${STATUS_LABEL[r.status] || esc(r.status)}</span> <span class="tiny muted">v${r.version}</span>${r.is_demo ? ' <span class="chip chip-demo">demo</span>' : ''}</td>
      <td>${r.withdrawn ? '<span class="chip chip-danger">Withdrawn</span>' : r.has_published ? `v${r.published_version}` : '<span class="muted small">Nothing published</span>'}</td>
      <td class="small">${esc(fmtTs(r.updated_at))}</td><td><button class="btn btn-sm" data-open="${esc(r.id)}">Manage</button></td></tr>`).join('')}</tbody></table></div></section>`
  $$('[data-open]', av).forEach((b) => b.addEventListener('click', () => openEditionManager(b.dataset.open, () => adminEditions(av))))
}

async function openEditionManager(id, onDone) {
  const r = await api(`/api/admin/edition/${encodeURIComponent(id)}`)
  const e = r.edition
  const canEd = can(e.type === 'daily' ? 'daily_edit' : 'weekly_edit'), canPub = can(e.type === 'daily' ? 'daily_publish' : 'weekly_publish')
  const actions = []
  if (canEd && e.status === 'draft') actions.push(['submit', 'Submit for approval', 'btn-primary'])
  if (canPub && e.status === 'in_review') actions.push(['approve+publish', 'Approve & publish to readers', 'btn-primary'], ['approve', 'Approve only', ''], ['return', 'Return to draft', ''])
  if (canPub && e.status === 'draft' && canEd) actions.push(['submit+approve+publish', 'Submit, approve & publish', ''])
  if (canPub && e.status === 'approved') actions.push(['publish', 'Publish to readers', 'btn-primary'], ['return', 'Return to draft', ''])
  if (canPub && e.published_version && !e.withdrawn) actions.push(['withdraw', 'Withdraw from readers', 'btn-danger'])
  if (canPub && e.withdrawn) actions.push(['restore', 'Restore for readers', ''])
  const m = modal(`<div class="row"><h2 style="font-size:1.2rem">${esc(e.title)} — ${esc(fmtDate(e.edition_date, { dow: true }))}</h2><span class="spacer"></span><button class="btn btn-sm" data-close>Close</button></div>
    <p class="small muted">Working copy: <b>${STATUS_LABEL[e.status]}</b> v${e.version} · Readers see: ${e.withdrawn ? 'withdrawn' : e.published_version ? 'v' + e.published_version : 'nothing'} ${e.submitted_by ? `· submitted by ${esc(e.submitted_by)}` : ''} ${e.approved_by ? `· approved by ${esc(e.approved_by)}` : ''}</p>
    ${r.issues.length ? `<div class="banner banner-err"><span><b>Must fix before publishing:</b><br>${r.issues.map(esc).join('<br>')}</span></div>` : ''}
    <div class="row" style="margin:.8rem 0">${actions.map(([a, l, c]) => `<button class="btn ${c}" data-act="${a}">${l}</button>`).join('')}</div>
    ${canEd && e.type === 'daily' ? `<div class="row" style="margin-top:.6rem"><h3 style="margin:0">Key highlights in this draft</h3><span class="spacer"></span><button class="btn btn-sm btn-primary" id="mgrAdd">+ Add news</button></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Group</th><th>Headline</th><th>Added</th><th></th></tr></thead><tbody>${(e.data.highlights || []).map((h) => `<tr><td class="small">${esc(GROUP_LABEL[h.group] || h.group)}</td><td>${esc(h.headline)}<br><span class="tiny muted">${esc(h.publisher || '')} · ${esc(h.article_date || 'date not stated')}</span></td><td class="small">${h.added_by ? 'Add news · ' + esc(h.added_by) : 'GSC report'}</td><td><button class="btn btn-sm" data-rmhl="${esc(h.id)}">Remove</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No highlights yet.</td></tr>'}</tbody></table></div>` : ''}
    ${canEd ? `<details style="margin-top:.8rem"><summary class="small"><b>Advanced: edit content (JSON)</b></summary><h3>Edit content (JSON)</h3><p class="tiny muted">Correct headlines, company tags, Brief/Insight, links or clusters. Set <code>"ai_reviewed": true</code> on any AI-drafted item after checking it. Saving creates a new draft version.</p>
    <textarea class="input" id="edJson" rows="18" spellcheck="false">${esc(JSON.stringify(e.data, null, 2))}</textarea>
    <div class="row" style="margin-top:.5rem"><input class="input" id="edNote" placeholder="Change note (e.g. corrected company tag)" style="flex:1"><button class="btn btn-primary" id="edSave">Save as new draft</button></div></details>` : ''}
    <h3>Revision history</h3><div class="table-wrap" style="max-height:220px;overflow:auto"><table class="data"><thead><tr><th>Version</th><th>Action</th><th>By</th><th>When</th><th></th></tr></thead><tbody>
    ${r.revisions.map((v) => `<tr><td>v${v.version}</td><td>${esc(v.action)} <span class="tiny muted">${esc(v.status)}</span></td><td>${esc(v.actor)}</td><td class="small">${esc(fmtTs(v.ts))}</td><td>${canPub && v.status === 'published' && v.version !== e.published_version ? `<button class="btn btn-sm" data-revert="${v.version}">Restore this published version</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`)
  const close = () => { m.remove(); onDone && onDone() }
  $('[data-close]', m).addEventListener('click', close)
  $$('[data-act]', m).forEach((b) => b.addEventListener('click', async () => {
    try {
      // Several steps in one click (e.g. approve and publish) run in order and stop at the first error.
      let res = {}
      for (const step of b.dataset.act.split('+')) res = await api(`/api/admin/edition/${encodeURIComponent(id)}/${step}`, { method: 'POST', body: {} })
      const live = /publish/.test(b.dataset.act)
      toast(`${b.textContent} — done.${live ? ' Readers can see it now.' : b.dataset.act === 'approve' ? ' Not yet visible to readers: press “Publish to readers”.' : ''}${res.warnings?.length ? ' ' + res.warnings.join(' ') : ''}`, 6000)
      await refreshBoot(); m.remove(); openEditionManager(id, onDone)
    } catch (err) { toast(err.message + (err.data?.issues ? ' ' + err.data.issues.join(' ') : ''), 6000) }
  }))
  $$('[data-revert]', m).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`Show readers published version v${b.dataset.revert} again?`)) return
    try { await api(`/api/admin/edition/${encodeURIComponent(id)}/revert`, { method: 'POST', body: { version: +b.dataset.revert } }); toast('Readers now see the restored version.'); await refreshBoot(); m.remove(); openEditionManager(id, onDone) } catch (err) { toast(err.message) }
  }))
  $('#mgrAdd', m)?.addEventListener('click', () => { m.remove(); openAddNews(e.edition_date, () => openEditionManager(id, onDone)) })
  $$('[data-rmhl]', m).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Remove this highlight from the draft? Readers keep seeing the published version until the draft is published.')) return
    try { await api(`/api/admin/daily/${encodeURIComponent(id)}/highlight/${encodeURIComponent(b.dataset.rmhl)}/remove`, { method: 'POST', body: {} }); toast('Removed from the draft.'); await refreshBoot(); m.remove(); openEditionManager(id, onDone) } catch (err) { toast(err.message, 6000) }
  }))
  $('#edSave', m)?.addEventListener('click', async () => {
    let data
    try { data = JSON.parse($('#edJson', m).value) } catch (err) { return toast('The JSON is not valid: ' + err.message, 6000) }
    try { const res = await api(`/api/admin/edition/${encodeURIComponent(id)}`, { method: 'PUT', body: { data, note: $('#edNote', m).value } }); toast(`Saved as draft v${res.version}.`); await refreshBoot(); m.remove(); openEditionManager(id, onDone) } catch (err) { toast(err.message, 6000) }
  })
}

function previewHtml(p) {
  const d = p.data
  const GL = GROUP_LABEL
  return `<div class="grid g2" style="margin-top:1rem">
    <section class="panel"><h2>Detected</h2><p>Edition date: <b>${p.edition_date ? esc(fmtDate(p.edition_date, { dow: true })) : '<span style="color:var(--danger)">not found</span>'}</b><br><span class="tiny muted">${esc(p.edition_date_source || '')}</span></p>
      <div class="kpis" style="grid-template-columns:repeat(3,1fr)"><div class="kpi"><div class="v">${p.stats.highlights}</div><div class="l">Highlights</div></div><div class="kpi"><div class="v">${p.stats.mmc_table + p.stats.others_table}</div><div class="l">${T('Media records')}</div></div><div class="kpi"><div class="v">${p.stats.front_page}</div><div class="l">Front-page</div></div></div>
      ${d.takeaways?.length ? `<p class="small">+ ${d.takeaways.length} key takeaway line(s)</p>` : ''}</section>
    <section class="panel"><h2>Checks <span class="chip chip-grey">${p.flags.length}</span></h2><ul class="flags">${p.flags.map((f) => `<li class="${f.level}"><b>${esc(f.where)}</b> — ${esc(f.message)}</li>`).join('') || '<li class="info">No issues found.</li>'}</ul></section></div>
    <section class="panel" style="margin-top:1rem"><h2>Parsed highlights</h2><div class="table-wrap"><table class="data"><thead><tr><th>Group</th><th>Headline</th><th>Company</th><th>Brief / Insight</th><th>Link</th></tr></thead><tbody>
      ${d.highlights.map((h) => `<tr><td class="small">${esc(GL[h.group])}</td><td><b>${esc(h.headline)}</b> ${h.lang !== 'en' ? `<span class="lang">${LANG[h.lang] || esc(h.lang)}</span>` : ''}<br><span class="tiny muted">${esc(h.publisher || 'publisher not stated')} · ${h.article_date ? esc(fmtDate(h.article_date)) : 'date not stated'}</span></td><td class="small">${esc(h.company_ids.map(companyName).join(', ') || '—')}</td><td class="small">${esc(h.brief.slice(0, 140))}${h.brief.length > 140 ? '…' : ''}<br><i>${esc(h.insight.slice(0, 100))}${h.insight.length > 100 ? '…' : ''}</i></td><td>${safeUrl(h.url) ? '✓' : '—'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">None</td></tr>'}</tbody></table></div>
      ${d.mmc_table.length + d.others_table.length ? `<h3>Media records</h3><div class="table-wrap"><table class="data"><thead><tr><th>Table</th><th>Date</th><th>Headline</th><th>Company</th><th>Media</th></tr></thead><tbody>${[...d.mmc_table.map((r) => ['MMC', r]), ...d.others_table.map((r) => ['Others', r])].map(([t, r]) => `<tr><td>${t}</td><td>${esc(r.date)}</td><td>${esc(r.headline)}</td><td>${r.company_id ? esc((r.company_ids || [r.company_id]).map(companyName).join(', ')) : `<span class="chip chip-demo">${esc(r.company_label || 'blank')}</span>`}</td><td>${esc(r.media)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${p.unparsed.length ? `<h3>Lines not recognised (${p.unparsed.length})</h3><pre class="small" style="white-space:pre-wrap;background:var(--surface-2);padding:.6rem;border-radius:8px;max-height:200px;overflow:auto">${esc(p.unparsed.join('\n'))}</pre>` : ''}</section>`
}

function adminImport(av) {
  av.innerHTML = `<section class="panel"><h2>Import a GSC daily report</h2>
    <p class="small muted">Paste the report email body (keep the headings, Brief/Insight lines and tables), or upload the email as .txt, .eml, .html or PDF. You will see a preview with checks before anything is saved. Email headers and distribution lists are discarded. Original wording, languages and links are preserved.</p>
    <div class="row" style="margin-bottom:.6rem"><label class="field">Edition date (optional — read from the report if blank)<input class="input" type="date" id="impDate" value="${esc(S.importDate || '')}"></label>
      <label class="field">Or upload a file<input class="input" type="file" id="impFile" accept=".txt,.eml,.html,.htm,.pdf"></label></div>
    <textarea class="input" id="impText" rows="14" placeholder="A. Key highlights for MMC Group&#10;&#10;1. Headline&#10;Brief: …&#10;Insight: …&#10;&#10;MMC GROUP OF COMPANIES&#10;Date&#9;Headline&#9;Company&#9;Media Title&#10;…"></textarea>
    <div class="row" style="margin-top:.6rem"><button class="btn" id="impPrev">Preview</button><button class="btn btn-primary" id="impSave" disabled>Save as draft</button><span class="small muted" id="impMsg"></span></div></section>
    <div id="impOut"></div>
    <section class="panel" style="margin-top:1rem" id="isPanel"><h2>Add an Isentia news alert</h2>
      <p class="small muted">Upload the Isentia Malaysia daily alert email as .eml (in Outlook on the web or new Outlook: ⋯ → Download; or drag it out of Outlook for Mac), or as a saved HTML page. Its records go into the media tables of the Brief for each article’s date: MMC companies to <i>MMC Group Company Media Coverage</i>, Al Bukhary companies to <i>Other Albukhary Group Media Coverage</i>. Weekend articles go to Monday’s Brief and keep their own date. Records already in a Brief are skipped. The email’s recipient list and Outlook link wrappers are removed. Highlights stay GSC’s to write. Saving creates drafts; readers see nothing until a Brief is approved and published.</p>
      <div class="row" style="margin-bottom:.6rem"><label class="field">Alert email<input class="input" type="file" id="isFile" accept=".eml,.html,.htm,.mht,.mhtml"></label>
        <label class="field" style="flex-direction:row;align-items:center;gap:.45rem"><input type="checkbox" id="isStake"> Include Stakeholders News (TNB, MRT, Indah Water …)</label></div>
      <div class="row"><button class="btn" id="isPrev">Preview</button><button class="btn btn-primary" id="isSave" disabled>Add to Briefs as drafts</button></div>
      <div id="isOut" style="margin-top:.8rem"></div></section>
    <section class="panel" style="margin-top:1rem"><h2>Add the wider news digest</h2>
      <p class="small muted">Paste the wider news (text or the email body), or upload it as PDF, .eml, .html or .txt. You will see a preview with checks before anything is saved. Each article goes to the Brief with its own date, as a separate, labelled section — never mixed into GSC's highlights. Articles from a weekend or holiday go to the next Brief and keep their own date. Saving creates a draft; readers see nothing until it is approved and published.</p>
      <div class="row" style="margin-bottom:.6rem"><label class="field">Upload a file<input class="input" type="file" id="wnFile" accept=".pdf,.eml,.html,.htm,.txt"></label>
        <label class="field">Only add to the Brief for (optional)<input class="input" type="date" id="wnOnly" value="${esc(S.importDate || '')}"></label></div>
      <textarea class="input" id="wnText" rows="10" placeholder="Monday 21 December 2026&#10;&#10;1. Headline&#10;What happened · …&#10;Impact · …&#10;Source · Publisher · 20 Dec 2026"></textarea>
      <div class="row" style="margin-top:.6rem"><button class="btn" id="wnPrev">Preview</button><button class="btn btn-primary" id="wnSave" disabled>Add to editions</button></div>
      <div id="wnOut" style="margin-top:.8rem"></div></section>`
  const wnSend = async (mode) => {
    const f = $('#wnFile').files[0], only = $('#wnOnly').value ? 'D-' + $('#wnOnly').value : ''
    if (f) { const fd = new FormData(); fd.append('file', f); fd.append('mode', mode); fd.append('only', only); return api('/api/admin/daily/digest', { method: 'POST', body: fd, allowError: true }) }
    if (!$('#wnText').value.trim()) { toast('Paste the wider news, or choose a file.'); return null }
    return api('/api/admin/daily/digest', { method: 'POST', body: { text: $('#wnText').value, mode, only }, allowError: true })
  }
  $('#wnPrev').addEventListener('click', async () => {
    const r = await wnSend('preview'); if (!r) return
    if (!r.ok) return toast(r.error || 'Preview failed', 5000)
    const p = r.preview
    $('#wnSave').disabled = p.flags.some((f) => f.level === 'error') || !p.plan.some((x) => /^(add|remove)/.test(x.action))
    $('#wnOut').innerHTML = `<div class="grid g2"><div><h3 style="margin-top:0">${p.stats.items} items over ${plural(p.stats.days, 'day')}</h3><table class="data"><thead><tr><th>Edition</th><th class="num">Items</th><th>Action</th></tr></thead><tbody>${p.plan.map((x) => `<tr><td>${esc(fmtDate(x.date, { dow: true }))}</td><td class="num">${x.items}</td><td class="small">${esc(x.action)}</td></tr>`).join('')}</tbody></table></div>
      <div><h3 style="margin-top:0">Checks</h3><ul class="flags">${p.flags.map((f) => `<li class="${f.level}"><b>${esc(f.where)}</b> — ${esc(f.message)}</li>`).join('') || '<li class="info">No issues found.</li>'}</ul></div></div>`
  })
  $('#wnSave').addEventListener('click', async () => {
    const r = await wnSend('save'); if (!r) return
    if (!r.ok) return toast(r.error || 'Save failed', 6000)
    toast(`Wider news items added to ${plural(r.saved.length, 'edition')} as new drafts. Submit them for approval from Editions.`, 6000)
    await refreshBoot(); S.adminTab = 'editions'; renderAdmin($('#view'))
  })
  const isSend = async (mode) => {
    const f = $('#isFile').files[0]
    if (!f) { toast('Choose the Isentia alert email (.eml).'); return null }
    const fd = new FormData(); fd.append('file', f); fd.append('mode', mode); fd.append('stakeholders', $('#isStake').checked ? '1' : '0')
    return api('/api/admin/daily/isentia', { method: 'POST', body: fd, allowError: true })
  }
  const isShow = (p) => {
    const acts = p.plan.filter((x) => x.add)
    $('#isSave').disabled = p.flags.some((f) => f.level === 'error') || !acts.length
    $('#isOut').innerHTML = `<div class="grid g2"><div><h3 style="margin-top:0">${p.total} records${p.alert_date ? ' · alert of ' + esc(fmtDate(p.alert_date)) : ''}</h3>
      <p class="small muted">${Object.entries(p.sections).map(([k, n]) => `${esc(k)}: ${n}`).join(' · ')}</p>
      <table class="data"><thead><tr><th>Brief</th><th class="num">New</th><th class="num">MMC</th><th class="num">Albukhary</th><th>Action</th></tr></thead><tbody>${p.plan.map((x) => `<tr><td>${esc(fmtDate(x.date, { dow: true }))}</td><td class="num">${x.add}</td><td class="num">${x.mmc}</td><td class="num">${x.albukhary}</td><td class="small">${esc(x.action)}</td></tr>`).join('')}</tbody></table></div>
      <div><h3 style="margin-top:0">Checks</h3><ul class="flags">${p.flags.map((f) => `<li class="${f.level}"><b>${esc(f.where)}</b> — ${esc(f.message)}</li>`).join('') || '<li class="info">No issues found.</li>'}</ul></div></div>
      <details style="margin-top:.6rem"><summary class="small"><b>Records read from the email (${p.sample.length})</b></summary><div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>Headline</th><th>Company</th><th>Media</th><th>Section</th></tr></thead><tbody>${p.sample.map((r) => `<tr><td class="nowrap">${esc(fmtShort(r.date))}</td><td>${esc(r.headline)}</td><td class="small">${r.company ? esc(r.company) : `<span class="warn-t" title="Not in the company list">${esc(r.company_label)} ⚠</span>`}</td><td class="small">${esc(r.media)}</td><td class="small muted">${esc(r.section)}</td></tr>`).join('')}</tbody></table></div></details>`
  }
  $('#isPrev').addEventListener('click', async () => {
    const r = await isSend('preview'); if (!r) return
    if (!r.ok) { if (r.preview) isShow(r.preview); return toast(r.error || 'Preview failed', 6000) }
    isShow(r.preview)
  })
  $('#isStake').addEventListener('change', () => { $('#isSave').disabled = true; $('#isOut').innerHTML = '<p class="small muted">Preview again to see the change.</p>' })
  $('#isSave').addEventListener('click', async () => {
    const r = await isSend('save'); if (!r) return
    if (!r.ok) return toast(r.error || 'Save failed', 6000)
    toast(`Isentia records added to ${plural(r.saved.length, 'Brief')} as drafts. Review and submit them from Editions.`, 7000)
    await refreshBoot(); S.adminTab = 'editions'; renderAdmin($('#view'))
  })
  if (S.importFocus) {
    const el = S.importFocus === 'wn' ? $('#wnText') : S.importFocus === 'isentia' ? $('#isFile') : $('#impText'); S.importFocus = ''
    setTimeout(() => { el.closest('.panel').scrollIntoView({ behavior: 'smooth', block: 'start' }); el.focus({ preventScroll: true }) }, 50)
  }
  let last = null
  const send = async (mode, replace = false) => {
    const file = $('#impFile').files[0]
    if (file) {
      const fd = new FormData(); fd.append('file', file); fd.append('mode', mode); fd.append('edition_date', $('#impDate').value); fd.append('replace', String(replace))
      return api('/api/admin/daily/import-file', { method: 'POST', body: fd, allowError: true })
    }
    return api('/api/admin/daily/import', { method: 'POST', body: { text: $('#impText').value, edition_date: $('#impDate').value, mode, replace }, allowError: true })
  }
  $('#impPrev').addEventListener('click', async () => {
    const r = await send('preview')
    if (!r.ok) return toast(r.error || 'Preview failed', 5000)
    last = r
    const blocking = r.preview.flags.some((f) => f.level === 'error')
    $('#impSave').disabled = blocking
    $('#impMsg').innerHTML = blocking ? '<span style="color:var(--danger)">Fix the errors before saving.</span>' : r.existing ? `An edition for this date exists (${esc(STATUS_LABEL[r.existing.status] || r.existing.status)}${r.existing.is_demo ? ', demo content' : ''}${r.existing.identical ? ', identical content' : ''}). Saving replaces its working copy; readers keep the published version until the new one is published.` : 'Will create a new draft edition.'
    $('#impOut').innerHTML = previewHtml(r.preview)
  })
  $('#impSave').addEventListener('click', async () => {
    let r = await send('save')
    if (r.needs_confirmation) { if (!confirm('An edition for this date already exists. Replace its working copy with this import?')) return; r = await send('save', true) }
    if (!r.ok) return toast(r.error || 'Save failed', 6000)
    toast(r.unchanged ? r.message : `Saved as draft ${r.edition_id}. Submit it for approval from Editions.`, 5000)
    S.importDate = ''
    await refreshBoot()
    S.adminTab = 'editions'; renderAdmin($('#view'))
  })
}

function adminWeekly(av) {
  av.innerHTML = `<section class="panel"><h2>Upload a Weekly Brief PDF</h2>
    <p class="small muted">The reporting date and period are read from the PDF's own text, never the upload date. Content is extracted into the MMC weekly template as a <b>draft</b> for review. If the PDF does not match the template, or extraction is not configured, nothing is saved and you will see why.</p>
    <div class="row"><input class="input" type="file" id="wkFile" accept="application/pdf"><button class="btn btn-primary" id="wkGo">Upload and extract</button></div><div id="wkOut" style="margin-top:.8rem"></div></section>`
  $('#wkGo').addEventListener('click', async () => {
    const f = $('#wkFile').files[0]; if (!f) return toast('Choose a PDF first.')
    const fd = new FormData(); fd.append('file', f)
    $('#wkOut').innerHTML = '<p class="muted">Reading the PDF… this can take up to a minute.</p>'
    const r = await api('/api/admin/weekly/upload', { method: 'POST', body: fd, allowError: true })
    $('#wkOut').innerHTML = r.ok ? `<div class="banner banner-info">Draft ${esc(r.edition_id)} created with ${r.items} items (detected: ${esc(r.detected.evidence)}). ${r.warnings.map(esc).join(' ')}</div>` : `<div class="banner banner-err">${esc(r.error)}${r.detected?.evidence ? `<br>Detected: ${esc(r.detected.evidence)}` : ''}</div>`
    if (r.ok) await refreshBoot()
  })
}

async function adminTaxonomy(av) {
  const { companies } = await api('/api/admin/companies')
  const sectors = S.boot.sectors
  av.innerHTML = `<section class="panel"><h2>Company taxonomy</h2><p class="small muted">Aliases map spelling variants to one company. Source labels in reports are always kept as supplied; unmapped labels are flagged, never reassigned. Items marked “to confirm” need GSC confirmation of group membership.</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>Company</th><th>Group</th><th>Parent</th><th>Sector</th><th>Aliases</th><th></th></tr></thead><tbody>
    ${companies.map((c) => `<tr><td><b>${esc(c.name)}</b><br><span class="tiny muted">${esc(c.id)}</span>${c.confirmed ? '' : ' <span class="chip chip-demo">to confirm</span>'}</td><td>${c.group_id === 'mmc' ? 'MMC' : c.group_id === 'albukhary' ? 'Albukhary' : 'External'}</td><td class="small">${esc(c.parent ? companies.find((x) => x.id === c.parent)?.name || c.parent : '')}</td><td class="small">${esc(sectors.find((s) => s.id === c.sector)?.name || c.sector)}</td><td class="small">${esc(c.aliases.join(', '))}</td><td><button class="btn btn-sm" data-edit="${esc(c.id)}">Edit</button></td></tr>`).join('')}</tbody></table></div>
    <button class="btn" id="coAdd" style="margin-top:.6rem">Add company</button></section>`
  const edit = (c) => {
    c = c || { id: '', name: '', group_id: 'mmc', parent: '', sector: '', aliases: [], sort_order: 500, confirmed: 0 }
    const m = modal(`<h2 style="font-size:1.15rem">${c.id ? 'Edit' : 'Add'} company</h2><div class="grid g2" style="margin-top:.8rem">
      <label class="field">ID<input class="input" id="cId" value="${esc(c.id)}" ${c.id ? 'readonly' : ''} placeholder="e.g. mmc_ports"></label><label class="field">Name<input class="input" id="cName" value="${esc(c.name)}"></label>
      <label class="field">Group<select class="input" id="cGroup">${['mmc', 'albukhary', 'external'].map((g) => `<option ${c.group_id === g ? 'selected' : ''} value="${g}">${g}</option>`).join('')}</select></label>
      <label class="field">Parent<select class="input" id="cParent"><option value="">—</option>${companies.map((x) => `<option value="${esc(x.id)}" ${c.parent === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label class="field">Sector<select class="input" id="cSector"><option value="">—</option>${sectors.map((s) => `<option value="${esc(s.id)}" ${c.sector === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label class="field">Sort order<input class="input" id="cSort" type="number" value="${c.sort_order}"></label></div>
      <label class="field" style="margin-top:.6rem">Aliases (comma separated)<input class="input" id="cAlias" value="${esc(c.aliases.join(', '))}"></label>
      <label class="row small" style="margin-top:.6rem"><input type="checkbox" id="cConf" ${c.confirmed ? 'checked' : ''}> Group membership confirmed with GSC</label>
      <div class="row" style="margin-top:1rem"><button class="btn btn-primary" id="cSave">Save</button><button class="btn" data-x>Cancel</button></div>`)
    $('[data-x]', m).addEventListener('click', () => m.remove())
    $('#cSave', m).addEventListener('click', async () => {
      try {
        await api(`/api/admin/companies/${encodeURIComponent($('#cId', m).value.trim())}`, { method: 'PUT', body: { name: $('#cName', m).value, group_id: $('#cGroup', m).value, parent: $('#cParent', m).value, sector: $('#cSector', m).value, aliases: $('#cAlias', m).value.split(','), sort_order: $('#cSort', m).value, confirmed: $('#cConf', m).checked } })
        m.remove(); toast('Saved.'); await refreshBoot(); S.companies = Object.fromEntries(S.boot.companies.map((x) => [x.id, x])); adminTaxonomy(av)
      } catch (e) { toast(e.message) }
    })
  }
  $$('[data-edit]', av).forEach((b) => b.addEventListener('click', () => edit(companies.find((c) => c.id === b.dataset.edit))))
  $('#coAdd').addEventListener('click', () => edit(null))
}

const ROLE_LABEL = { reader: 'Reader', gsc_editor: 'GSC Editor', gsc_approver: 'GSC Approver / Publisher', mv_editor: 'Maida Vale Editor / Publisher', workspace_admin: 'Workspace Admin', platform_admin: 'Platform Admin' }
async function adminAccess(av) {
  const [{ codes }, { sessions }, { domains }] = await Promise.all([api('/api/admin/codes'), api('/api/admin/sessions'), api('/api/admin/settings/domains')])
  const grantForm = (c = {}) => `<div class="grid g3">
    <div><div class="eyebrow">Roles</div><div class="checks" style="flex-direction:column">${Object.entries(ROLE_LABEL).filter(([r]) => r !== 'platform_admin' || S.me.roles.includes('platform_admin')).map(([r, l]) => `<label><input type="checkbox" name="role" value="${r}" ${(c.roles || ['reader']).includes(r) ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
    <div><div class="eyebrow">Company access</div><div class="checks" style="flex-direction:column"><label><input type="checkbox" name="ws" value="mmc" ${(c.workspaces || ['mmc']).includes('mmc') ? 'checked' : ''}> MMC Group</label><label><input type="checkbox" name="ws" value="albukhary" ${(c.workspaces || []).includes('albukhary') ? 'checked' : ''}> Albukhary Group</label></div></div>
    <div><div class="eyebrow">Report types</div><div class="checks" style="flex-direction:column"><label><input type="checkbox" name="rt" value="daily" ${(c.report_types || ['daily', 'weekly']).includes('daily') ? 'checked' : ''}> Daily Brief</label><label><input type="checkbox" name="rt" value="weekly" ${(c.report_types || ['daily', 'weekly']).includes('weekly') ? 'checked' : ''}> Weekly Brief</label></div></div></div>`
  const readGrant = (root) => ({ roles: $$('[name=role]:checked', root).map((x) => x.value), workspaces: $$('[name=ws]:checked', root).map((x) => x.value), report_types: $$('[name=rt]:checked', root).map((x) => x.value) })
  av.innerHTML = `<div class="banner banner-info" style="margin-top:0"><span>Names typed at sign-in are recorded for accountability but are <b>not proof of identity</b>. Use separate codes per audience so they can be rotated or revoked independently. The production identity model is to be agreed with GSC.</span></div>
    <section class="panel" style="margin-top:1rem"><h2>Allowed email domains</h2><p class="small muted">Sign-in needs an email address on one of these domains <b>and</b> a valid access code. Addresses are not verified by email, so this limits who may use a code rather than proving identity.</p>
      <div class="row"><input class="input" id="domList" value="${esc(domains.join(', '))}" style="flex:1;min-width:260px" ${S.me.roles.includes('platform_admin') ? '' : 'readonly'}>${S.me.roles.includes('platform_admin') ? '<button class="btn" id="domSave">Save domains</button>' : ''}</div></section>
    <section class="panel" style="margin-top:1rem"><h2>Create an access code</h2><div id="newGrant">${grantForm()}</div>
      <div class="row" style="margin-top:.8rem"><input class="input" id="newLabel" placeholder="Label, e.g. GSC pilot readers" style="flex:1;min-width:200px"><input class="input" id="newEmail" type="email" placeholder="Personal: only for this email (optional)" style="width:280px" autocomplete="off">${S.me.roles.includes('platform_admin') ? `<input class="input" id="newCustom" placeholder="Chosen code (optional, readers only)" style="width:250px" autocomplete="off">` : ''}<label class="small muted">Expires after <input class="input" id="newDays" type="number" min="0" max="365" value="30" style="width:80px"> days (0 = no expiry)</label><button class="btn btn-primary" id="newGo">Create code</button></div><div id="newOut"></div></section>
    <section class="panel" style="margin-top:1rem"><h2>Access codes</h2><div class="table-wrap"><table class="data"><thead><tr><th>Label</th><th>Roles</th><th>Access</th><th>Code ends</th><th>Last used</th><th class="num">Signed in</th><th></th></tr></thead><tbody>
    ${codes.map((c) => `<tr ${c.active ? '' : 'style="opacity:.55"'}><td><b>${esc(c.label)}</b>${c.bound_email ? `<br><span class="chip chip-mmc" title="Works only with this email">${esc(c.bound_email)}</span>` : ''}<br><span class="tiny muted">by ${esc(c.created_by)} · ${c.expires_at ? 'expires ' + esc(fmtDate(c.expires_at)) : 'no expiry'}</span></td><td class="small">${c.roles.map((r) => esc(ROLE_LABEL[r] || r)).join(', ')}</td><td class="small">${c.workspaces.map((w) => (w === 'mmc' ? 'MMC' : 'Albukhary')).join(' + ')} · ${c.report_types.join(' + ')}</td><td>${c.code_hint ? `<code>…${esc(c.code_hint)}</code>` : '<span class="muted small">chosen code</span>'}</td><td class="small">${c.last_used_at ? esc(fmtTs(c.last_used_at)) : 'never'} (${c.use_count})</td><td class="num">${c.live_sessions}</td>
      <td class="nowrap">${c.active ? `<button class="btn btn-sm" data-c-edit="${esc(c.id)}">Edit</button> <button class="btn btn-sm" data-c-rot="${esc(c.id)}">Rotate</button> <button class="btn btn-sm btn-danger" data-c-rev="${esc(c.id)}">Revoke</button>` : '<span class="chip chip-danger">Revoked</span>'}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No codes yet.</td></tr>'}</tbody></table></div></section>
    <section class="panel" style="margin-top:1rem"><h2>Signed-in sessions</h2><div class="table-wrap"><table class="data"><thead><tr><th>Email / name (self-entered)</th><th>Code</th><th>Device</th><th>Last seen</th><th>Expires</th><th></th></tr></thead><tbody>
    ${sessions.map((s) => `<tr><td>${esc(s.email || '—')}<br><span class="tiny muted">${esc(s.name)}</span></td><td class="small">${esc(s.code_label || (s.code_id === 'bootstrap' ? 'Bootstrap admin' : s.code_id))}</td><td class="small">${esc(s.device)}</td><td class="small">${esc(fmtTs(s.last_seen))}</td><td class="small">${esc(fmtTs(s.expires_at))}</td><td><button class="btn btn-sm btn-danger" data-s-rev="${esc(s.id)}">Sign out</button></td></tr>`).join('')}</tbody></table></div></section>`
  const reveal = (code, note) => { $('#newOut').innerHTML = `<div class="banner banner-info"><span>${esc(note)}<br><span class="code-reveal" id="codeVal">${esc(code)}</span> <button class="btn btn-sm" id="cpy">Copy</button></span></div>`; $('#cpy').addEventListener('click', () => navigator.clipboard.writeText(code).then(() => toast('Copied.'))) }
  $('#domSave')?.addEventListener('click', async () => { try { const r = await api('/api/admin/settings/domains', { method: 'PUT', body: { domains: $('#domList').value.split(/[\s,]+/) } }); toast('Allowed domains: ' + r.domains.join(', ')); adminAccess(av) } catch (e) { toast(e.message, 5000) } })
  $('#newGo').addEventListener('click', async () => {
    try { const r = await api('/api/admin/codes', { method: 'POST', body: { label: $('#newLabel').value, custom_code: $('#newCustom')?.value || '', bound_email: $('#newEmail').value, expires_days: $('#newDays').value, ...readGrant($('#newGrant')) } }); await adminAccess(av); reveal(r.code, r.notice) } catch (e) { toast(e.message, 5000) }
  })
  $$('[data-c-rot]', av).forEach((b) => b.addEventListener('click', async () => { if (!confirm('Issue a new code and sign out everyone using the old one?')) return; try { const r = await api(`/api/admin/codes/${b.dataset.cRot}/rotate`, { method: 'POST', body: {} }); await adminAccess(av); reveal(r.code, r.notice) } catch (e) { toast(e.message) } }))
  $$('[data-c-rev]', av).forEach((b) => b.addEventListener('click', async () => { if (!confirm('Revoke this code and sign out everyone using it?')) return; try { await api(`/api/admin/codes/${b.dataset.cRev}/revoke`, { method: 'POST', body: {} }); toast('Revoked.'); adminAccess(av) } catch (e) { toast(e.message) } }))
  $$('[data-s-rev]', av).forEach((b) => b.addEventListener('click', async () => { await api(`/api/admin/sessions/${b.dataset.sRev}/revoke`, { method: 'POST', body: {} }); toast('Signed out.'); adminAccess(av) }))
  $$('[data-c-edit]', av).forEach((b) => b.addEventListener('click', () => {
    const c = codes.find((x) => x.id === b.dataset.cEdit)
    const m = modal(`<h2 style="font-size:1.15rem">Edit access — ${esc(c.label)}</h2><p class="small muted">Changes apply immediately; current holders are signed out and sign in again under the new access.</p>${grantForm(c)}<div class="row" style="margin-top:1rem"><button class="btn btn-primary" id="gSave">Save</button><button class="btn" data-x>Cancel</button></div>`)
    $('[data-x]', m).addEventListener('click', () => m.remove())
    $('#gSave', m).addEventListener('click', async () => { try { await api(`/api/admin/codes/${c.id}`, { method: 'PUT', body: readGrant(m) }); m.remove(); toast('Saved.'); adminAccess(av) } catch (e) { toast(e.message) } })
  }))
}

function dauChart(rows) {
  const days = [...new Set(rows.map((r) => r.day))].sort()
  if (!days.length) return '<p class="muted">No activity yet.</p>'
  const val = (d, t) => rows.find((r) => r.day === d && r.report_type === t)?.readers || 0
  const W = Math.max(360, days.length * 22), H = 200, bottom = 30, top = 14, left = 28
  const max = Math.max(1, ...days.map((d) => val(d, 'daily') + val(d, 'weekly')))
  const sy = (v) => (v / max) * (H - top - bottom), step = (W - left) / days.length, bw = Math.max(6, step - 6)
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily active readers by report type">`
  for (const t of [0, Math.round(max / 2), max]) s += `<line class="grid" x1="${left}" x2="${W}" y1="${H - bottom - sy(t)}" y2="${H - bottom - sy(t)}"/><text x="${left - 5}" y="${H - bottom - sy(t) + 4}" text-anchor="end">${t}</text>`
  days.forEach((d, i) => {
    const a = val(d, 'daily'), b = val(d, 'weekly'), x = left + i * step + 3
    const tip = `${esc(fmtDate(d, { dow: true }))}<br>Daily Brief readers: <b>${a}</b><br>Weekly Brief readers: <b>${b}</b>`
    if (a) s += `<rect x="${x}" y="${H - bottom - sy(a)}" width="${bw}" height="${sy(a)}" fill="var(--s-mmc)" rx="${b ? 0 : 3}" data-tip="${esc(tip)}"/>`
    if (b) s += `<rect x="${x}" y="${H - bottom - sy(a) - sy(b)}" width="${bw}" height="${Math.max(0, sy(b) - 2)}" fill="var(--s-weekly)" rx="3" data-tip="${esc(tip)}"/>`
    if (i % Math.ceil(days.length / 8) === 0) s += `<text x="${x + bw / 2}" y="${H - bottom + 14}" text-anchor="middle">${esc(fmtShort(d))}</text>`
  })
  return s + '</svg>'
}
async function adminAnalytics(av, opts = { days: 30, sample: true }) {
  const a = await api(`/api/admin/analytics?days=${opts.days}&sample=${opts.sample ? 1 : 0}`)
  const split = Object.fromEntries(a.split.map((x) => [x.report_type, x]))
  const devTotal = a.devices.reduce((s, d) => s + d.readers, 0) || 1
  const maxTerm = Math.max(1, ...a.word_cloud.terms.map((t) => t.n))
  const FEAT = { 'tab:summary': 'Executive Summary', 'tab:report': 'Full Report', 'tab:ask': 'Ask tab', 'tab:trends': 'Trends', 'tab:indicators': 'Macro Indicators', 'tab:archive': 'Search Archive', 'tab:watchlist': 'Watchlist', 'tab:admin': 'Admin', ask: 'Questions asked', search: 'Archive searches', export: 'Exports', share: 'Shares', view_mode: 'View-mode switches' }
  av.innerHTML = `${a.includes_sample ? `<div class="banner banner-demo" style="margin-top:0"><span><b>Includes ${a.sample_events.toLocaleString()} sample events</b> generated for the demonstration. They are flagged in the database and can be removed.</span><span class="spacer"></span><button class="btn btn-sm" id="purge">Remove sample data</button></div>` : ''}
    <div class="filterbar"><div class="seg">${[7, 30, 90].map((d) => `<button data-days="${d}" aria-pressed="${opts.days === d}">${d} days</button>`).join('')}</div><label class="small row"><input type="checkbox" id="incSample" ${opts.sample ? 'checked' : ''}> Include sample data</label><span class="small muted">Window ends ${esc(fmtTs(a.anchor))}</span></div>
    <div class="kpis" style="margin-top:1rem">
      <div class="kpi"><div class="v">${a.active_readers}</div><div class="l">Active readers</div><div class="s">last ${a.days} days</div></div>
      <div class="kpi"><div class="v">${a.weekly_active}</div><div class="l">Weekly active readers</div><div class="s">last 7 days</div></div>
      <div class="kpi"><div class="v"><span class="dot dot-mmc"></span> ${split.daily?.readers || 0}</div><div class="l">Daily Brief readers</div><div class="s">${split.daily?.opens || 0} edition opens</div></div>
      <div class="kpi"><div class="v"><span class="dot dot-weekly"></span> ${split.weekly?.readers || 0}</div><div class="l">Weekly Brief readers</div><div class="s">${split.weekly?.opens || 0} edition opens</div></div>
      <div class="kpi"><div class="v">${a.readers_signed_in}</div><div class="l">Names signed in now</div><div class="s">real sessions</div></div>
    </div>
    <div class="grid g-side" style="margin-top:1rem">
      <section class="panel"><h2>Daily active readers</h2><div class="legend"><span><span class="dot dot-mmc"></span>Daily Brief</span><span><span class="dot dot-weekly"></span>Weekly Brief</span></div><div style="overflow-x:auto">${dauChart(a.dau)}</div>
        <details class="related"><summary>Show as table</summary><div class="table-wrap" style="max-height:240px;overflow:auto;margin-top:.4rem"><table class="data"><thead><tr><th>Day</th><th>Type</th><th class="num">Readers</th></tr></thead><tbody>${a.dau.map((r) => `<tr><td>${esc(r.day)}</td><td>${esc(r.report_type || '—')}</td><td class="num">${r.readers}</td></tr>`).join('')}</tbody></table></div></details></section>
      <section class="panel"><h2>Device categories</h2>${barList(a.devices.map((d) => ({ label: `${d.device} (${Math.round((d.readers / devTotal) * 100)}%)`, value: d.readers })))}
        <h3>Most-viewed companies</h3><p class="tiny muted" style="margin-top:-.3rem">From company filter use.</p>${barList(a.companies.slice(0, 8).map((c) => ({ label: c.name, value: c.n, cls: wsOfCompany(c.company) === 'albukhary' ? 'ab' : '' })))}</section>
    </div>
    <div class="grid g2" style="margin-top:1rem">
      <section class="panel"><h2>Most-used features</h2>${barList(a.features.slice(0, 10).map((f) => ({ label: FEAT[f.feature] || f.feature, value: f.n })))}</section>
      <section class="panel"><h2>Search topics</h2><p class="tiny muted" style="margin-top:-.3rem">Only recognised companies, sectors, indicators and topics are counted — raw questions are never stored. Terms with fewer than ${a.word_cloud.min_count} searches are hidden${a.word_cloud.suppressed ? ` (${a.word_cloud.suppressed} hidden)` : ''}.</p>
        <div class="cloud">${a.word_cloud.terms.map((t) => `<span style="font-size:${(0.85 + (t.n / maxTerm) * 1.5).toFixed(2)}rem;opacity:${(0.55 + (t.n / maxTerm) * 0.45).toFixed(2)}" data-tip="${esc(t.term)}: <b>${t.n}</b> searches">${esc(t.term)}</span>`).join('') || '<span class="muted small" style="font-family:var(--font);font-weight:400">Not enough searches yet.</span>'}</div>
        <details class="related"><summary>Show as table</summary><table class="data" style="margin-top:.4rem"><tbody>${a.word_cloud.terms.map((t) => `<tr><td>${esc(t.term)}</td><td class="num">${t.n}</td></tr>`).join('')}</tbody></table></details></section>
    </div>
    <section class="panel" style="margin-top:1rem"><h2>Edition views</h2>${a.edition_views.length ? barList(a.edition_views.map((e) => ({ label: e.edition_id, value: e.n }))) : '<p class="muted small">No real edition opens recorded yet (sample data does not include edition-level views).</p>'}</section>`
  $$('[data-days]', av).forEach((b) => b.addEventListener('click', () => adminAnalytics(av, { ...opts, days: +b.dataset.days })))
  $('#incSample').addEventListener('change', (e) => adminAnalytics(av, { ...opts, sample: e.target.checked }))
  $('#purge')?.addEventListener('click', async () => { if (!confirm('Delete all sample analytics events?')) return; await api('/api/admin/analytics/purge-sample', { method: 'POST', body: {} }); toast('Sample data removed.'); adminAnalytics(av, { ...opts, sample: false }) })
}
// Friendly groups for audit actions.
const AUDIT_GROUPS = [
  ['signin', 'Sign-in & sign-out', /^(login|logout|session_)/],
  ['reading', 'Reading, exports & shares', /^(news_read|export|share_|attachment_open|ask)/],
  ['editing', 'Editions & content', /^(edition_|ai_draft|weekly_|attachment_upload|indicators_|taxonomy_|translation)/],
  ['access', 'Access & codes', /^(code_|domains_|analytics_)/],
  ['notes', 'Notes & feedback', /^(note|feedback)/],
]
const auditGroup = (a) => (AUDIT_GROUPS.find((g) => g[2].test(a)) || ['other'])[0]
const mytTime = (ts) => { const d = new Date(ts.replace(' ', 'T') + 'Z'); return isNaN(d) ? ts : new Date(d.getTime() + 8 * 3600000).toISOString().replace('T', ' ').slice(0, 16) }
async function adminAudit(av, opts = {}) {
  const qs = new URLSearchParams({ ...(opts.from ? { from: opts.from } : {}), ...(opts.to ? { to: opts.to } : {}) })
  const r = await api('/api/admin/audit?' + qs)
  const f = Object.assign({ kind: '', person: '', group: '', action: '', q: '' }, opts.f || {})
  const people = [...new Map(r.audit.map((x) => [(x.email || x.actor).toLowerCase(), x])).values()]
    .sort((a, b) => (a.actor || a.email).localeCompare(b.actor || b.email))
  const actions = [...new Set(r.audit.map((x) => x.action))].sort()
  const kinds = { staff: 'Staff (admins & editors)', reader: 'Readers', unknown: 'Not signed in', system: 'System' }
  av.innerHTML = `<section class="panel"><h2>Audit log</h2><p class="small muted">Sign-ins, failed sign-ins (codes are never logged), reading, exports, shares, edition workflow and access changes. Times are Malaysia time.</p>
    <div class="row audit-filters">
      <label class="field">From<input class="input" type="date" id="auFrom" value="${esc(r.from)}"></label>
      <label class="field">To<input class="input" type="date" id="auTo" value="${esc(r.to)}"></label>
      <label class="field">Who<select class="input" id="auKind"><option value="">Everyone</option>${Object.entries(kinds).map(([k, l]) => `<option value="${k}" ${f.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field">Person<select class="input" id="auPerson"><option value="">All people</option>${people.map((x) => { const k = (x.email || x.actor).toLowerCase(); return `<option value="${esc(k)}" ${f.person === k ? 'selected' : ''}>${esc(x.actor || '(no name)')}${x.email ? ' — ' + esc(x.email) : ''}</option>` }).join('')}</select></label>
      <label class="field">Activity<select class="input" id="auGroup"><option value="">All activity</option>${AUDIT_GROUPS.map((g) => `<option value="${g[0]}" ${f.group === g[0] ? 'selected' : ''}>${g[1]}</option>`).join('')}<option value="other" ${f.group === 'other' ? 'selected' : ''}>Other</option></select></label>
      <label class="field">Action<select class="input" id="auAction"><option value="">All actions</option>${actions.map((a) => `<option ${f.action === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></label>
      <label class="field" style="flex:1;min-width:12rem">Search<input class="input" id="auQ" value="${esc(f.q)}" placeholder="Edition, email, detail…"></label>
    </div>
    <div class="row small" style="margin:.4rem 0 .6rem"><span id="auCount" class="muted"></span><button class="btn btn-sm" id="auClear">Clear filters</button><button class="btn btn-sm" id="auCsv">Download CSV</button></div>
    <div class="table-wrap" style="max-height:620px;overflow:auto"><table class="data" data-nofilter><thead><tr><th>When (MYT)</th><th>Who</th><th>Kind</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead><tbody id="auBody"></tbody></table></div></section>`
  const vis = () => {
    const q = f.q.trim().toLowerCase()
    return r.audit.filter((x) => (!f.kind || x.kind === f.kind) && (!f.person || (x.email || x.actor).toLowerCase() === f.person)
      && (!f.group || auditGroup(x.action) === f.group) && (!f.action || x.action === f.action)
      && (!q || `${x.actor} ${x.email} ${x.action} ${x.target} ${x.detail}`.toLowerCase().includes(q)))
  }
  const paint = () => {
    const list = vis()
    $('#auCount').textContent = `${list.length} of ${r.audit.length} entries${r.truncated ? ' (latest 5,000 in this period — narrow the dates to see older ones)' : ''}`
    $('#auBody').innerHTML = list.slice(0, 1500).map((x) => `<tr><td class="nowrap small">${esc(mytTime(x.ts))}</td><td><a href="#" data-au-person="${esc((x.email || x.actor).toLowerCase())}">${esc(x.actor || '—')}</a>${x.email ? `<div class="tiny muted">${esc(x.email)}</div>` : ''}</td><td class="small"><span class="chip ${x.kind === 'staff' ? 'chip-blue' : 'chip-grey'}">${esc({ staff: 'Staff', reader: 'Reader', unknown: '—', system: 'System' }[x.kind])}</span></td><td><a href="#" data-au-action="${esc(x.action)}" class="chip ${/failed|forbidden|revoke/.test(x.action) ? 'chip-danger' : 'chip-grey'}">${esc(x.action)}</a></td><td class="small">${esc(x.target)}</td><td class="small">${esc(x.detail)}</td></tr>`).join('') + (list.length > 1500 ? `<tr><td colspan="6" class="small muted">Showing the first 1,500 — narrow the filters or download the CSV for all.</td></tr>` : '')
      || '<tr><td colspan="6" class="small muted">No entries match these filters.</td></tr>'
    $$('[data-au-person]', av).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); f.person = a.dataset.auPerson; $('#auPerson').value = f.person; paint() }))
    $$('[data-au-action]', av).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); f.action = a.dataset.auAction; $('#auAction').value = f.action; paint() }))
  }
  const bind = (id, key, ev = 'change') => $(id).addEventListener(ev, (e) => { f[key] = e.target.value; paint() })
  bind('#auKind', 'kind'); bind('#auPerson', 'person'); bind('#auGroup', 'group'); bind('#auAction', 'action'); bind('#auQ', 'q', 'input')
  const reload = () => adminAudit(av, { from: $('#auFrom').value, to: $('#auTo').value, f })
  $('#auFrom').addEventListener('change', reload); $('#auTo').addEventListener('change', reload)
  $('#auClear').addEventListener('click', () => adminAudit(av, { from: r.from, to: r.to }))
  $('#auCsv').addEventListener('click', () => {
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const csv = ['When (MYT),Name,Email,Kind,Action,Target,Detail', ...vis().map((x) => [mytTime(x.ts), x.actor, x.email, x.kind, x.action, x.target, x.detail].map(cell).join(','))].join('\r\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })); a.download = `audit-log-${r.from}-to-${r.to}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  })
  paint()
}

// Every other admin table gets a quick filter box above it.
function addTableFilters(root) {
  $$('table.data', root).forEach((t) => {
    if (t.hasAttribute('data-nofilter') || t.dataset.filtered || !t.tBodies[0] || t.tBodies[0].rows.length < 6) return
    t.dataset.filtered = '1'
    const wrap = t.closest('.table-wrap') || t
    const box = document.createElement('div'); box.className = 'row small tbl-filter'
    box.innerHTML = `<input class="input" type="search" placeholder="Filter these rows…" aria-label="Filter rows"><span class="muted"></span>`
    wrap.parentNode.insertBefore(box, wrap)
    const inp = box.querySelector('input'), cnt = box.querySelector('span')
    const run = () => {
      const words = inp.value.toLowerCase().split(/\s+/).filter(Boolean)
      let n = 0
      for (const row of t.tBodies[0].rows) { const ok = words.every((w) => row.textContent.toLowerCase().includes(w)); row.style.display = ok ? '' : 'none'; if (ok) n++ }
      cnt.textContent = words.length ? `${n} of ${t.tBodies[0].rows.length} rows` : ''
    }
    inp.addEventListener('input', run)
  })
}

boot().catch((e) => { console.error(e); $('#view').innerHTML = `<div class="banner banner-err">Could not load the Brief: ${esc(e.message)}</div>` })


// ------------------------------------------------------------- Add news (GSC)
// Paste a link or text, or upload a PDF/screenshot. The server reads it with AI and
// returns a draft; nothing is added until the editor has checked it and ticks the box.
function openAddNews(date, after) {
  let file = null, draft = null
  const comps = Object.values(S.companies).filter((c) => c.group !== 'external').sort((a, b) => (a.group === b.group ? a.name.localeCompare(b.name) : a.group === 'mmc' ? -1 : 1))
  const m = modal(`<div class="row"><h2 style="font-size:1.2rem">Add news to the Daily Brief</h2><span class="spacer"></span><button class="btn btn-sm" data-close>Close</button></div>
    <p class="small muted">Give one article: a link, a PDF, a screenshot, or the article text. The Brief reads it and drafts the highlight with AI. You check and edit the draft; it is added to the Brief of the article's own date as a new draft for approval.</p>
    <div class="grid g2" style="gap:.8rem">
      <label class="field">News link<input class="input" id="anUrl" type="url" placeholder="https://…" spellcheck="false"></label>
      <label class="field">…or a PDF / screenshot<input class="input" id="anFile" type="file" accept="application/pdf,image/png,image/jpeg,image/webp"></label>
    </div>
    <details style="margin:.5rem 0"><summary class="small">…or paste the article text</summary><textarea class="input" id="anText" rows="6" placeholder="Paste the headline and article text"></textarea></details>
    <p class="tiny muted">Tip: many news sites block automatic reading. If a link fails, upload a PDF or screenshot of the article.</p>
    <div class="row"><button class="btn btn-primary" id="anRead">Read article</button><span class="small muted" id="anBusy"></span></div>
    <div id="anOut"></div>`)
  const close = () => { m.remove(); after && after() }
  $('[data-close]', m).addEventListener('click', close)
  $('#anFile', m).addEventListener('change', (e) => { file = e.target.files[0] || null })
  $('#anRead', m).addEventListener('click', async () => {
    const fd = new FormData()
    const url = $('#anUrl', m).value.trim(), text = $('#anText', m).value.trim()
    if (!file && !url && !text) return toast('Paste a link or text, or choose a file.')
    if (file) fd.append('file', file); if (url) fd.append('url', url); if (text) fd.append('text', text)
    const btn = $('#anRead', m); btn.disabled = true; $('#anBusy', m).textContent = 'Reading the article… (up to 30 seconds)'
    try { draft = (await api('/api/admin/daily/news/read', { method: 'POST', body: fd })).draft; showDraft() }
    catch (err) { $('#anOut', m).innerHTML = `<div class="banner banner-err" style="margin-top:.8rem"><span>${esc(err.message)}</span></div>` }
    finally { btn.disabled = false; $('#anBusy', m).textContent = '' }
  })
  function showDraft() {
    const d = draft
    const sel = new Set(d.company_ids)
    $('#anOut', m).innerHTML = `<section class="panel" style="margin-top:1rem">
      <div class="row"><h3 style="margin:0">Draft — check before adding</h3><span class="chip chip-ai">AI-drafted</span></div>
      ${d.warnings.length ? `<ul class="flags" style="margin-top:.6rem">${d.warnings.map((w) => `<li class="warning">${esc(w)}</li>`).join('')}</ul>` : ''}
      <div style="display:grid;gap:.7rem;margin-top:.7rem">
        <label class="field">Headline<input class="input" id="dHead" value="${esc(d.headline)}"></label>
        <div class="grid g2" style="gap:.7rem">
          <label class="field">Publisher<input class="input" id="dPub" value="${esc(d.publisher)}"></label>
          <label class="field">Article date <span class="opt">(the Brief it goes into)</span><input class="input" id="dDate" type="date" value="${esc(d.article_date)}"></label>
        </div>
        <label class="field">Brief<textarea class="input" id="dBrief" rows="4">${esc(d.brief)}</textarea></label>
        <label class="field">Insight<textarea class="input" id="dIns" rows="3">${esc(d.insight)}</textarea></label>
        <div class="grid g2" style="gap:.7rem">
          <label class="field">Section<select class="input" id="dGroup">${['mmc', 'drb_hicom', 'tradewinds', 'other'].map((g) => `<option value="${g}" ${g === d.group ? 'selected' : ''}>${esc(GROUP_LABEL[g])}</option>`).join('')}</select></label>
          <label class="field">Link<input class="input" id="dUrl" value="${esc(d.url)}" placeholder="optional"></label>
        </div>
        <label class="field">Companies <span class="opt">(hold Ctrl / ⌘ to choose several)</span><select class="input" id="dComp" multiple size="6">${comps.map((c) => `<option value="${esc(c.id)}" ${sel.has(c.id) ? 'selected' : ''}>${esc(c.name)}${c.group === 'albukhary' ? ' (Albukhary)' : ''}</option>`).join('')}</select></label>
        ${d.source_excerpt ? `<details><summary class="small">Text that was read from the article</summary><pre class="small" style="white-space:pre-wrap;background:var(--surface-2);padding:.6rem;border-radius:8px;max-height:220px;overflow:auto">${esc(d.source_excerpt)}</pre></details>` : ''}
        <label class="small" style="display:flex;gap:.5rem;align-items:flex-start"><input type="checkbox" id="dOk"> I have checked the headline, date, figures and companies against the article.</label>
        <div class="row"><button class="btn btn-primary" id="dAdd">Add to the Brief</button><span class="tiny muted">Goes in as a new draft; publish it from Admin → Editions.</span></div>
      </div></section>`
    $('#dAdd', m).addEventListener('click', async () => {
      const item = {
        headline: $('#dHead', m).value, publisher: $('#dPub', m).value, article_date: $('#dDate', m).value, brief: $('#dBrief', m).value, insight: $('#dIns', m).value,
        group: $('#dGroup', m).value, url: $('#dUrl', m).value.trim(), company_ids: [...$('#dComp', m).selectedOptions].map((o) => o.value),
        lang: d.lang, ai_draft: true, reviewed: $('#dOk', m).checked,
      }
      if (!item.reviewed) return toast('Tick the box once you have checked the draft against the article.')
      if (item.article_date !== date && !confirm(`This article is dated ${fmtDate(item.article_date)}, so it will go into the ${fmtDate(item.article_date)} Brief, not ${fmtDate(date)}. Continue?`)) return
      const fd = new FormData(); fd.append('item', JSON.stringify(item)); if (file) fd.append('file', file)
      try {
        const r = await api('/api/admin/daily/news/add', { method: 'POST', body: fd })
        toast(`Added to the ${fmtDate(item.article_date)} Brief as draft v${r.version}. Submit and publish it from Admin → Editions.`, 6000)
        await refreshBoot(); close()
      } catch (err) { toast(err.message, 6000) }
    })
  }
}


// ------------------------------------------------- private notes & highlights
// Readers can drop a note, send feedback to GSC, or highlight text. The server returns
// only the reader's own items; admins can switch on "everyone's notes" to see who wrote what.
const NOTE_COLORS = ['yellow', 'green', 'pink', 'blue']
let notesState = { ed: null, list: [], all: false, canAll: false, placing: null }
function anchorOf(el, view) {
  const a = el && el.closest && el.closest('[id]')
  return a && view.contains(a) && a !== view ? a : null
}
let notesGen = 0
async function notesLayer(view, ed) {
  $('#noteBar')?.remove()
  $$('.note-pop').forEach((x) => x.remove())
  if (!ed || ed.meta.placeholder || !['summary', 'report'].includes(S.tab)) return
  const edId = ed.meta.id
  if (notesState.ed !== edId) notesState = { ed: edId, list: [], all: false, canAll: false, placing: null }
  const gen = ++notesGen
  let r
  try { r = await api(`/api/notes?edition=${encodeURIComponent(edId)}${notesState.all ? '&all=1' : ''}`) } catch { return }
  if (gen !== notesGen) return // a newer render (e.g. language switch) took over
  if (S.editionId !== ed.meta.id && S.editionId) return
  notesState.list = r.notes; notesState.canAll = r.can_see_all
  $$('#noteBar').forEach((x) => x.remove())
  paintNotes(view)
  const bar = document.createElement('div'); bar.id = 'noteBar'; bar.className = 'note-bar no-print'
  const mineCount = notesState.list.filter((n) => n.mine).length
  bar.innerHTML = `<button type="button" class="nb" data-nb="note" title="Click, then click the story or section to attach a private note">${T('📝 Add note')}</button>
    <button type="button" class="nb" data-nb="feedback" title="Click, then click the story to send feedback to GSC">${T('💬 Feedback')}</button>
    <button type="button" class="nb" data-nb="hl" title="Select text in the report to highlight it">${T('🖍 Highlight')}</button>
    <button type="button" class="nb" data-nb="list">${T('My notes')}${mineCount ? ` <b>${mineCount}</b>` : ''}</button>
    ${notesState.canAll ? `<label class="nb nb-all"><input type="checkbox" id="nbAll" ${notesState.all ? 'checked' : ''}> ${T("Everyone's")}</label>` : ''}`
  document.body.appendChild(bar)
  $$('[data-nb]', bar).forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.nb
    if (k === 'hl') return toast(T('Select any text in the Brief, then pick a colour.'))
    if (k === 'list') return openNotesList(view, ed)
    startPlacing(view, ed, k)
  }))
  $('#nbAll', bar)?.addEventListener('change', (e) => { notesState.all = e.target.checked; notesLayer(view, ed) })
  if (!view.dataset.hlWired) {
    view.dataset.hlWired = '1'
    view.addEventListener('mouseup', () => setTimeout(() => offerHighlight(view), 10))
    view.addEventListener('click', (e) => onMarkClick(e, view))
  }
}
function paintNotes(view) {
  $$('.sticky-row, .sticky').forEach((x) => x.remove())
  $$('mark.rn', view).forEach((m) => { const p = m.parentNode; while (m.firstChild) p.insertBefore(m.firstChild, m); p.removeChild(m); p.normalize() })
  for (const n of notesState.list) {
    const el = n.anchor ? document.getElementById(n.anchor) : null
    if (n.kind === 'highlight') { if (el || !n.anchor) markText(el || view, n); continue }
    const box = document.createElement('div')
    box.className = `sticky sticky-${n.kind === 'feedback' ? 'fb' : esc(n.color || 'yellow')} no-print`
    box.dataset.note = n.id
    box.innerHTML = `<div class="sticky-h"><span>${n.kind === 'feedback' ? '💬 Feedback to GSC' : '📝 Note'}${n.kind === 'feedback' && n.status === 'done' ? ' · <b>done</b>' : ''}</span><span class="tiny">${n.mine ? 'Private — only you and admins' : `${esc(n.author_name)}${n.author_email ? ' · ' + esc(n.author_email) : ''}`} · ${esc(fmtTs(n.created_at))}</span></div>
      <div class="sticky-b">${esc(n.body)}</div>
      <div class="sticky-a">${n.mine ? '<button type="button" data-ned>Edit</button>' : ''}${!n.mine && n.kind === 'feedback' ? `<button type="button" data-ndone>${n.status === 'done' ? 'Reopen' : 'Mark done'}</button>` : ''}<button type="button" data-ndel>Remove</button></div>`
    if (el) el.insertAdjacentElement(/^(TR)$/.test(el.tagName) ? 'afterend' : 'beforeend', /^(TR)$/.test(el.tagName) ? wrapRow(box, el) : box)
    else view.insertAdjacentElement('afterbegin', box)
    $('[data-ndel]', box)?.addEventListener('click', async () => { if (!confirm('Remove this ' + (n.kind === 'feedback' ? 'feedback' : 'note') + '?')) return; await api(`/api/notes/${n.id}`, { method: 'DELETE' }); reloadNotes(view) })
    $('[data-ned]', box)?.addEventListener('click', () => noteDialog(view, null, n.kind, n.anchor, n))
    $('[data-ndone]', box)?.addEventListener('click', async () => { await api(`/api/notes/${n.id}`, { method: 'PUT', body: { status: n.status === 'done' ? 'open' : 'done' } }); reloadNotes(view) })
  }
}
function wrapRow(box, tr) { const r = document.createElement('tr'); r.className = 'sticky-row no-print'; const td = document.createElement('td'); td.colSpan = tr.children.length; td.appendChild(box); r.appendChild(td); return r }
async function reloadNotes(view) { $$('.sticky-row', view).forEach((x) => x.remove()); unmarkAll(view); notesState.ed = null; await notesLayer(view, S.cache[S.editionId]) }
function unmarkAll(view) { $$('mark.rn', view).forEach((m) => { m.replaceWith(document.createTextNode(m.textContent)) }); view.normalize() }
// Text inside a closed <details> (other than its summary) is not on screen.
function hiddenInDetails(el) { for (let d = el.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) { const sum = d.querySelector(':scope > summary'); if (!sum || !sum.contains(el)) return true } return false }
function markText(root, n) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest('.sticky, mark.rn, script, style, button, .print-head') || !t.parentElement.getClientRects().length || hiddenInDetails(t.parentElement) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) }) // visible text only
  let t
  while ((t = walker.nextNode())) {
    const i = t.data.indexOf(n.quote)
    if (i < 0) continue
    const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + n.quote.length)
    const m = document.createElement('mark'); m.className = `rn rn-${NOTE_COLORS.includes(n.color) ? n.color : 'yellow'}`; m.dataset.note = n.id
    m.title = (n.body ? n.body + '\n\n' : '') + (n.mine ? T('Your highlight — click to edit or delete') : `${T('Highlighted by')} ${n.author_name}`)
    if (n.body) m.classList.add('rn-has-note')
    r.surroundContents(m); return
  }
}
function offerHighlight(view) {
  const sel = getSelection()
  // A plain click (no text selected) leaves open pop-ups alone, such as the highlight editor.
  if (!sel || sel.isCollapsed || !sel.rangeCount) return
  $$('.note-pop').forEach((x) => x.remove())
  const range = sel.getRangeAt(0)
  const quote = sel.toString().replace(/\s+/g, ' ').trim()
  if (quote.length < 3 || !view.contains(range.commonAncestorContainer)) return
  // Highlights stay within one text block so they can be found again.
  if (range.startContainer !== range.endContainer) return toast('Highlight within one paragraph at a time.')
  const anchor = anchorOf(range.startContainer.parentElement, view)
  const rect = range.getBoundingClientRect()
  const pop = document.createElement('div'); pop.className = 'note-pop no-print'
  pop.style.top = `${rect.top + scrollY - 46}px`; pop.style.left = `${Math.max(8, rect.left + scrollX)}px`
  pop.innerHTML = NOTE_COLORS.map((c) => `<button type="button" class="sw sw-${c}" data-c="${c}" aria-label="Highlight ${c}"></button>`).join('') + '<button type="button" class="nb-mini" data-n>📝 Note</button>'
  document.body.appendChild(pop)
  $$('[data-c]', pop).forEach((b) => b.addEventListener('mousedown', async (e) => {
    e.preventDefault(); pop.remove()
    try { await api('/api/notes', { method: 'POST', body: { edition_id: notesState.ed, kind: 'highlight', anchor: anchor?.id || '', quote, color: b.dataset.c } }); sel.removeAllRanges(); reloadNotes(view) } catch (err) { toast(err.message) }
  }))
  $('[data-n]', pop).addEventListener('mousedown', (e) => { e.preventDefault(); pop.remove(); noteDialog(view, quote, 'note', anchor?.id || '') })
  setTimeout(() => document.addEventListener('mousedown', function off(ev) { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('mousedown', off) } }), 0)
}
function onMarkClick(e, view) {
  const m = e.target.closest && e.target.closest('mark.rn'); if (!m || m.closest('.note-list, .hl-editor')) return
  const n = notesState.list.find((x) => x.id === m.dataset.note); if (!n) return
  e.preventDefault() // a highlight inside a headline link opens the editor, not the article
  editHighlight(view, n, m)
}
// Edit a highlight: colour, your own comment, or delete. Anchored to the mark, or centred when it
// is not on screen (for example a highlight made in English while the Bahasa Melayu text is shown).
function editHighlight(view, n, markEl, after) {
  $$('.note-pop').forEach((x) => x.remove())
  const pop = document.createElement('div'); pop.className = 'note-pop hl-editor no-print'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', T('Edit highlight'))
  if (markEl) { const r = markEl.getBoundingClientRect(); pop.style.top = `${r.bottom + scrollY + 8}px`; pop.style.left = `${Math.max(8, Math.min(r.left + scrollX, scrollX + innerWidth - 340))}px` }
  else { pop.style.position = 'fixed'; pop.style.top = '30%'; pop.style.left = `${Math.max(8, innerWidth / 2 - 165)}px` }
  pop.innerHTML = `<div class="hle-h"><b>${n.mine ? T('Your highlight') : `${T('Highlighted by')} ${esc(n.author_name)}`}</b><button type="button" class="hle-x" data-x aria-label="${T('Close')}">✕</button></div>
    <div class="hle-q"><mark class="rn rn-${esc(NOTE_COLORS.includes(n.color) ? n.color : 'yellow')}">${esc(n.quote.length > 140 ? n.quote.slice(0, 140) + '…' : n.quote)}</mark></div>
    ${n.mine ? `<div class="hle-sw" role="group" aria-label="${T('Colour')}">${NOTE_COLORS.map((c) => `<button type="button" class="sw sw-${c}" data-c="${c}" aria-label="${c}" aria-pressed="${c === n.color}"></button>`).join('')}</div>
    <label class="tiny muted" for="hleBody">${T('Your comment (optional, private)')}</label><textarea id="hleBody" class="input" rows="3" maxlength="2000" placeholder="${T('Why this matters to you…')}">${esc(n.body || '')}</textarea>` : (n.body ? `<p class="small" style="margin:.2rem 0">${esc(n.body)}</p>` : '')}
    <div class="hle-a">${n.mine ? `<button type="button" class="btn btn-sm btn-primary" data-save>${T('Save')}</button>` : ''}<button type="button" class="btn btn-sm hle-del" data-rm>🗑 ${T('Delete highlight')}</button></div>`
  document.body.appendChild(pop)
  let color = n.color
  const close = () => { pop.remove(); document.removeEventListener('mousedown', off); document.removeEventListener('keydown', onKey) }
  const off = (ev) => { if (!pop.contains(ev.target)) close() }
  const onKey = (ev) => { if (ev.key === 'Escape') close() }
  const done = () => { close(); reloadNotes(view); after && after() }
  $$('[data-c]', pop).forEach((b) => b.addEventListener('click', () => { color = b.dataset.c; $$('[data-c]', pop).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $('.hle-q mark', pop).className = `rn rn-${color}` }))
  $('[data-x]', pop).addEventListener('click', close)
  $('[data-save]', pop)?.addEventListener('click', async () => {
    try { await api(`/api/notes/${n.id}`, { method: 'PUT', body: { color, body: $('#hleBody', pop).value } }); toast(T('Highlight saved.')); done() } catch (err) { toast(err.message) }
  })
  $('[data-rm]', pop).addEventListener('click', async () => {
    if (!confirm(T('Delete this highlight?'))) return
    try { await api(`/api/notes/${n.id}`, { method: 'DELETE' }); toast(T('Highlight deleted.')); done() } catch (err) { toast(err.message) }
  })
  setTimeout(() => { document.addEventListener('mousedown', off); document.addEventListener('keydown', onKey); $('#hleBody', pop)?.focus() }, 0)
}
function startPlacing(view, ed, kind) {
  document.body.classList.add('placing')
  toast(kind === 'feedback' ? 'Click the story or section your feedback is about.' : 'Click where the note should go — a story, a row or a section.', 4000)
  let last = null
  const over = (e) => { const a = anchorOf(e.target, view); if (last && last !== a) last.classList.remove('place-target'); if (a) a.classList.add('place-target'); last = a }
  const done = () => { document.body.classList.remove('placing'); last?.classList.remove('place-target'); view.removeEventListener('mouseover', over); view.removeEventListener('click', click, true); document.removeEventListener('keydown', esc_) }
  const click = (e) => { e.preventDefault(); e.stopPropagation(); const a = anchorOf(e.target, view); done(); noteDialog(view, null, kind, a?.id || '') }
  const esc_ = (e) => { if (e.key === 'Escape') done() }
  view.addEventListener('mouseover', over); view.addEventListener('click', click, true); document.addEventListener('keydown', esc_)
}
function noteDialog(view, quote, kind, anchor, existing) {
  const m = modal(`<h2 style="font-size:1.15rem;margin-top:0">${existing ? 'Edit' : 'Add'} ${kind === 'feedback' ? 'feedback for GSC' : 'a private note'}</h2>
    ${quote ? `<blockquote class="small muted" style="margin:.2rem 0 .6rem;border-left:3px solid var(--line-strong);padding-left:.6rem">“${esc(quote)}”</blockquote>` : ''}
    <textarea class="input" id="nBody" rows="5" maxlength="2000" placeholder="${kind === 'feedback' ? 'e.g. Please also cover the Northport tariff story' : 'Your note'}">${esc(existing?.body || '')}</textarea>
    ${!existing ? `<label class="small" style="display:flex;gap:.4rem;margin-top:.5rem"><input type="checkbox" id="nFb" ${kind === 'feedback' ? 'checked' : ''}> Send to GSC as feedback</label>` : ''}
    <p class="tiny muted">Only you and the Brief's administrators can see this. Administrators see your name and email.</p>
    <div class="row"><button class="btn btn-primary" id="nSave">Save</button><button class="btn" data-close>Cancel</button></div>`)
  $('[data-close]', m).addEventListener('click', () => m.remove())
  $('#nBody', m).focus()
  $('#nSave', m).addEventListener('click', async () => {
    const body = $('#nBody', m).value.trim(); if (!body) return toast('Write something first.')
    try {
      if (existing) await api(`/api/notes/${existing.id}`, { method: 'PUT', body: { body } })
      else await api('/api/notes', { method: 'POST', body: { edition_id: notesState.ed, kind: $('#nFb', m).checked ? 'feedback' : 'note', anchor, body: quote ? `“${quote}” — ${body}` : body } })
      m.remove(); toast('Saved.'); reloadNotes(view)
    } catch (err) { toast(err.message) }
  })
}
function openNotesList(view, ed) {
  const list = notesState.list.filter((n) => notesState.all || n.mine)
  const m = modal(`<div class="row"><h2 style="font-size:1.15rem;margin:0">${notesState.all ? "Everyone's" : 'My'} notes on this edition</h2><span class="spacer"></span><button class="btn btn-sm" data-close>Close</button></div>
    ${list.length ? `<ul class="note-list">${list.map((n) => `<li><span class="chip ${n.kind === 'feedback' ? 'chip-mmc' : 'chip-grey'}">${n.kind === 'feedback' ? 'Feedback' : n.kind === 'highlight' ? 'Highlight' : 'Note'}</span> ${n.kind === 'highlight' ? `<mark class="rn rn-${esc(n.color)}">${esc(n.quote)}</mark>${n.body ? `<div class="small" style="margin-top:.2rem">💬 ${esc(n.body)}</div>` : ''}` : esc(n.body)}<br><span class="tiny muted">${n.mine ? 'You' : esc(n.author_name)} · ${esc(fmtTs(n.created_at))}${n.anchor ? ` · <a href="#" data-goto="${esc(n.anchor)}">show in Brief</a>` : ''}</span>${n.kind === 'highlight' ? `<div class="nl-a"><button type="button" class="btn btn-sm" data-hled="${esc(n.id)}">${n.mine ? '✏️ ' + T('Edit') : T('Open')}</button><button type="button" class="btn btn-sm hle-del" data-hldel="${esc(n.id)}">🗑 ${T('Delete')}</button></div>` : ''}</li>`).join('')}</ul>` : '<p class="muted">No notes yet. Use “Add note”, “Feedback” or select text to highlight.</p>'}`)
  $('[data-close]', m).addEventListener('click', () => m.remove())
  $$('[data-goto]', m).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); m.remove(); document.getElementById(a.dataset.goto)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }))
  const byId = (id) => notesState.list.find((x) => x.id === id)
  $$('[data-hled]', m).forEach((b) => b.addEventListener('click', () => {
    const n = byId(b.dataset.hled); if (!n) return
    m.remove()
    const mark = document.querySelector(`mark.rn[data-note="${CSS.escape(n.id)}"]`)
    if (mark) { mark.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => editHighlight(view, n, mark), 350) } else editHighlight(view, n, null)
  }))
  $$('[data-hldel]', m).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(T('Delete this highlight?'))) return
    try { await api(`/api/notes/${b.dataset.hldel}`, { method: 'DELETE' }); m.remove(); toast(T('Highlight deleted.')); await reloadNotes(view); openNotesList(view, ed) } catch (err) { toast(err.message) }
  }))
}
async function adminNotes(av, kind = '') {
  const { notes } = await api(`/api/admin/notes${kind ? '?kind=' + kind : ''}`)
  av.innerHTML = `<section class="panel"><div class="row"><h2 style="margin:0">Notes & feedback</h2><span class="spacer"></span>
      <div class="subnav" role="group">${[['', 'All'], ['feedback', 'Feedback'], ['note', 'Notes'], ['highlight', 'Highlights']].map(([k, l]) => `<button type="button" data-k="${k}" aria-pressed="${k === kind}">${l}</button>`).join('')}</div></div>
    <p class="small muted">Readers' private notes, highlights and feedback. Each reader sees only their own; administrators see everyone's with the author's name and email.</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>When</th><th>Who</th><th>Type</th><th>Edition</th><th>Text</th><th></th></tr></thead><tbody>
    ${notes.map((n) => `<tr><td class="small nowrap">${esc(fmtTs(n.created_at))}</td><td><b>${esc(n.author_name)}</b><br><span class="tiny muted">${esc(n.author_email)}</span></td>
      <td><span class="chip ${n.kind === 'feedback' ? 'chip-mmc' : 'chip-grey'}">${esc(n.kind)}</span>${n.kind === 'feedback' ? `<br><span class="tiny ${n.status === 'done' ? 'muted' : ''}">${n.status === 'done' ? 'done' : 'open'}</span>` : ''}</td>
      <td class="small"><a href="#/${esc(n.type || 'daily')}/${esc(n.edition_id)}/report" data-jumpnote="${esc(n.anchor)}">${esc(n.edition_date ? fmtDate(n.edition_date) : n.edition_id)}</a></td>
      <td class="small">${n.kind === 'highlight' ? `<mark class="rn rn-${esc(n.color)}">${esc(n.quote)}</mark>` : esc(n.body)}</td>
      <td class="nowrap">${n.kind === 'feedback' ? `<button class="btn btn-sm" data-done="${esc(n.id)}" data-st="${n.status === 'done' ? 'open' : 'done'}">${n.status === 'done' ? 'Reopen' : 'Mark done'}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nothing yet.</td></tr>'}</tbody></table></div></section>`
  $$('[data-k]', av).forEach((b) => b.addEventListener('click', () => adminNotes(av, b.dataset.k)))
  $$('[data-done]', av).forEach((b) => b.addEventListener('click', async () => { await api(`/api/notes/${b.dataset.done}`, { method: 'PUT', body: { status: b.dataset.st } }); adminNotes(av, kind) }))
}

// ------------------------------------------------------------- Guide & tour
// A short guided tour on first visit (per person, per browser) and a written guide,
// both reachable from the Guide button. Steps whose element is not on screen are skipped,
// so readers never see editor-only steps.
const TOUR_KEY = () => 'mmcb-tour-v1:' + (S.me?.email || '')
function maybeAutoTour() {
  let seen = true
  try { seen = !!(localStorage.getItem(TOUR_KEY()) || localStorage.getItem('mmcb-tour-off')) } catch {}
  if (!seen && !new URLSearchParams(location.search).has('notour')) setTimeout(() => startTour(), 700)
}
function openGuideMenu(anchor) {
  const p = popover(anchor, `<div class="menu" role="menu"><button data-gm="tour">▶ ${S.lang === 'ms' ? 'Ikuti lawatan' : 'Take the tour'} <span class="tiny muted">· ${S.lang === 'ms' ? '1 minit' : '1 minute'}</span></button><button data-gm="guide">📖 ${S.lang === 'ms' ? 'Cara menggunakan Ringkasan' : 'How to use the Brief'}</button></div>`)
  $$('[data-gm]', p).forEach((b) => b.addEventListener('click', () => { closePops(); b.dataset.gm === 'tour' ? startTour() : openGuide() }))
}
function tourSteps() { return S.lang === 'ms' ? tourStepsMS() : tourStepsEN() }
function tourStepsMS() {
  const daily = S.product === 'daily'
  return [
    { title: 'Selamat datang ke Ringkasan Kumpulan MMC', body: 'Lawatan seminit tentang cara membaca Ringkasan. Tekan Seterusnya, atau gunakan kekunci anak panah. Anda boleh mengulanginya bila-bila masa melalui <b>Panduan</b> di penjuru kanan atas.' },
    { sel: '#langSwitch', title: 'English atau Bahasa Melayu', body: 'Tukar bahasa di sini. Versi Bahasa Melayu diterjemah daripada teks asal Bahasa Inggeris; tajuk asal kekal dipaparkan.' },
    { sel: '#productSwitch', title: 'Harian atau Mingguan', body: '<b>Ringkasan Harian</b>: pemantauan media untuk Kumpulan MMC dan Kumpulan Albukhary. <b>Ringkasan Mingguan</b>: risikan strategik untuk minggu tersebut.' },
    { sel: daily ? '.ed-nav' : '#edSel', title: 'Pilih edisi', body: daily ? 'Edisi terkini dibuka dahulu. Gunakan ‹ dan › untuk bertukar hari, atau tekan tarikh untuk memilih daripada kalendar.' : 'Pilih mana-mana minggu daripada senarai.' },
    { sel: '#listenBtn', title: 'Dengar Ringkasan', body: 'Tekan <b>Dengar</b> dan Ringkasan akan dibacakan kepada anda: berita utama, ringkasan dan mengapa ia penting. Sesuai semasa dalam perjalanan.' },
    { sel: '#tabs', title: 'Bahagian', body: '<b>Ringkasan Eksekutif</b>: bacaan dua minit. <b>Laporan Penuh</b>: setiap berita secara lengkap. <b>Tanya</b>: soal edisi terdahulu. <b>Trend</b> dan <b>Cari Arkib</b> untuk gambaran lebih luas.' },
    { sel: '.filterbar', tab: 'summary', title: 'Fokus pada kumpulan atau syarikat', body: 'Tapis mengikut kumpulan atau syarikat. Setiap bilangan, bahagian dan berita di halaman ini mengikut tapisan.' },
    { sel: '.kpis', tab: 'summary', title: 'Sepintas lalu', body: 'Bilangan sorotan utama hari ini, berapa banyak yang melibatkan Kumpulan MMC dan Kumpulan Albukhary, dan apa yang baharu sejak edisi sebelumnya.' },
    { sel: '.panel-navy', tab: 'summary', title: 'Sorotan eksekutif', body: 'Berita utama hari ini mengikut susunan. Tekan tajuk untuk terus ke berita penuh.' },
    { sel: '.story', tab: 'summary', title: 'Membaca berita', body: 'Syarikat, tajuk (membuka artikel asal), <b>Ringkasan</b>, dan <b>Analisis</b>: tekan untuk melihat maksudnya kepada kumpulan. Sumber dan tarikh di bahagian bawah.' },
    { sel: '#sec-wn + .ind-chips', tab: 'summary', title: 'Berita lain, mengikut industri', body: 'Berita perniagaan di luar pemantauan GSC, disusun mengikut industri. Tekan industri untuk menapis; tekan tajuk untuk membuka <b>Apa yang berlaku</b> dan <b>Kesan</b>. Titik biru menandakan berita berkaitan MMC.' },
    { sel: '#noteBar', tab: 'summary', title: 'Nota, maklum balas dan serlahan', body: '<b>Tambah nota</b> dan <b>Maklum balas</b>: tekan, kemudian tekan berita. <b>Serlahkan</b>: pilih teks dan pilih warna. Hanya anda dan pentadbir Ringkasan boleh melihatnya.' },
    { sel: '#exportBtn', title: 'Kongsi dan eksport', body: '<b>Kongsi</b> menghantar pautan yang dilindungi; penerima tetap perlu log masuk dengan kod mereka sendiri. <b>Eksport</b> memberikan fail Word atau PDF untuk dicetak.' },
    { sel: '#addNewsBtn', title: 'Tambah berita (editor)', body: 'Tambah satu berita (pautan, PDF, tangkapan skrin atau teks), atau import laporan GSC atau berita lain dengan menampal teks atau e-mel, atau muat naik .eml, HTML atau PDF. Anda sentiasa melihat pratonton dan semakan dahulu, dan pembaca tidak melihat apa-apa sehingga ia diterbitkan.' },
    { sel: '#themeBtn', title: 'Terang atau gelap', body: 'Tukar antara mod terang dan gelap.' },
    { sel: '#guideBtn', title: 'Perlukan peringatan?', body: 'Ulang lawatan ini atau baca panduan penuh di sini bila-bila masa.' },
  ]
}
function tourStepsEN() {
  const daily = S.product === 'daily'
  return [
    { title: 'Welcome to the MMC Group Brief', body: 'A one-minute tour of how to read the Brief. Use Next, or the arrow keys. You can replay it any time from <b>Guide</b> at the top right.' },
    { sel: '#langSwitch', title: 'English or Bahasa Melayu', body: 'Switch language here. The Bahasa Melayu version is translated from the original English; original headlines stay visible.' },
    { sel: '#productSwitch', title: 'Daily or Weekly', body: '<b>Daily Brief</b>: media monitoring for MMC Group and the Albukhary Group. <b>Weekly Brief</b>: strategic intelligence for the week.' },
    { sel: daily ? '.ed-nav' : '#edSel', title: 'Choose the edition', body: daily ? 'The latest edition opens first. Use ‹ and › to step a day, or the date to pick from the calendar.' : 'Pick any week from the list.' },
    { sel: '#listenBtn', title: 'Listen to the Brief', body: 'Press <b>Listen</b> and the Brief is read to you: each key story, its brief and why it matters. Handy on the move.' },
    { sel: '#tabs', title: 'Sections', body: '<b>Executive Summary</b>: a two-minute read. <b>Full Report</b>: every story in full. <b>Ask</b>: question past editions. <b>Trends</b> and <b>Search Archive</b> for the wider picture.' },
    { sel: '.filterbar', tab: 'summary', title: 'Focus on a group or company', body: 'Filter by group or by company. Every count, section and story on the page follows the filter.' },
    { sel: '.kpis', tab: 'summary', title: 'At a glance', body: 'How many key highlights there are today, how many touch MMC Group and the Albukhary Group, and what is new since the previous edition.' },
    { sel: '.panel-navy', tab: 'summary', title: 'Executive highlights', body: 'The day\u2019s key stories in order. Click a headline to jump to the full story.' },
    { sel: '.story', tab: 'summary', title: 'Reading a story', body: 'Company, headline (opens the original article), the <b>Brief</b>, and <b>Insight</b>: tap it to see what it means for the group. Source and date sit at the bottom.' },
    { sel: '#sec-wn + .ind-chips', tab: 'summary', title: 'Wider news, by industry', body: 'Business news beyond GSC\u2019s monitoring, sorted by industry. Tap an industry to show only that one; tap a headline to open <b>What happened</b> and <b>Impact</b>. A blue dot marks news linked to MMC.' },
    { sel: '#noteBar', tab: 'summary', title: 'Notes, feedback and highlights', body: '<b>Add note</b> and <b>Feedback</b>: click, then click a story. <b>Highlight</b>: select any text and pick a colour. Only you and the Brief\u2019s administrators can see them.' },
    { sel: '#exportBtn', title: 'Share and export', body: '<b>Share</b> sends a protected link; recipients still sign in with their own code. <b>Export</b> gives a Word file or a printable PDF.' },
    { sel: '#addNewsBtn', title: 'Add news (editors)', body: 'Add one story (a link, PDF, screenshot or pasted text), or import a whole GSC report or the wider news by pasting the text or email, or uploading .eml, HTML or PDF. You always see a preview with checks first, and nothing reaches readers until it is published.' },
    { sel: '#themeBtn', title: 'Light or dark', body: 'Switch between light and dark mode.' },
    { sel: '#guideBtn', title: 'Need a reminder?', body: 'Replay this tour or read the full guide here at any time.' },
  ]
}
let tourState = null
async function startTour() {
  endTour(true)
  if (S.product === 'daily' || !S.me.report_types.includes('daily')) { if (S.tab !== 'summary') { S.tab = 'summary'; setHash(false); await render() } }
  else { S.product = 'daily'; S.editionId = defaultEdition('daily'); S.tab = 'summary'; setHash(false); await render() }
  await new Promise((r) => setTimeout(r, 350)) // notes bar is added after render
  const steps = tourSteps().filter((s) => !s.sel || (s.tab && s.tab !== S.tab) || visibleEl(s.sel))
  const layer = document.createElement('div'); layer.className = 'tour no-print'
  layer.innerHTML = `<div class="tour-ring" aria-hidden="true"></div><div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tourT" tabindex="-1"></div>`
  document.body.appendChild(layer)
  tourState = { steps, i: 0, layer, prevFocus: document.activeElement }
  const onKey = (e) => { if (!tourState) return; if (e.key === 'Escape') endTour(); else if (e.key === 'ArrowRight') tourGo(1); else if (e.key === 'ArrowLeft') tourGo(-1) }
  const onMove = () => tourState && placeTour(false)
  tourState.off = () => { document.removeEventListener('keydown', onKey); removeEventListener('resize', onMove); removeEventListener('scroll', onMove, true) }
  document.addEventListener('keydown', onKey); addEventListener('resize', onMove); addEventListener('scroll', onMove, true)
  layer.addEventListener('click', (e) => { if (e.target === layer) tourGo(1) })
  track('tour', 'start')
  showTourStep()
}
function visibleEl(sel) { const el = $(sel); if (!el || !el.getClientRects().length) return null; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' ? el : null }
function showTourStep() {
  const { steps, i, layer } = tourState
  const st = steps[i], last = i === steps.length - 1
  const card = $('.tour-card', layer)
  const ms = S.lang === 'ms'
  card.innerHTML = `<div class="tour-step">${i + 1} ${ms ? 'daripada' : 'of'} ${steps.length}</div><h3 id="tourT">${esc(st.title)}</h3><p>${st.body}</p>
    <div class="tour-dots" aria-hidden="true">${steps.map((_, k) => `<span class="${k === i ? 'on' : ''}"></span>`).join('')}</div>
    <div class="row"><button class="btn btn-sm btn-ghost" data-t="end">${last ? (ms ? 'Tutup' : 'Close') : (ms ? 'Langkau' : 'Skip tour')}</button><span class="spacer"></span>
    ${i ? `<button class="btn btn-sm" data-t="back">${ms ? 'Kembali' : 'Back'}</button>` : ''}<button class="btn btn-sm btn-primary" data-t="next">${last ? (ms ? 'Selesai' : 'Finish') : i ? (ms ? 'Seterusnya' : 'Next') : (ms ? 'Mula' : 'Start')}</button></div>`
  $$('[data-t]', card).forEach((b) => b.addEventListener('click', () => (b.dataset.t === 'end' ? endTour() : tourGo(b.dataset.t === 'next' ? 1 : -1))))
  const el = st.sel && visibleEl(st.sel)
  if (el) { const r = el.getBoundingClientRect(); if (r.top < 70 || r.bottom > innerHeight - 40) el.scrollIntoView({ block: r.height > innerHeight * 0.6 ? 'start' : 'center' }) }
  placeTour(true)
  card.focus({ preventScroll: true })
}
function placeTour() {
  const { steps, i, layer } = tourState
  const st = steps[i], ring = $('.tour-ring', layer), card = $('.tour-card', layer)
  const el = st.sel && visibleEl(st.sel)
  layer.classList.toggle('tour-center', !el)
  if (!el) { ring.style.cssText = 'display:none'; card.style.cssText = ''; return }
  const r = el.getBoundingClientRect(), pad = 6
  const top = Math.max(4, r.top - pad), h = Math.min(r.bottom + pad, innerHeight - 4) - top
  ring.style.cssText = `display:block;left:${r.left - pad}px;top:${top}px;width:${r.width + pad * 2}px;height:${Math.max(h, 20)}px`
  const cw = Math.min(360, innerWidth - 24), ch = card.offsetHeight || 220
  let y = r.bottom + 14
  if (y + ch > innerHeight - 8) y = r.top - ch - 14
  if (y < 8) y = Math.max(8, innerHeight - ch - 12)
  const x = Math.min(Math.max(12, r.left), innerWidth - cw - 12)
  card.style.cssText = `left:${x}px;top:${y}px;width:${cw}px`
}
function tourGo(d) {
  if (!tourState) return
  const n = tourState.i + d
  if (n >= tourState.steps.length) return endTour()
  if (n < 0) return
  tourState.i = n; showTourStep()
}
function endTour(silent) {
  if (!tourState) return
  const t = tourState; tourState = null
  t.off(); t.layer.remove()
  try { localStorage.setItem(TOUR_KEY(), new Date().toISOString()) } catch {}
  if (!silent) { track('tour', `end_${t.i + 1}_of_${t.steps.length}`); t.prevFocus?.focus?.(); toast(S.lang === 'ms' ? 'Anda boleh mengulang lawatan ini bila-bila masa melalui Panduan.' : 'You can replay the tour any time from Guide.') }
}
function openGuide() {
  track('guide', 'open')
  if (S.lang === 'ms') return openGuideMS()
  const ed = can('daily_edit'), adm = can('manage_access'), audit = can('view_audit')
  const sec = (id, t, body) => `<section class="guide-sec" id="g-${id}"><h3>${t}</h3>${body}</section>`
  const parts = [
    ['start', 'Getting started', `<ul><li>The latest edition opens first. Switch between <b>Daily Brief</b> and <b>Weekly Brief</b> at the top.</li><li>Daily: use ‹ › or the date to move between days. Weekly: pick the week from the list.</li><li>The Brief works on phone, tablet and desktop. Use the half-circle button for light or dark mode.</li></ul>`],
    ['read', 'Reading the Daily Brief', `<ul><li><b>Executive Summary</b>: start here. Key figures, the day\u2019s executive highlights, what changed since the previous edition, then stories by group.</li><li><b>Full Report</b>: every story in full, with the Insight open. Switch between <b>Cards</b>, <b>Table</b> and <b>Wording</b> (original text).</li><li>Each story shows the company, the <b>Brief</b> (what was reported) and the <b>Insight</b> (why it matters). Click the headline or <i>Original article</i> to read the source.</li><li>Links marked <span class="chip chip-grey">Isentia · licensed</span> come from a licensed media service: they may need a subscription and can expire.</li></ul>`],
    ['wn', 'Wider news', `<ul><li>Business news beyond GSC\u2019s monitoring, sorted by industry: ports and logistics, energy, engineering and construction, aviation, property and more.</li><li>Tap an industry to show only that one; tap <b>All</b> to show everything. Within each industry, news linked to MMC comes first (blue dot).</li><li>Tap a headline to open <b>What happened</b> and <b>Impact</b>. Check the original source before relying on any item.</li></ul>`],
    ['filter', 'Filtering', `<ul><li>Use <b>All Groups / MMC Group / Albukhary Group</b> and the company list to focus the page. Counts, sections and stories all follow the filter.</li><li>Choosing a parent company includes its subsidiaries.</li></ul>`],
    ['more', 'Ask, Trends and Archive', `<ul><li><b>Ask</b>: type a question such as \u201cWhat is the latest on MMC Ports?\u201d. Answers come only from published editions you can read, each with its date and source; if the evidence is thin, it says so.</li><li><b>Trends</b>: coverage over time by company and topic.</li><li><b>Search Archive</b>: search every edition you can read.</li></ul>`],
    ['notes', 'Notes, feedback and highlights', `<ul><li><b>📝 Add note</b>: click it, then click a story or section to pin a private note.</li><li><b>💬 Feedback</b>: the same, but sent to the Brief team (for example, a missing story or a wrong tag).</li><li><b>🖍 Highlight</b>: select any text in the Brief and pick a colour.</li><li><b>My notes</b> lists everything you have left. <b>Only you and the Brief\u2019s administrators can see your notes</b>; other readers cannot.</li></ul>`],
    ['share', 'Sharing and exporting', `<ul><li><b>Share</b>: send a protected link by WhatsApp, Telegram or email. It contains no report content; the recipient signs in with their own access code.</li><li><b>Export</b>: Word (summary or full report), or <b>Print / save as PDF</b>.</li><li>The Brief is confidential: please don\u2019t forward exports outside authorised MMC Group and Albukhary Group recipients.</li></ul>`],
  ]
  if (ed) parts.push(['add', 'For editors: adding news', `<ol><li>Click <b>+ Add news</b> on the edition bar.</li><li>Paste a link, upload a PDF or screenshot, or paste the article text, then click <b>Read</b>.</li><li>Check the draft headline, company tags, brief and insight. Anything the Brief could not confirm from the article (a date, a figure) is flagged: fix or remove it.</li><li>Tick <i>I have checked this against the article</i> and add it. It goes into the edition for the article\u2019s own date, as a draft until published.</li><li>To remove a story: <b>Admin \u203a Editions</b>, open the edition, then <b>Remove</b>.</li></ol>`])
  if (adm || audit) parts.push(['admin', 'For administrators', `<ul>${adm ? '<li><b>Admin \u203a Access codes</b>: create personal codes, set roles, and switch codes off.</li>' : ''}${audit ? '<li><b>Admin \u203a Notes &amp; feedback</b>: see every note and feedback with who left it; mark feedback done. On the report, tick <b>Everyone\u2019s</b> in the notes bar to see all notes in place.</li><li><b>Admin \u203a Audit log</b>: every publish, edit and access change.</li>' : ''}</ul>`])
  const m = modal(`<div class="row"><h2 style="font-size:1.25rem;margin:0">How to use the MMC Group Brief</h2><span class="spacer"></span><button class="btn btn-sm btn-primary" data-g="tour">▶ Take the tour</button><button class="btn btn-sm" data-close>Close</button></div>
    <nav class="guide-toc" aria-label="Guide sections">${parts.map(([id, t]) => `<a href="#g-${id}" data-gto="${id}">${t}</a>`).join('')}</nav>
    <div class="guide">${parts.map(([id, t, b]) => sec(id, t, b)).join('')}<p class="tiny muted">Questions or access problems: contact the Brief administrator at Arsela or MMC.</p></div>`)
  m.querySelector('.modal').classList.add('modal-guide')
  $('[data-close]', m).addEventListener('click', () => m.remove())
  $('[data-g]', m).addEventListener('click', () => { m.remove(); startTour() })
  $$('[data-gto]', m).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); $('#g-' + a.dataset.gto, m).scrollIntoView({ behavior: 'smooth', block: 'start' }) }))
  const onEsc = (e) => { if (e.key === 'Escape') { m.remove(); document.removeEventListener('keydown', onEsc) } }
  document.addEventListener('keydown', onEsc)
}

function openGuideMS() {
  const ed = can('daily_edit'), adm = can('manage_access'), audit = can('view_audit')
  const parts = [
    ['start', 'Bermula', `<ul><li>Edisi terkini dibuka dahulu. Tukar antara <b>Ringkasan Harian</b> dan <b>Ringkasan Mingguan</b> di bahagian atas.</li><li>Harian: gunakan ‹ › atau tarikh untuk bertukar hari. Mingguan: pilih minggu daripada senarai.</li><li>Tukar bahasa dengan butang <b>EN / BM</b>. Versi Bahasa Melayu diterjemah daripada teks asal Bahasa Inggeris dan setiap angka disemak; tajuk asal kekal dipaparkan.</li><li>Ringkasan boleh dibaca pada telefon, tablet dan komputer. Gunakan butang separuh bulatan untuk mod terang atau gelap.</li></ul>`],
    ['listen', 'Dengar Ringkasan', `<ul><li>Tekan <b>🔊 Dengar</b> pada bar edisi. Ringkasan dibacakan: berita utama, ringkasan dan mengapa ia penting, diikuti berita lain berkaitan syarikat kumpulan.</li><li>Gunakan ⏮ ⏯ ⏭ untuk berhenti seketika atau melangkau berita, dan pilih kelajuan bacaan. Berita yang sedang dibaca akan diserlahkan.</li><li>Dalam Bahasa Inggeris, Ringkasan dibaca dengan suara semula jadi. Dalam Bahasa Melayu, suara Bahasa Melayu pada peranti anda digunakan, jadi kualitinya bergantung pada peranti.</li></ul>`],
    ['read', 'Membaca Ringkasan Harian', `<ul><li><b>Ringkasan Eksekutif</b>: mulakan di sini. Angka utama, sorotan eksekutif hari ini, apa yang berubah sejak edisi sebelumnya, kemudian berita mengikut kumpulan.</li><li><b>Laporan Penuh</b>: setiap berita secara lengkap. Tukar antara <b>Kad</b>, <b>Jadual</b> dan <b>Teks asal</b>.</li><li>Setiap berita menunjukkan syarikat, <b>Ringkasan</b> (apa yang dilaporkan) dan <b>Analisis</b> (mengapa ia penting). Tekan tajuk atau <i>Artikel asal</i> untuk membaca sumber.</li><li>Pautan bertanda <span class="chip chip-grey">Isentia · licensed</span> datang daripada perkhidmatan media berlesen: mungkin memerlukan langganan dan boleh tamat tempoh.</li></ul>`],
    ['wn', 'Berita lain', `<ul><li>Berita perniagaan di luar pemantauan GSC, disusun mengikut industri: pelabuhan dan logistik, tenaga, kejuruteraan dan pembinaan, penerbangan, hartanah dan lain-lain.</li><li>Tekan industri untuk memaparkan industri itu sahaja; tekan <b>Semua</b> untuk memaparkan semuanya. Dalam setiap industri, berita berkaitan MMC didahulukan (titik biru).</li><li>Tekan tajuk untuk membuka <b>Apa yang berlaku</b> dan <b>Kesan</b>. Semak sumber asal sebelum bergantung pada mana-mana berita.</li></ul>`],
    ['filter', 'Menapis', `<ul><li>Gunakan <b>Semua Kumpulan / Kumpulan MMC / Kumpulan Albukhary</b> dan senarai syarikat untuk fokus. Bilangan, bahagian dan berita semuanya mengikut tapisan.</li><li>Memilih syarikat induk turut merangkumi anak syarikatnya.</li></ul>`],
    ['more', 'Tanya, Trend dan Arkib', `<ul><li><b>Tanya</b>: taip soalan seperti \u201cApakah perkembangan terkini MMC Ports?\u201d. Jawapan hanya daripada edisi diterbitkan yang boleh anda baca, setiap satu dengan tarikh dan sumber.</li><li><b>Trend</b>: liputan dari semasa ke semasa mengikut syarikat dan topik.</li><li><b>Cari Arkib</b>: cari setiap edisi yang boleh anda baca.</li></ul>`],
    ['notes', 'Nota, maklum balas dan serlahan', `<ul><li><b>📝 Tambah nota</b>: tekan, kemudian tekan berita atau bahagian untuk menyematkan nota peribadi.</li><li><b>💬 Maklum balas</b>: sama, tetapi dihantar kepada pasukan Ringkasan (contohnya berita yang tertinggal atau tanda syarikat yang salah).</li><li><b>🖍 Serlahkan</b>: pilih mana-mana teks dan pilih warna.</li><li><b>Nota saya</b> menyenaraikan semua yang anda tinggalkan. <b>Hanya anda dan pentadbir Ringkasan boleh melihat nota anda</b>; pembaca lain tidak boleh.</li></ul>`],
    ['share', 'Berkongsi dan mengeksport', `<ul><li><b>Kongsi</b>: hantar pautan yang dilindungi melalui WhatsApp, Telegram atau e-mel. Pautan tidak mengandungi kandungan laporan; penerima log masuk dengan kod akses sendiri.</li><li><b>Eksport</b>: Word (ringkasan atau laporan penuh), atau <b>Cetak / simpan sebagai PDF</b>.</li><li>Ringkasan ini sulit: jangan majukan eksport kepada pihak selain penerima Kumpulan MMC dan Kumpulan Albukhary yang dibenarkan.</li></ul>`],
  ]
  if (ed) parts.push(['add', 'Untuk editor: menambah berita', `<ol><li>Tekan <b>+ Tambah berita</b> pada bar edisi.</li><li>Tampal pautan, muat naik PDF atau tangkapan skrin, atau tampal teks artikel, kemudian tekan <b>Read</b>.</li><li>Semak draf tajuk, tanda syarikat, ringkasan dan analisis. Apa-apa yang tidak dapat disahkan daripada artikel (tarikh, angka) akan ditanda: betulkan atau buang.</li><li>Tandakan kotak pengesahan dan tambah. Berita dimasukkan ke dalam edisi bagi tarikh artikel itu sendiri, sebagai draf sehingga diterbitkan.</li><li>Untuk membuang berita: <b>Admin \u203a Editions</b>, buka edisi, kemudian <b>Remove</b>.</li></ol>`])
  if (adm || audit) parts.push(['admin', 'Untuk pentadbir', `<ul>${adm ? '<li><b>Admin \u203a Access codes</b>: cipta kod peribadi, tetapkan peranan dan matikan kod.</li>' : ''}${audit ? '<li><b>Admin \u203a Notes &amp; feedback</b>: lihat setiap nota dan maklum balas berserta penulisnya; tandakan maklum balas sebagai selesai.</li><li><b>Admin \u203a Audit log</b>: setiap penerbitan, suntingan dan perubahan akses.</li>' : ''}</ul>`])
  const m = modal(`<div class="row"><h2 style="font-size:1.25rem;margin:0">Cara menggunakan Ringkasan Kumpulan MMC</h2><span class="spacer"></span><button class="btn btn-sm btn-primary" data-g="tour">▶ Ikuti lawatan</button><button class="btn btn-sm" data-close>Tutup</button></div>
    <nav class="guide-toc" aria-label="Bahagian panduan">${parts.map(([id, t]) => `<a href="#g-${id}" data-gto="${id}">${t}</a>`).join('')}</nav>
    <div class="guide">${parts.map(([id, t, b]) => `<section class="guide-sec" id="g-${id}"><h3>${t}</h3>${b}</section>`).join('')}<p class="tiny muted">Soalan atau masalah akses: hubungi pentadbir Ringkasan di Arsela atau MMC.</p></div>`)
  m.querySelector('.modal').classList.add('modal-guide')
  $('[data-close]', m).addEventListener('click', () => m.remove())
  $('[data-g]', m).addEventListener('click', () => { m.remove(); startTour() })
  $$('[data-gto]', m).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); $('#g-' + a.dataset.gto, m).scrollIntoView({ behavior: 'smooth', block: 'start' }) }))
  const onEsc = (e) => { if (e.key === 'Escape') { m.remove(); document.removeEventListener('keydown', onEsc) } }
  document.addEventListener('keydown', onEsc)
}

// ------------------------------------------------------------- language switch
const CHROME_BM = {
  'Confidential — for authorised MMC Group and Albukhary Group recipients. Daily Brief: combined news supplied by GSC and wider news. Weekly Brief: Maida Vale.':
    'Sulit — untuk penerima Kumpulan MMC dan Kumpulan Albukhary yang dibenarkan. Ringkasan Harian: berita gabungan yang dibekalkan oleh GSC dan berita lain. Ringkasan Mingguan: Maida Vale.',
}
function applyChrome() {
  document.documentElement.lang = S.lang === 'ms' ? 'ms' : 'en'
  $$('[data-i18n]').forEach((el) => { const k = el.dataset.i18n; el.textContent = S.lang === 'ms' ? (BM[k] || CHROME_BM[k] || k) : k })
  $$('#langSwitch [data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === S.lang)))
}
function setLang(lang) {
  if (lang === S.lang) return
  S.lang = lang === 'ms' ? 'ms' : 'en'
  try { localStorage.setItem('mmcb-lang', S.lang) } catch {}
  track('lang', S.lang)
  if (listen) stopListen()
  applyChrome(); render()
}
const trState = {}
async function loadTranslation(id) {
  if (trState[id] === 'loading') return
  trState[id] = 'loading'
  try {
    const r = await api(`/api/edition/${encodeURIComponent(id)}/translation`, { allowError: true })
    if (r && r.ok) { S.tr[id] = r.translation; trState[id] = 'done' } else trState[id] = 'failed'
  } catch { trState[id] = 'failed' }
  if (S.editionId === id && S.lang === 'ms' && ['summary', 'report'].includes(S.tab)) render()
}
function trNote() {
  if (S.lang !== 'ms') return ''
  if (S.product !== 'daily') return '<p class="tr-note">Kandungan Ringkasan Mingguan dipaparkan dalam Bahasa Inggeris.</p>'
  const st = trState[S.editionId], tr = S.tr[S.editionId]
  if (!tr && st !== 'failed') return '<p class="tr-note tr-wait" role="status"><span class="spin" aria-hidden="true"></span> Menyediakan versi Bahasa Melayu… teks Bahasa Inggeris dipaparkan sementara.</p>'
  if (!tr) return '<p class="tr-note">Versi Bahasa Melayu tidak dapat disediakan buat masa ini; teks dipaparkan dalam Bahasa Inggeris.</p>'
  const left = tr.failed?.length || 0
  return `<p class="tr-note">Versi Bahasa Melayu, diterjemah daripada teks asal Bahasa Inggeris.${left ? ` ${left} item kekal dalam Bahasa Inggeris kerana angkanya tidak dapat disahkan.` : ''} Tukar ke <button type="button" class="linkish" data-lang-en>EN</button> untuk teks asal.</p>`
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-lang-en]')) setLang('en') })

// ------------------------------------------------------------- Read to me
let listen = null
// Device voices: keep to the chosen voice (female or male) and prefer the most natural ones
// (Apple "Premium/Enhanced", Microsoft "Natural", Google voices); the robotic ones come last.
const F_NAMES = /samantha|serena|kate|martha|stephanie|karen|moira|tessa|fiona|victoria|allison|ava|susan|zoe|catherine|sonia|libby|hazel|maisie|mia|aria|jenny|emma|natasha|clara|sara|yasmin|amira|damayanti|gadis|female|woman|salli|joanna|amy|emily|olivia|ellie|bella/i
const M_NAMES = /daniel|arthur|oliver|alex\b|fred|aaron|gordon|\blee\b|rishi|thomas|ryan|george|guy|davis|tony|brian|christopher|eric|osman|ardi|\bmale\b|man\b|matthew|joey|justin|liam|william|james/i
function pickVoice(lang, gender = 'f') {
  if (!('speechSynthesis' in window)) return null
  const vs = speechSynthesis.getVoices()
  const want = lang === 'ms' ? ['ms', 'id'] : ['en-gb', 'en-au', 'en-ie', 'en-nz', 'en-us', 'en']
  let best = null, top = -1e9
  for (const v of vs) {
    const l = v.lang.toLowerCase().replace('_', '-'), wi = want.findIndex((w) => l.startsWith(w))
    if (wi < 0) continue
    const isF = F_NAMES.test(v.name) && !/\bmale\b/i.test(v.name), isM = M_NAMES.test(v.name) && !isF
    let sc = 40 - wi * 4
    if (/natural|neural|premium|enhanced|online/i.test(v.name)) sc += 60
    else if (/google|siri/i.test(v.name)) sc += 35
    if (/compact|espeak|robot|novelty|whisper|bad news|bells|boing|bubbles|cellos|zarvox|trinoids|albert|jester|organ|superstar|wobble|grandma|grandpa|eddy|flo|reed|rocko|sandy|shelley/i.test(v.name)) sc -= 200
    if (gender === 'f') sc += isF ? 120 : isM ? -120 : 0
    else sc += isM ? 120 : isF ? -120 : 0
    if (sc > top) { top = sc; best = v }
  }
  return best
}
function voicesReady() {
  return new Promise((res) => {
    if (!('speechSynthesis' in window)) return res(false)
    if (speechSynthesis.getVoices().length) return res(true)
    const t = setTimeout(() => res(speechSynthesis.getVoices().length > 0), 1500)
    speechSynthesis.addEventListener('voiceschanged', () => { clearTimeout(t); res(true) }, { once: true })
  })
}
async function startListen(m) {
  if (listen) stopListen()
  const lang = S.lang === 'ms' ? 'ms' : 'en'
  const ms = lang === 'ms'
  let r
  let saved = 'f'
  try { saved = JSON.parse(localStorage.getItem('mmcb-listen') || '{}').voice === 'm' ? 'm' : 'f' } catch {}
  try { r = await api(`/api/edition/${encodeURIComponent(m.id)}/listen?lang=${lang}&voice=${saved}`) } catch (e) { return toast(e.message) }
  let pref = { voice: 'f', rate: 1 }
  try { pref = { ...pref, ...JSON.parse(localStorage.getItem('mmcb-listen') || '{}') } } catch {}
  let device = ms || !r.server_voice
  await voicesReady()
  if (device) {
    if (!('speechSynthesis' in window) || !pickVoice(lang, pref.voice)) {
      return toast(ms ? 'Peranti ini tiada suara Bahasa Melayu. Tukar ke EN untuk mendengar dalam Bahasa Inggeris, atau pasang suara Bahasa Melayu dalam tetapan peranti.' : 'This device has no voice for reading aloud.', 7000)
    }
  }
  const bar = document.createElement('div'); bar.id = 'listenBar'; bar.className = 'listen-bar no-print'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', ms ? 'Pemain Dengar' : 'Listen player')
  bar.innerHTML = `<div class="lb-ctrl">
      <button type="button" class="lb-btn" data-l="prev" aria-label="${ms ? 'Sebelumnya' : 'Previous'}">⏮</button>
      <button type="button" class="lb-btn lb-play" data-l="play" aria-label="${ms ? 'Jeda' : 'Pause'}">⏸</button>
      <button type="button" class="lb-btn" data-l="next" aria-label="${ms ? 'Seterusnya' : 'Next'}">⏭</button></div>
    <div class="lb-text"><b>${ms ? 'Ringkasan Harian' : 'Daily Brief'} · ${esc(fmtDate(m.edition_date, { dow: true }))}</b><span class="lb-cap" aria-live="polite"></span><div class="lb-prog"><span></span></div></div>
    <label class="lb-opt"><span>${ms ? 'Suara' : 'Voice'}</span><select id="lbVoice" class="lb-sel"><option value="f" ${pref.voice === 'f' ? 'selected' : ''}>${ms ? 'Wanita' : 'Female'}</option><option value="m" ${pref.voice === 'm' ? 'selected' : ''}>${ms ? 'Lelaki' : 'Male'}</option></select></label>
    <label class="lb-opt"><span>${ms ? 'Kelajuan' : 'Speed'}</span><select id="lbRate" class="lb-sel">${[[0.75, ms ? 'Perlahan' : 'Slow'], [0.9, ms ? 'Santai' : 'Relaxed'], [1, ms ? 'Biasa' : 'Normal'], [1.15, ''], [1.3, ''], [1.5, ms ? 'Pantas' : 'Fast']].map(([x, l]) => `<option value="${x}" ${x === pref.rate ? 'selected' : ''}>${x}×${l ? ' · ' + l : ''}</option>`).join('')}</select></label>
    <button type="button" class="lb-btn lb-x" data-l="close" aria-label="${ms ? 'Tutup' : 'Close'}">✕</button>`
  document.body.appendChild(bar)
  listen = { m, lang, segs: r.segments, i: 0, device, audio: device ? null : new Audio(), rate: pref.rate, voice: pref.voice, paused: false, bar, gen: 0 }
  const savePref = () => { try { localStorage.setItem('mmcb-listen', JSON.stringify({ voice: listen.voice, rate: listen.rate })) } catch {} }
  $$('[data-l]', bar).forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.l
    if (k === 'close') return stopListen()
    if (k === 'play') return togglePause()
    playSeg(listen.i + (k === 'next' ? 1 : -1))
  }))
  $('#lbRate', bar).addEventListener('change', (e) => { listen.rate = +e.target.value; savePref(); if (listen.audio && !listen.device) listen.audio.playbackRate = listen.rate; else playSeg(listen.i) })
  $('#lbVoice', bar).addEventListener('change', (e) => { listen.voice = e.target.value; savePref(); playSeg(listen.i) })
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: `${ms ? 'Ringkasan Harian' : 'Daily Brief'} · ${fmtDate(m.edition_date, { dow: true })}`, artist: 'MMC Group Brief', artwork: [{ src: '/static/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }] })
    navigator.mediaSession.setActionHandler('pause', () => togglePause(true))
    navigator.mediaSession.setActionHandler('play', () => togglePause(false))
    navigator.mediaSession.setActionHandler('nexttrack', () => playSeg(listen.i + 1))
    navigator.mediaSession.setActionHandler('previoustrack', () => playSeg(listen.i - 1))
  }
  track('listen', `start_${lang}`)
  playSeg(0)
}
function segUrl(i) { return `/api/edition/${encodeURIComponent(listen.m.id)}/listen/${i}?lang=en&voice=${listen.voice}` }
function markReading(anchor) {
  $$('.reading').forEach((x) => x.classList.remove('reading'))
  const el = anchor && document.getElementById(anchor)
  if (el) { el.classList.add('reading'); const r = el.getBoundingClientRect(); if (r.top < 80 || r.top > innerHeight * 0.6) el.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
}
function playSeg(i) {
  if (!listen) return
  if (i < 0) i = 0
  if (i >= listen.segs.length) return finishListen()
  const L = listen, gen = ++L.gen
  L.i = i; L.paused = false
  const seg = L.segs[i]
  $('.lb-cap', L.bar).textContent = seg.text.length > 140 ? seg.text.slice(0, 137) + '…' : seg.text
  $('.lb-prog span', L.bar).style.width = `${Math.round(((i + 1) / L.segs.length) * 100)}%`
  $('[data-l=play]', L.bar).textContent = '⏸'
  markReading(seg.anchor)
  if (!L.device) {
    L.audio.onended = () => { if (listen === L && gen === L.gen) playSeg(i + 1) }
    L.audio.onerror = () => {
      if (listen !== L || gen !== L.gen) return
      // The studio voice can be unavailable (e.g. its daily allowance is used up): carry on with
      // this device's own voice, keeping the chosen female or male voice.
      if (pickVoice('en', L.voice)) { if (!L.toldDevice) toast('The studio voice is resting for today, so your device’s own voice is reading. Choose Female or Male below.', 6000); L.toldDevice = true; L.device = true; if (L.audio) { L.audio.pause(); L.audio.src = '' } playSeg(i) }
      else { toast('No voice is available on this device right now. Please try again later.', 6000); stopListen() }
    }
    L.audio.src = segUrl(i); L.audio.playbackRate = L.rate
    L.audio.play().catch(() => {})
    return
  }
  // Device voice: speak sentence by sentence (long utterances stop early on some browsers).
  speechSynthesis.cancel()
  const parts = seg.text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [seg.text]
  const v = pickVoice(L.lang, L.voice)
  parts.forEach((txt, k) => {
    const u = new SpeechSynthesisUtterance(txt.trim())
    // Device voices sound more natural a touch slower than their default pace.
    u.voice = v; u.lang = v?.lang || (L.lang === 'ms' ? 'ms-MY' : 'en-GB'); u.rate = Math.max(0.5, L.rate * 0.95); u.pitch = 1
    if (k === parts.length - 1) u.onend = () => { if (listen === L && gen === L.gen && !L.paused) playSeg(i + 1) }
    speechSynthesis.speak(u)
  })
}
function togglePause(force) {
  const L = listen; if (!L) return
  const pause = force === undefined ? !L.paused : force
  L.paused = pause
  if (L.audio) pause ? L.audio.pause() : L.audio.play().catch(() => {})
  else pause ? speechSynthesis.pause() : speechSynthesis.resume()
  const b = $('[data-l=play]', L.bar); b.textContent = pause ? '▶' : '⏸'; b.setAttribute('aria-label', pause ? (L.lang === 'ms' ? 'Main' : 'Play') : (L.lang === 'ms' ? 'Jeda' : 'Pause'))
}
function finishListen() { if (listen) track('listen', `done_${listen.lang}`); stopListen() }
function stopListen() {
  const L = listen; if (!L) return
  listen = null
  L.gen++
  if (L.audio) { L.audio.pause(); L.audio.src = '' }
  if ('speechSynthesis' in window) speechSynthesis.cancel()
  L.bar.remove()
  $$('.reading').forEach((x) => x.classList.remove('reading'))
}
