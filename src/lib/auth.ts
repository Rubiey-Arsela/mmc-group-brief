// Name + access-code sign-in, sessions, roles and entitlements.
//
// - Access codes are admin-generated (≈60 bits of entropy), shown once, and
//   stored only as SHA-256 hashes. Each code carries roles, company
//   workspaces (mmc / albukhary) and report types (daily / weekly).
// - The self-entered name is recorded for accountability only. It is NOT
//   proof of identity (SOW §6); production identity is to be agreed with GSC.
// - Session cookie holds a random token; the DB stores only its hash.
// - Rotating or revoking a code ends every session created with it.
// - Every authorisation decision is made here, server-side.

import type { Context, Next } from 'hono'
import type { AppEnv, Bindings, ReportType, Role, Session, Workspace } from './types'
import { ROLES, REPORT_TYPES, WORKSPACES } from './types'
import { deviceFrom, normaliseCode, nowSql, randomToken, safeJson, sha256Hex, timingSafeEqual } from './util'

export const SESSION_COOKIE = 'mmcb_s'

export type Permission =
  | 'daily_edit' | 'daily_publish' | 'weekly_edit' | 'weekly_publish'
  | 'manage_access' | 'view_analytics' | 'manage_taxonomy' | 'view_audit' | 'admin_area'

const PERMS: Record<Permission, Role[]> = {
  daily_edit: ['gsc_editor', 'gsc_approver', 'platform_admin'],
  daily_publish: ['gsc_approver', 'platform_admin'],
  weekly_edit: ['mv_editor', 'platform_admin'],
  weekly_publish: ['mv_editor', 'platform_admin'],
  manage_access: ['workspace_admin', 'platform_admin'],
  view_analytics: ['workspace_admin', 'platform_admin'],
  manage_taxonomy: ['gsc_editor', 'gsc_approver', 'mv_editor', 'workspace_admin', 'platform_admin'],
  view_audit: ['workspace_admin', 'platform_admin'],
  admin_area: ['gsc_editor', 'gsc_approver', 'mv_editor', 'workspace_admin', 'platform_admin'],
}

export function can(s: Session | undefined, p: Permission): boolean {
  return !!s && s.roles.some((r) => PERMS[p].includes(r))
}
export function canEdit(s: Session, type: ReportType) {
  return can(s, type === 'daily' ? 'daily_edit' : 'weekly_edit')
}
export function canPublish(s: Session, type: ReportType) {
  return can(s, type === 'daily' ? 'daily_publish' : 'weekly_publish')
}
export function isStaff(s: Session) {
  return can(s, 'admin_area')
}
export function permissionsOf(s: Session): Permission[] {
  return (Object.keys(PERMS) as Permission[]).filter((p) => can(s, p))
}

export function hashCode(code: string) {
  return sha256Hex('mmcb-code:' + normaliseCode(code))
}

async function setting(db: D1Database, key: string, fallback: string) {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>()
  return r?.value ?? fallback
}

export function clientKey(c: Context<AppEnv>) {
  return sha256Hex('ip:' + (c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local'))
}

export async function audit(db: D1Database, actor: string, action: string, target = '', detail = '', sessionId = '') {
  await db
    .prepare('INSERT INTO audit_log (actor, session_id, action, target, detail) VALUES (?,?,?,?,?)')
    .bind(actor, sessionId, action, target, detail.slice(0, 500))
    .run()
}

export type LoginResult =
  | { ok: true; token: string; session: Session; maxAge: number }
  | { ok: false; status: number; error: string }

// Allowed work-email domains (settings.allowed_email_domains). The address is
// self-declared: it filters who may use a code, it does not prove identity.
export async function allowedDomains(db: D1Database): Promise<string[]> {
  return safeJson<string[]>(await setting(db, 'allowed_email_domains', '[]'), []).map((d) => d.toLowerCase().trim()).filter(Boolean)
}
export function emailDomainOk(email: string, domains: string[]) {
  const m = /^[a-z0-9._%+'-]+@([a-z0-9-]+(\.[a-z0-9-]+)+)$/.exec(email)
  return !!m && domains.includes(m[1])
}

export async function login(c: Context<AppEnv>, rawName: string, rawCode: string, rawEmail = ''): Promise<LoginResult> {
  const db = c.env.DB
  const email = (rawEmail || '').trim().toLowerCase().slice(0, 120)
  const name = ((rawName || '').replace(/\s+/g, ' ').trim() || email.split('@')[0] || '').slice(0, 80)
  const code = normaliseCode(rawCode)
  const key = await clientKey(c)
  const max = parseInt(await setting(db, 'login_max_attempts', '8'), 10) || 8
  const recent = await db
    .prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND ok = 0 AND ts > datetime('now','-15 minutes')")
    .bind(key)
    .first<{ n: number }>()
  if ((recent?.n || 0) >= max) return { ok: false, status: 429, error: 'Too many attempts. Please wait 15 minutes and try again.' }
  if (!email || !code) {
    return { ok: false, status: 400, error: 'Please enter your work email and access code.' }
  }
  const domains = await allowedDomains(db)
  if (!emailDomainOk(email, domains)) {
    await db.prepare('INSERT INTO login_attempts (key, ok) VALUES (?, 0)').bind(key).run()
    await audit(db, name, 'login_failed', '', `email domain not allowed: ${email.split('@')[1] || '(invalid)'}`)
    return { ok: false, status: 403, error: 'This Brief is available to Arsela and MMC Group email addresses only. Use your work email.' }
  }

  let codeRow: { id: string; roles: string; workspaces: string; report_types: string; label: string; bound_email?: string } | null = null
  const bootstrap = c.env.BOOTSTRAP_ADMIN_CODE ? normaliseCode(c.env.BOOTSTRAP_ADMIN_CODE) : ''
  if (bootstrap && bootstrap.length >= 12 && timingSafeEqual(code, bootstrap)) {
    // Bootstrap code works only until a real platform-admin code exists.
    const anyAdmin = await db
      .prepare("SELECT COUNT(*) AS n FROM access_codes WHERE active = 1 AND roles LIKE '%platform_admin%'")
      .first<{ n: number }>()
    if (!anyAdmin?.n) {
      codeRow = { id: 'bootstrap', roles: '["platform_admin"]', workspaces: JSON.stringify(WORKSPACES), report_types: JSON.stringify(REPORT_TYPES), label: 'Bootstrap admin' }
    }
  }
  if (!codeRow) {
    const h = await hashCode(code)
    codeRow = await db
      .prepare(
        "SELECT id, roles, workspaces, report_types, label, bound_email FROM access_codes WHERE code_hash = ? AND active = 1 AND (expires_at IS NULL OR expires_at > datetime('now'))",
      )
      .bind(h)
      .first()
  }
  // A personal code only works with the email address it was issued to.
  const wrongPerson = !!codeRow?.bound_email && codeRow.bound_email !== email
  await db.prepare('INSERT INTO login_attempts (key, ok) VALUES (?, ?)').bind(key, codeRow && !wrongPerson ? 1 : 0).run()
  if (!codeRow || wrongPerson) {
    await audit(db, name, 'login_failed', codeRow?.id || '', wrongPerson ? `personal code used with another email (${email})` : 'invalid or inactive code')
    return { ok: false, status: 401, error: 'That access code is not valid. Check the code, or ask your administrator for a new one.' }
  }

  const roles = safeJson<Role[]>(codeRow.roles, ['reader']).filter((r) => ROLES.includes(r))
  const workspaces = safeJson<Workspace[]>(codeRow.workspaces, []).filter((w) => WORKSPACES.includes(w))
  const report_types = safeJson<ReportType[]>(codeRow.report_types, []).filter((t) => REPORT_TYPES.includes(t))
  const staff = roles.some((r) => r !== 'reader')
  const maxAge = staff
    ? (parseInt(await setting(db, 'staff_session_hours', '12'), 10) || 12) * 3600
    : (parseInt(await setting(db, 'reader_session_days', '30'), 10) || 30) * 86400
  const token = randomToken(32)
  const id = await sha256Hex(token)
  const device = deviceFrom(c.req.header('user-agent') || '')
  const expires_at = nowSql(maxAge)
  await db
    .prepare('INSERT INTO sessions (id, name, email, code_id, roles, workspaces, report_types, device, expires_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(id, name, email, codeRow.id, JSON.stringify(roles), JSON.stringify(workspaces), JSON.stringify(report_types), device, expires_at)
    .run()
  if (codeRow.id !== 'bootstrap') {
    await db.prepare("UPDATE access_codes SET last_used_at = datetime('now'), use_count = use_count + 1 WHERE id = ?").bind(codeRow.id).run()
  }
  await audit(db, name, 'login', codeRow.id, `${email}; ${codeRow.label}; roles=${roles.join(',')}; device=${device}`, id.slice(0, 12))
  return { ok: true, token, maxAge, session: { id, name, email, code_id: codeRow.id, roles, workspaces, report_types, device, expires_at } }
}

export function readCookie(req: Request, name: string): string | null {
  const h = req.headers.get('cookie') || ''
  for (const part of h.split(/;\s*/)) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1))
  }
  return null
}

export function sessionCookie(token: string, maxAge: number) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`
}
export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
}

export async function loadSession(env: Bindings, req: Request): Promise<Session | null> {
  const token = readCookie(req, SESSION_COOKIE)
  if (!token || token.length < 20) return null
  const id = await sha256Hex(token)
  const row = await env.DB
    .prepare(
      `SELECT s.*, a.active AS code_active FROM sessions s LEFT JOIN access_codes a ON a.id = s.code_id
       WHERE s.id = ? AND s.revoked = 0 AND s.expires_at > datetime('now')`,
    )
    .bind(id)
    .first<any>()
  if (!row) return null
  // A rotated/revoked code ends its sessions. Bootstrap sessions end once a real admin code exists.
  if (row.code_id === 'bootstrap') {
    const anyAdmin = await env.DB
      .prepare("SELECT COUNT(*) AS n FROM access_codes WHERE active = 1 AND roles LIKE '%platform_admin%'")
      .first<{ n: number }>()
    if (anyAdmin?.n) return null
  } else if (!row.code_active) return null
  // Refresh last_seen at most every 5 minutes.
  await env.DB
    .prepare("UPDATE sessions SET last_seen = datetime('now') WHERE id = ? AND last_seen < datetime('now','-5 minutes')")
    .bind(id)
    .run()
  return {
    id,
    name: row.name,
    email: row.email || '',
    code_id: row.code_id,
    roles: safeJson(row.roles, ['reader']),
    workspaces: safeJson(row.workspaces, []),
    report_types: safeJson(row.report_types, []),
    device: row.device,
    expires_at: row.expires_at,
  }
}

// Rejects cross-site state-changing requests (defence in depth on top of SameSite=Lax).
export async function originGuard(c: Context<AppEnv>, next: Next) {
  const m = c.req.method
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return next()
  const origin = c.req.header('origin')
  const host = new URL(c.req.url).host
  if (origin && new URL(origin).host !== host) return c.json({ ok: false, error: 'cross-origin request refused' }, 403)
  if (!origin && c.req.header('x-requested-with') !== 'mmcb') return c.json({ ok: false, error: 'missing request header' }, 403)
  return next()
}

export function requireSession() {
  return async (c: Context<AppEnv>, next: Next) => {
    const s = await loadSession(c.env, c.req.raw)
    if (!s) return c.json({ ok: false, error: 'authentication required' }, 401)
    c.set('session', s)
    return next()
  }
}

export function requirePerm(p: Permission) {
  return async (c: Context<AppEnv>, next: Next) => {
    const s = c.get('session')
    if (!can(s, p)) {
      await audit(c.env.DB, s?.name || '', 'forbidden', c.req.path, p, s?.id.slice(0, 12))
      return c.json({ ok: false, error: 'You do not have permission for this action.' }, 403)
    }
    return next()
  }
}
