-- Private reader notes, feedback and text highlights on a Brief.
-- Visible only to the person who wrote them and to admins (enforced in the API).
CREATE TABLE IF NOT EXISTS reader_notes (
  id TEXT PRIMARY KEY,
  edition_id TEXT NOT NULL,
  kind TEXT NOT NULL,              -- 'note' | 'feedback' | 'highlight'
  anchor TEXT NOT NULL DEFAULT '', -- element id in the report (e.g. hl-h3) or '' for the whole edition
  quote TEXT NOT NULL DEFAULT '',  -- highlighted text
  color TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  author_email TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open', -- feedback: 'open' | 'done'
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notes_author ON reader_notes (author_email, edition_id);
CREATE INDEX IF NOT EXISTS idx_notes_edition ON reader_notes (edition_id);
