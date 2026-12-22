-- Display spelling: "Albukhary" (was upper-case "ALBUKHARY").
-- Only the section labels the Brief itself generates are changed;
-- source wording inside articles is left exactly as published.
UPDATE editions SET data = REPLACE(data, 'ALBUKHARY Group', 'Albukhary Group') WHERE data LIKE '%ALBUKHARY Group%';
UPDATE editions SET published_data = REPLACE(published_data, 'ALBUKHARY Group', 'Albukhary Group') WHERE published_data LIKE '%ALBUKHARY Group%';
UPDATE edition_revisions SET data = REPLACE(data, 'ALBUKHARY Group', 'Albukhary Group') WHERE data LIKE '%ALBUKHARY Group%';
UPDATE settings SET value = REPLACE(value, 'ALBUKHARY', 'Albukhary') WHERE value LIKE '%ALBUKHARY%';
