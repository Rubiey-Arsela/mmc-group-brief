// Shared types for the MMC Group Brief.

export type Bindings = {
  DB: D1Database
  R2: R2Bucket
  APP_ENV?: string
  BOOTSTRAP_ADMIN_CODE?: string
  OPENAI_API_KEY?: string
  OPENAI_BASE_URL?: string
  OPENAI_MODEL?: string
  GEMINI_API_KEY?: string
  AI?: Ai
}

export type Role = 'reader' | 'gsc_editor' | 'gsc_approver' | 'mv_editor' | 'workspace_admin' | 'platform_admin'
export const ROLES: Role[] = ['reader', 'gsc_editor', 'gsc_approver', 'mv_editor', 'workspace_admin', 'platform_admin']
export type Workspace = 'mmc' | 'albukhary'
export const WORKSPACES: Workspace[] = ['mmc', 'albukhary']
export type ReportType = 'daily' | 'weekly'
export const REPORT_TYPES: ReportType[] = ['daily', 'weekly']

export interface Session {
  id: string
  name: string
  email: string
  code_id: string
  roles: Role[]
  workspaces: Workspace[]
  report_types: ReportType[]
  device: string
  expires_at: string
}

export type AppEnv = { Bindings: Bindings; Variables: { session: Session } }

export interface Company {
  id: string
  name: string
  group_id: 'mmc' | 'albukhary' | 'external'
  group: 'mmc' | 'albukhary' | 'external' // same as group_id
  parent: string
  sector: string
  aliases: string[]
  sort_order: number
  confirmed: number
}

// ---------------------------------------------------------------- daily
// 'other' = listed under a plain "Key highlights" heading and not resolvable to one group from its company tags.
export type HighlightGroup = 'mmc' | 'drb_hicom' | 'tradewinds' | 'other'

export interface DailyHighlight {
  id: string
  group: HighlightGroup
  headline: string
  lang?: string
  brief: string
  insight: string
  publisher: string
  article_date: string
  url: string
  company_ids: string[]
  source_company_label: string
  cluster?: string
  ai_draft?: boolean // Brief/Insight drafted by AI — must be reviewed before publication
  ai_reviewed?: boolean
  added_by?: string // set when GSC added the item one by one (Add news)
  source_attachment?: string | null // uploaded PDF/screenshot of the article
}

export interface MediaRow {
  id: string
  date: string
  headline: string
  lang?: string
  company_id: string // '' when the source label could not be mapped — never silently reassigned
  company_label: string
  company_ids?: string[] // when the report names several companies for one record (company_id is the first)
  media: string
  url: string
  cluster?: string
  src?: 'isentia' // added from an Isentia alert (kept when a GSC report for the day is imported later)
}

export interface FrontPageRow {
  id: string
  date: string
  headline: string
  lang?: string
  media: string
  attachment: string | null // attachment id (restricted)
}

export interface DailyData {
  report_time?: string
  exec_highlights?: string[] // optional editor-approved lines; otherwise derived from highlights
  highlights: DailyHighlight[]
  front_page: FrontPageRow[]
  mmc_table: MediaRow[]
  others_table: MediaRow[]
  takeaways?: string[] // 'Overall Key Takeaways' exactly as supplied by GSC
  tables_supplied?: boolean // false = report had no media tables (shown as 'not supplied', never as zero coverage)
  attachments_expected?: number
  notes?: string
  digest?: DailyDigest // wider business news — AI-compiled, shown with its own label
}

export interface DigestItem {
  id: string
  n: number
  headline: string
  pillars: string[]
  what: string
  impact: string // the digest's own impact line — AI-generated assessment
  source: string
  source_date: string
  links?: { url: string; label: string }[] // the article itself, when the digest links to it
  company_ids: string[]
  _pillars?: string
}
export interface DailyDigest {
  source_name: string
  ai_compiled: boolean
  intro: string
  items: DigestItem[]
  watch: string[]
}

// --------------------------------------------------------------- weekly
export interface WeeklyItem {
  id: string
  section: string
  original_section?: string
  headline: string
  summary: string
  impact: string
  regulatory: string
  grade: string
  source: string
  source_url: string
  entities: string[]
  ai_draft?: boolean
  ai_reviewed?: boolean
}

export interface PulseRow {
  indicator: string
  weekly: string
  previous: string
  direction: string
  implication?: string
}

export interface WeeklyData {
  exec_summary: string
  speed_read: string[]
  structural: string
  pulse: PulseRow[]
  items: WeeklyItem[]
  watchlist: string[]
  beyond?: string
  source_reference?: string
}

export interface EditionRow {
  id: string
  type: ReportType
  edition_date: string
  period_start: string
  period_end: string
  title: string
  owner: string
  status: string
  is_demo: number
  demo_note: string
  data: string
  published_data: string | null
  published_version: number | null
  withdrawn: number
  content_hash: string
  version: number
  source_file: string | null
  created_by: string
  submitted_by: string
  approved_by: string
  published_at: string | null
  created_at: string
  updated_at: string
}

export interface Indicator {
  id: string
  label: string
  unit?: string
  direction_bad?: string
  series: { date: string; value: number; display?: string }[]
  note?: string
  source?: string
  group?: string
}
