-- MMC Group Brief — schema (Daily + Weekly editions, access, audit, analytics).
-- Independent database: never shares tables with the Maida Vale Weekly Brief.

-- Editions. id format: daily  D-YYYY-MM-DD   (edition date, Malaysia time)
--                      weekly W-YYYY-WW      (ISO year + ISO week — year included to avoid cross-year collisions)
CREATE TABLE IF NOT EXISTS editions (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('daily','weekly')),
  edition_date TEXT NOT NULL,             -- ISO date printed on the report
  period_start TEXT NOT NULL DEFAULT '',  -- coverage period (weekly) / article window (daily)
  period_end TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT '',         -- 'GSC' (daily) | 'Maida Vale' (weekly)
  status TEXT NOT NULL DEFAULT 'draft'      -- workflow state of the working copy
    CHECK (status IN ('draft','in_review','approved','published','placeholder')),
  is_demo INTEGER NOT NULL DEFAULT 0,     -- 1 = illustrative/demo content, always bannered in the UI
  demo_note TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',        -- working copy (editors only). JSON body, shape in src/lib/types.ts
  published_data TEXT,                    -- the approved snapshot readers see; NULL = nothing published
  published_version INTEGER,
  withdrawn INTEGER NOT NULL DEFAULT 0,   -- 1 = hidden from readers (kept for audit)
  content_hash TEXT NOT NULL DEFAULT '',  -- makes re-import idempotent
  version INTEGER NOT NULL DEFAULT 1,
  source_file TEXT,                       -- JSON {name,r2_key,size} of the original upload (restricted)
  created_by TEXT NOT NULL DEFAULT '',
  submitted_by TEXT NOT NULL DEFAULT '',
  approved_by TEXT NOT NULL DEFAULT '',
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_editions_type_date ON editions(type, edition_date);
CREATE INDEX IF NOT EXISTS idx_editions_status ON editions(status);

-- Every change to an edition, so corrections can be audited and reverted.
CREATE TABLE IF NOT EXISTS edition_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  edition_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL,
  data TEXT NOT NULL,
  action TEXT NOT NULL,       -- import | edit | submit | approve | publish | withdraw | revert
  actor TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  ts TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_revisions_edition ON edition_revisions(edition_id, version);

-- Attachments (front-page images, original report files). Served only to authorised readers.
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  edition_id TEXT NOT NULL,
  name TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT NOT NULL,
  restricted INTEGER NOT NULL DEFAULT 1,
  uploaded_by TEXT NOT NULL DEFAULT '',
  ts TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Configurable company taxonomy. group_id: 'mmc' | 'albukhary' | 'external'.
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  group_id TEXT NOT NULL,
  parent TEXT NOT NULL DEFAULT '',        -- e.g. 'drb_hicom' for Proton
  sector TEXT NOT NULL DEFAULT '',
  aliases TEXT NOT NULL DEFAULT '[]',     -- JSON array — canonical mapping of spelling variants
  sort_order INTEGER NOT NULL DEFAULT 100,
  confirmed INTEGER NOT NULL DEFAULT 1    -- 0 = membership to be confirmed with GSC
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

-- Access codes: name + code entry. Only a SHA-256 hash of each code is stored.
-- Codes are admin-generated (high entropy), never user-chosen.
CREATE TABLE IF NOT EXISTS access_codes (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  code_hint TEXT NOT NULL DEFAULT '',     -- last 3 characters, for admin recognition only
  roles TEXT NOT NULL DEFAULT '["reader"]',
  workspaces TEXT NOT NULL DEFAULT '["mmc"]',        -- company entitlements: mmc, albukhary
  report_types TEXT NOT NULL DEFAULT '["daily","weekly"]',
  active INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT,
  use_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                    -- SHA-256 of the cookie token (raw token never stored)
  name TEXT NOT NULL,                     -- self-entered; accountability only, not proof of identity
  code_id TEXT NOT NULL,
  roles TEXT NOT NULL,
  workspaces TEXT NOT NULL,
  report_types TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT 'desktop',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sessions_code ON sessions(code_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT NOT NULL,                      -- hashed client IP
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  ok INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_login_attempts ON login_attempts(key, ts);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  actor TEXT NOT NULL DEFAULT '',
  session_id TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);

-- Reader analytics. No free text is stored here.
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  session_id TEXT NOT NULL DEFAULT '',
  report_type TEXT NOT NULL DEFAULT '',
  edition_id TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,                   -- open_edition | view_tab | filter_company | filter_group | ask | search | export | share
  detail TEXT NOT NULL DEFAULT '',        -- whitelisted value only (tab id, company id, format)
  device TEXT NOT NULL DEFAULT 'desktop',
  is_sample INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);

-- Search-topic counts for the word cloud: only recognised vocabulary terms
-- (companies, sectors, indicators, glossary) are counted — never raw queries.
CREATE TABLE IF NOT EXISTS search_terms (
  day TEXT NOT NULL,
  report_type TEXT NOT NULL,
  term TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  is_sample INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, report_type, term, is_sample)
);

-- Protected share links: a token resolves to a view, but the viewer must still sign in.
CREATE TABLE IF NOT EXISTS share_links (
  token TEXT PRIMARY KEY,
  edition_id TEXT NOT NULL,
  view TEXT NOT NULL DEFAULT 'summary',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('reader_session_days', '30'),
  ('staff_session_hours', '12'),
  ('wordcloud_min_count', '3'),
  ('login_max_attempts', '8');
