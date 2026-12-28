-- The scanner caches the existence of an admission scope together with the event.
-- Scope rows are immutable. Enrolment and removal both invalidate every captured event epoch.
CREATE TRIGGER admission_scope_event_insert AFTER INSERT ON admission_scopes
BEGIN
  UPDATE scan_events SET config_epoch = config_epoch + 1
    WHERE id = NEW.id AND org_id = NEW.org_id AND mode = NEW.mode;
END;

CREATE TRIGGER admission_scope_event_delete AFTER DELETE ON admission_scopes
BEGIN
  UPDATE scan_events SET config_epoch = config_epoch + 1
    WHERE id = OLD.id AND org_id = OLD.org_id AND mode = OLD.mode;
END;
