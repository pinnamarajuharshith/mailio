-- Structured signature settings (template mode fields vs custom HTML).
-- Admin branding (logo, company name, website) lives in the settings table and is applied dynamically.
ALTER TABLE mailboxes ADD COLUMN signature_profile TEXT;
