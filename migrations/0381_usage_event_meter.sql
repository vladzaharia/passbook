-- Event pass metering (C11, AD10). A Live pass issued from a template bound to an event pass, inside the pass's
-- window [on_sale_from, ends_at), is an event attendee: it counts on the meter `event_attendees:{eventPassId}`
-- and on no plan meter. Only a started (active or ended) event pass counts; a pending one is not paid for.
-- `event_pass_match` answers which event pass would own a pass (the earliest id when several do) and is read at
-- issue time by the issue triggers; `usage_event_classify` records the answer in `pass_event_pass`, which the
-- live-passes gauge reads, so a later event pass never reclassifies passes issued before it.
CREATE VIEW event_pass_match AS
SELECT p.id AS pass_id, p.org_id AS org_id, MIN(e.id) AS event_pass_id
FROM passes p
JOIN event_pass_bindings b ON b.org_id = p.org_id AND b.kind = 'template' AND b.ref = p.template_id
JOIN event_passes e ON e.id = b.event_pass_id AND e.status IN ('active', 'ended') AND p.created_at >= e.on_sale_from AND p.created_at < e.ends_at
GROUP BY p.id;

CREATE TABLE pass_event_pass (
  pass_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  event_pass_id TEXT NOT NULL
);

CREATE TRIGGER usage_event_classify AFTER INSERT ON passes
WHEN NEW.mode = 'live' AND NOT EXISTS (SELECT 1 FROM pass_moves m WHERE m.new_pass_id = NEW.id)
  AND EXISTS (SELECT 1 FROM event_pass_match x WHERE x.pass_id = NEW.id)
BEGIN
  INSERT INTO pass_event_pass (pass_id, org_id, event_pass_id)
  SELECT x.pass_id, x.org_id, x.event_pass_id FROM event_pass_match x WHERE x.pass_id = NEW.id;
END;

DROP TRIGGER usage_passes_issued;

CREATE TRIGGER usage_passes_issued AFTER INSERT ON passes
WHEN NEW.mode = 'live' AND NOT EXISTS (SELECT 1 FROM pass_moves m WHERE m.new_pass_id = NEW.id)
  AND NOT EXISTS (SELECT 1 FROM event_pass_match x WHERE x.pass_id = NEW.id)
BEGIN
  INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback)
  VALUES (NEW.org_id, 'passes_issued',
    COALESCE((SELECT d.local_day FROM usage_day_bounds d
      WHERE d.org_id = NEW.org_id AND d.start_ms <= NEW.created_at AND d.end_ms > NEW.created_at),
      strftime('%Y-%m-%d', NEW.created_at / 1000, 'unixepoch')),
    1,
    NOT EXISTS (SELECT 1 FROM usage_day_bounds d
      WHERE d.org_id = NEW.org_id AND d.start_ms <= NEW.created_at AND d.end_ms > NEW.created_at))
  ON CONFLICT (org_id, meter, local_day) DO UPDATE
    SET quantity = quantity + 1, utc_fallback = MAX(utc_fallback, excluded.utc_fallback);
END;

CREATE TRIGGER usage_event_attendees AFTER INSERT ON passes
WHEN NEW.mode = 'live' AND NOT EXISTS (SELECT 1 FROM pass_moves m WHERE m.new_pass_id = NEW.id)
  AND EXISTS (SELECT 1 FROM event_pass_match x WHERE x.pass_id = NEW.id)
BEGIN
  INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback)
  VALUES (NEW.org_id, 'event_attendees:' || (SELECT x.event_pass_id FROM event_pass_match x WHERE x.pass_id = NEW.id),
    COALESCE((SELECT d.local_day FROM usage_day_bounds d
      WHERE d.org_id = NEW.org_id AND d.start_ms <= NEW.created_at AND d.end_ms > NEW.created_at),
      strftime('%Y-%m-%d', NEW.created_at / 1000, 'unixepoch')),
    1,
    NOT EXISTS (SELECT 1 FROM usage_day_bounds d
      WHERE d.org_id = NEW.org_id AND d.start_ms <= NEW.created_at AND d.end_ms > NEW.created_at))
  ON CONFLICT (org_id, meter, local_day) DO UPDATE
    SET quantity = quantity + 1, utc_fallback = MAX(utc_fallback, excluded.utc_fallback);
END;
