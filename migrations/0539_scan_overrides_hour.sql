-- The staff list counts each manager's grants in the last hour: seek the window, not the 30-day history.
CREATE INDEX scan_overrides_hour ON scan_overrides (org_id, granted_at, approver_staff_id);
