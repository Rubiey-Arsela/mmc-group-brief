-- Reader-facing label for the AI-compiled wider business news section.
UPDATE editions SET data = REPLACE(data, '"source_name":"S1 Daily News"', '"source_name":"Wider business news"') WHERE data LIKE '%"source_name":"S1 Daily News"%';
UPDATE editions SET published_data = REPLACE(published_data, '"source_name":"S1 Daily News"', '"source_name":"Wider business news"') WHERE published_data LIKE '%"source_name":"S1 Daily News"%';
UPDATE edition_revisions SET data = REPLACE(data, '"source_name":"S1 Daily News"', '"source_name":"Wider business news"') WHERE data LIKE '%"source_name":"S1 Daily News"%';
