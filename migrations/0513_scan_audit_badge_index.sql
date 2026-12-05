-- The staff list's badge audit read (`badgeAuditRowsOfPage`) searches one org's scan_staff actions, not every org's.
CREATE INDEX audit_org_target_action ON audit_log (org_id, target_type, action);
