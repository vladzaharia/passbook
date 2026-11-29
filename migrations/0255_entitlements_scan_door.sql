-- Door gates (billing E6): scanner rules, approvals, customer screen, custom scan screens and scan history.
-- Literal preset rows, held equal to the registry by a test, and `retention_epochs`: the days a key keeps
-- its rows from a moment on. A row keeps the retention of the epoch it was created in, so a lower plan
-- never deletes older history. No backfill: the first epoch of an org is written by the scan retention job.
CREATE TABLE retention_epochs (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  days INTEGER NOT NULL CHECK (days > 0),
  from_ms INTEGER NOT NULL CHECK (from_ms >= 0),
  PRIMARY KEY (org_id, key, from_ms)
) WITHOUT ROWID;

INSERT INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'scanning.rules', '"basic"'),
  ('trial', 'scanning.approvals', '0'),
  ('trial', 'scanning.display', '0'),
  ('trial', 'scanning.displayCustom', '0'),
  ('trial', 'scans.retentionDays', '30'),
  ('starter', 'scanning.rules', '"inout"'),
  ('starter', 'scanning.approvals', '0'),
  ('starter', 'scanning.display', '0'),
  ('starter', 'scanning.displayCustom', '0'),
  ('starter', 'scans.retentionDays', '60'),
  ('standard', 'scanning.rules', '"inout"'),
  ('standard', 'scanning.approvals', '1'),
  ('standard', 'scanning.display', '1'),
  ('standard', 'scanning.displayCustom', '0'),
  ('standard', 'scans.retentionDays', '183'),
  ('business', 'scanning.rules', '"capacity"'),
  ('business', 'scanning.approvals', '1'),
  ('business', 'scanning.display', '1'),
  ('business', 'scanning.displayCustom', '1'),
  ('business', 'scans.retentionDays', '396'),
  ('premium', 'scanning.rules', '"capacity"'),
  ('premium', 'scanning.approvals', '1'),
  ('premium', 'scanning.display', '1'),
  ('premium', 'scanning.displayCustom', '1'),
  ('premium', 'scans.retentionDays', '730'),
  ('enterprise', 'scanning.rules', '"capacity"'),
  ('enterprise', 'scanning.approvals', '1'),
  ('enterprise', 'scanning.display', '1'),
  ('enterprise', 'scanning.displayCustom', '1'),
  ('enterprise', 'scans.retentionDays', '1095'),
  ('legacy', 'scanning.rules', '"capacity"'),
  ('legacy', 'scanning.approvals', '1'),
  ('legacy', 'scanning.display', '1'),
  ('legacy', 'scanning.displayCustom', '1'),
  ('legacy', 'scans.retentionDays', 'null'),
  ('developer', 'scanning.rules', '"basic"'),
  ('developer', 'scanning.approvals', '0'),
  ('developer', 'scanning.display', '0'),
  ('developer', 'scanning.displayCustom', '0'),
  ('developer', 'scans.retentionDays', '30');
