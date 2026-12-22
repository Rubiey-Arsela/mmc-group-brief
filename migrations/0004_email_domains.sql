-- Sign-in requires a work email on an allowed domain in addition to an access code.
ALTER TABLE sessions ADD COLUMN email TEXT NOT NULL DEFAULT '';
INSERT OR REPLACE INTO settings (key, value) VALUES ('allowed_email_domains', '["arselaresources.com.au","mmc.com.my"]');
-- A personal code can be bound to one email address (required for staff codes in practice).
ALTER TABLE access_codes ADD COLUMN bound_email TEXT NOT NULL DEFAULT '';
