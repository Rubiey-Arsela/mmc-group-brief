#!/usr/bin/env node
// End-to-end checks against a running instance (default http://127.0.0.1:8788).
//   MMCB_ADMIN_CODE=… node scripts/e2e.mjs [--base URL] [--shots DIR]
// Creates two throw-away reader codes, checks server-side authorisation,
// drives the UI on desktop and mobile, then revokes the codes it created.
import { createRequire } from 'node:module'
// Playwright is resolved from the project or a global install (require works with NODE_PATH).
const { chromium } = createRequire(import.meta.url)('playwright')
import { mkdirSync } from 'node:fs'

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d }
const base = arg('base', 'http://127.0.0.1:8788').replace(/\/$/, '')
const shots = arg('shots', '')
const adminCode = process.env.MMCB_ADMIN_CODE
if (!adminCode) { console.error('Set MMCB_ADMIN_CODE'); process.exit(1) }
if (shots) mkdirSync(shots, { recursive: true })

let pass = 0, fail = 0
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg) } else { fail++; console.log('  ✗', msg) } }

function client() {
  let cookie = ''
  return async (path, body, method, extraHeaders = {}) => {
    const headers = { 'x-requested-with': 'mmcb', cookie, ...extraHeaders }
    if (body !== undefined) headers['content-type'] = 'application/json'
    const r = await fetch(base + path, { method: method || (body === undefined ? 'GET' : 'POST'), headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' })
    const sc = r.headers.get('set-cookie'); if (sc && /mmcb_s=[^;]/.test(sc)) cookie = sc.split(';')[0]
    const text = await r.text(); let json = {}; try { json = JSON.parse(text) } catch {}
    return { status: r.status, json, text, headers: r.headers }
  }
}

console.log('API authorisation')
const EMAIL = process.env.MMCB_TEST_EMAIL || 'e2e.test@arselaresources.com.au'
const anon = client()
for (const p of ['/api/me', '/api/bootstrap', '/api/edition/D-2026-12-18', '/api/search?q=port', '/api/admin/editions', '/api/export/D-2026-12-18.docx']) {
  const r = await anon(p); ok(r.status === 401, `anonymous ${p} → ${r.status}`)
}
const r0 = await anon('/'); ok(r0.status === 302 && /\/login/.test(r0.headers.get('location') || ''), 'anonymous / redirects to sign-in')
const dom = await anon('/api/login', { name: 'E2E outsider', email: 'someone@gmail.com', code: adminCode }); ok(dom.status === 403, 'email outside allowed domains rejected even with a valid code')
const bad = await anon('/api/login', { name: 'E2E wrong', email: EMAIL, code: 'WRONG-CODE-0000' }); ok(bad.status === 401, 'wrong code rejected')
const csrf = await anon('/api/login', { name: 'E2E csrf', code: adminCode }, 'POST', { 'x-requested-with': '', origin: 'https://evil.example' }); ok(csrf.status === 403, 'cross-origin sign-in blocked')

const admin = client()
const li = await admin('/api/login', { name: 'E2E admin', email: EMAIL, code: adminCode }); ok(li.json.ok, 'admin signs in')
const mk = async (label, roles, workspaces, report_types) => (await admin('/api/admin/codes', { label, roles, workspaces, report_types, expires_days: 1 })).json
const cA = await mk('E2E MMC daily reader', ['reader'], ['mmc'], ['daily'])
const cB = await mk('E2E Albukhary reader', ['reader'], ['albukhary'], ['daily', 'weekly'])
ok(cA.ok && cB.ok, 'admin creates reader codes')
const cP = (await admin('/api/admin/codes', { label: 'E2E personal', roles: ['gsc_editor'], workspaces: ['mmc'], report_types: ['daily'], bound_email: 'owner.test@mmc.com.my', expires_days: 1 })).json
ok(cP.ok, 'admin creates a personal staff code')
ok((await client()('/api/login', { name: 'E2E thief', email: EMAIL, code: cP.code })).status === 401, 'personal code refused with a different email')
const pc = client(); ok((await pc('/api/login', { name: 'E2E owner', email: 'owner.test@mmc.com.my', code: cP.code })).json.ok, 'personal code works for its owner')
ok((await admin('/api/admin/codes', { label: 'E2E weak staff', roles: ['gsc_editor'], workspaces: ['mmc'], report_types: ['daily'], custom_code: '9876' })).status === 400, 'short chosen code refused for staff roles')
const cC = (await admin('/api/admin/codes', { label: 'E2E chosen reader', roles: ['reader'], workspaces: ['mmc'], report_types: ['daily'], custom_code: '9876', expires_days: 1 })).json
ok(cC.ok && (await client()('/api/login', { name: 'E2E pin', email: EMAIL, code: '9876' })).json.ok, 'chosen reader code works (and a revoked code can be issued again)')
await admin(`/api/admin/codes/${cP.id}/revoke`, {}); await admin(`/api/admin/codes/${cC.id}/revoke`, {})

const ra = client(); await ra('/api/login', { name: 'E2E reader A', email: EMAIL, code: cA.code })
const me = (await ra('/api/me')).json; ok(me.workspaces?.join() === 'mmc' && me.report_types?.join() === 'daily', 'reader A grant is MMC + daily')
ok((await ra('/api/admin/editions')).status === 403, 'reader cannot open admin API')
ok((await ra('/api/admin/codes', { label: 'x', roles: ['platform_admin'], workspaces: ['mmc'], report_types: ['daily'] })).status === 403, 'reader cannot mint codes')
ok((await ra('/api/edition/W-2026-37')).status === 404, 'MMC daily reader cannot open a weekly edition')
const ed = (await ra('/api/edition/D-2026-12-16')).json
const groups = new Set((ed.view?.data?.highlights || []).map((h) => h.group))
ok(ed.ok && !groups.has('drb_hicom') && !groups.has('tradewinds'), 'Albukhary highlights stripped server-side for MMC reader')
const ask = (await ra('/api/ask', { question: 'What is the latest coverage of Proton?' })).json
ok(!(ask.result?.evidence || []).some((e) => (e.companies || []).includes('proton')), 'Ask returns no Albukhary evidence to MMC reader')
const srch = (await ra('/api/search?q=Bank%20Muamalat')).json
ok(!(srch.hits || []).some((h) => /muamalat/i.test(h.title)), 'Search returns no Albukhary records to MMC reader')

const rb = client(); await rb('/api/login', { name: 'E2E reader B', email: EMAIL, code: cB.code })
const edb = (await rb('/api/edition/D-2026-12-16')).json
ok(!(edb.view?.data?.highlights || []).some((h) => h.group === 'mmc'), 'MMC highlights stripped for Albukhary reader')

await admin(`/api/admin/codes/${cA.id}/revoke`, {})
ok((await ra('/api/me')).status === 401, 'revoking a code ends its sessions immediately')

console.log('UI')
const browser = await chromium.launch()
async function signIn(page, code, name) {
  await page.goto(base + '/login')
  await page.fill('#email', EMAIL); await page.fill('#name', name); await page.fill('#code', code)
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login')), page.click('button[type=submit]')])
}
const errors = []
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
const page = await desk.newPage()
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await signIn(page, cB.code, 'E2E reader B')
await page.goto(base + '/#/daily/D-2026-12-18/summary'); await page.waitForSelector('.story')
ok(await page.locator('.story').count() > 0, 'daily summary renders stories')
ok(await page.waitForSelector('.tour-card', { timeout: 5000 }).then(() => true).catch(() => false), 'guided tour opens on first visit')
let tourSteps = 0
while (await page.locator('.tour-card').count() && tourSteps < 30) { await page.click('.tour-card [data-t=next]'); tourSteps++; await page.waitForTimeout(80) }
ok(tourSteps >= 8 && !(await page.locator('.tour').count()), `tour steps through to the end (${tourSteps} steps)`)
await page.reload(); await page.waitForSelector('.story'); await page.waitForTimeout(1200)
ok(!(await page.locator('.tour').count()), 'tour does not reopen once seen')
await page.click('#guideBtn'); await page.click('[data-gm=guide]')
ok(await page.locator('.modal-guide .guide-sec').count() >= 6, 'written guide opens from Guide button')
await page.keyboard.press('Escape')
if (shots) await page.screenshot({ path: `${shots}/readerB-daily.png`, fullPage: true })
await page.close()

const p2 = await desk.newPage()
p2.on('pageerror', (e) => errors.push(e.message))
await signIn(p2, adminCode, 'E2E admin')
const views = [['daily/D-2026-12-18/summary', '.story'], ['daily/D-2026-12-18/report', '.section-title'], ['daily/D-2026-12-16/report', '.section-title'], ['daily/D-2026-12-20/summary', '.empty'], ['daily/D-2026-12-18/trends', 'svg.chart'], ['daily/D-2026-12-18/ask', '#askForm'],
  ['weekly/W-2026-37/summary', '.hl-list'], ['weekly/W-2026-37/report', '.story'], ['weekly/W-2026-37/indicators', '.ind-table'], ['daily/D-2026-12-18/indicators', '.ind-table'], ['weekly/W-2026-37/watchlist', '.hl-list'], ['weekly/W-2026-37/trends', 'svg.chart'], ['daily/D-2026-12-18/archive', 'table.data'], ['daily/D-2026-12-18/admin', '.subnav']]
for (const [h, sel] of views) {
  await p2.goto(`${base}/#/${h}`); await p2.reload()
  const found = await p2.waitForSelector(sel, { timeout: 8000 }).then(() => true).catch(() => false)
  ok(found, `view ${h}`)
  if (shots) await p2.screenshot({ path: `${shots}/${h.replace(/\//g, '_')}.png`, fullPage: true })
}
await p2.goto(`${base}/#/daily/D-2026-12-18/ask`); await p2.reload(); await p2.waitForSelector('#askForm')
await p2.click('.suggest button >> nth=0'); await p2.waitForSelector('#askOut .panel', { timeout: 8000 })
ok(await p2.locator('#askOut .evidence').count() > 0, 'suggested question returns cited evidence')
if (shots) await p2.screenshot({ path: `${shots}/ask-answer.png`, fullPage: true })
for (const t of ['analytics', 'access', 'import', 'audit']) {
  await p2.goto(`${base}/#/daily/D-2026-12-18/admin`); await p2.reload(); await p2.waitForSelector('.subnav')
  await p2.click(`[data-a=${t}]`); await p2.waitForTimeout(700)
  ok(!(await p2.locator('#adminView .banner-err').count()), `admin ${t} loads`)
  if (shots) await p2.screenshot({ path: `${shots}/admin-${t}.png`, fullPage: true })
}
await p2.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
await p2.goto(`${base}/#/daily/D-2026-12-16/summary`); await p2.waitForSelector('.story')
if (shots) await p2.screenshot({ path: `${shots}/dark-daily.png`, fullPage: true })

const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
await mob.addInitScript(() => localStorage.setItem('mmcb-tour-off', '1'))
const p3 = await mob.newPage()
p3.on('pageerror', (e) => errors.push(e.message))
await signIn(p3, adminCode, 'E2E mobile')
await p3.goto(base + '/#/daily/D-2026-12-16/summary'); await p3.waitForSelector('.story')
const overflow = await p3.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
ok(overflow <= 1, `no horizontal overflow on mobile (${overflow}px)`)
if (shots) await p3.screenshot({ path: `${shots}/mobile-daily.png`, fullPage: true })
await p3.goto(base + '/#/weekly/W-2026-37/summary'); await p3.reload(); await p3.waitForSelector('.hl-list')
if (shots) await p3.screenshot({ path: `${shots}/mobile-weekly.png`, fullPage: true })
await browser.close()
ok(!errors.length, `no browser errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`)

await admin(`/api/admin/codes/${cB.id}/revoke`, {})
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
