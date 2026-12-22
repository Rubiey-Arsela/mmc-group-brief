-- Bahasa Melayu version of published Daily editions, made from the published English text.
-- One row per edition and language; src_hash says which English text it was made from,
-- so a republished edition is translated again rather than showing stale wording.
CREATE TABLE IF NOT EXISTS translations (
  edition_id TEXT NOT NULL,
  lang TEXT NOT NULL,
  src_hash TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (edition_id, lang)
);
