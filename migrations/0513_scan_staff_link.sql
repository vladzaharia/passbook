-- R5: a staff row may link to one PassBook user. A revoked (disabled) row holds no live link.
ALTER TABLE scan_staff ADD COLUMN user_id TEXT REFERENCES users (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX scan_staff_org_user ON scan_staff (org_id, user_id) WHERE user_id IS NOT NULL AND disabled_at IS NULL;
CREATE INDEX scan_staff_user ON scan_staff (user_id) WHERE user_id IS NOT NULL;
