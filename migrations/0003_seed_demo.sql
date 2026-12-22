-- Demo and representative content is no longer a migration (it includes client report content).
-- Databases that already applied the old 0003 keep it. For a fresh local database run:
--   npm run seed:build && npx wrangler d1 execute mmc-group-brief-db --local --file seed/local/demo.sql
SELECT 1;
