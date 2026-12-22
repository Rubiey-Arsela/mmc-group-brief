-- Wider business news item ids: "s1-…" → "wn-…" (ids can appear in links).
UPDATE editions SET data = REPLACE(data, '"id":"s1-', '"id":"wn-') WHERE data LIKE '%"id":"s1-%';
UPDATE editions SET published_data = REPLACE(published_data, '"id":"s1-', '"id":"wn-') WHERE published_data LIKE '%"id":"s1-%';
UPDATE edition_revisions SET data = REPLACE(data, '"id":"s1-', '"id":"wn-') WHERE data LIKE '%"id":"s1-%';
UPDATE reader_notes SET anchor = REPLACE(anchor, 'wn-s1-', 'wn-wn-') WHERE anchor LIKE 'wn-s1-%';
