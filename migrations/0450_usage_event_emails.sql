-- This drops and recreates the trigger `usage_emails_sent`, so it must stay above main's highest migration number.
-- Emails sent for a pass that belongs to an event pass (`pass_event_pass`, 0426) count on `event_emails:{eventPassId}`
-- and on no plan meter, like the pass itself; every other sent email still counts on `emails`.
DROP TRIGGER usage_emails_sent;

CREATE TRIGGER usage_emails_sent AFTER UPDATE OF state ON outbox
WHEN NEW.kind = 'email' AND NEW.state = 'sent' AND OLD.state != 'sent'
  AND COALESCE((SELECT p.mode FROM passes p WHERE p.id = NEW.pass_id), 'live') = 'live'
  AND NOT EXISTS (SELECT 1 FROM pass_event_pass e WHERE e.pass_id = NEW.pass_id)
BEGIN
  INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback)
  SELECT NEW.org_id, 'emails',
    COALESCE(d.local_day, strftime('%Y-%m-%d', COALESCE(NEW.finished_at, NEW.created_at) / 1000, 'unixepoch')), 1,
    d.local_day IS NULL
  FROM (SELECT 1) LEFT JOIN usage_day_bounds d
    ON d.org_id = NEW.org_id AND d.start_ms <= COALESCE(NEW.finished_at, NEW.created_at)
      AND d.end_ms > COALESCE(NEW.finished_at, NEW.created_at)
  WHERE true
  ON CONFLICT (org_id, meter, local_day) DO UPDATE
    SET quantity = quantity + 1, utc_fallback = MAX(utc_fallback, excluded.utc_fallback);
END;

CREATE TRIGGER usage_event_emails AFTER UPDATE OF state ON outbox
WHEN NEW.kind = 'email' AND NEW.state = 'sent' AND OLD.state != 'sent'
  AND EXISTS (SELECT 1 FROM pass_event_pass e WHERE e.pass_id = NEW.pass_id)
BEGIN
  INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback)
  SELECT NEW.org_id, 'event_emails:' || (SELECT e.event_pass_id FROM pass_event_pass e WHERE e.pass_id = NEW.pass_id),
    COALESCE(d.local_day, strftime('%Y-%m-%d', COALESCE(NEW.finished_at, NEW.created_at) / 1000, 'unixepoch')), 1,
    d.local_day IS NULL
  FROM (SELECT 1) LEFT JOIN usage_day_bounds d
    ON d.org_id = NEW.org_id AND d.start_ms <= COALESCE(NEW.finished_at, NEW.created_at)
      AND d.end_ms > COALESCE(NEW.finished_at, NEW.created_at)
  WHERE true
  ON CONFLICT (org_id, meter, local_day) DO UPDATE
    SET quantity = quantity + 1, utc_fallback = MAX(utc_fallback, excluded.utc_fallback);
END;
