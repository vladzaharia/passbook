-- An expiry never ends a live span before the version that set it (floor), and a later version that lifts the
-- expiry reopens a span that ended by expiry (reopen). Replaces pass_live_spans_expiry from 0250.
DROP TRIGGER pass_live_spans_expiry;
CREATE TRIGGER pass_live_spans_expiry AFTER INSERT ON pass_versions
WHEN json_valid(NEW.pass_json)
BEGIN
  UPDATE pass_live_spans SET expires_at = MAX(NEW.created_at, CAST(strftime('%s', json_extract(NEW.pass_json, '$.expirationDate')) AS INTEGER) * 1000)
  WHERE pass_id = NEW.pass_id AND live_to IS NULL;
END;

-- The expired gap stays unbilled: the new span starts at the version. Idle, void, removal, unregister and
-- deletion endings are not reopened here.
CREATE TRIGGER pass_live_spans_reopen AFTER INSERT ON pass_versions
WHEN json_valid(NEW.pass_json)
  AND COALESCE(CAST(strftime('%s', json_extract(NEW.pass_json, '$.expirationDate')) AS INTEGER) * 1000, 9000000000000000) > NEW.created_at
BEGIN
  INSERT INTO pass_live_spans (id, org_id, pass_id, platform, live_from, expires_at, last_used_at)
  SELECT NEW.pass_id || ':' || NEW.version, l.org_id, l.pass_id, l.platform, NEW.created_at,
    CAST(strftime('%s', json_extract(NEW.pass_json, '$.expirationDate')) AS INTEGER) * 1000, NEW.created_at
  FROM pass_live_spans l
  JOIN passes p ON p.id = l.pass_id
  WHERE l.id = (SELECT x.id FROM pass_live_spans x WHERE x.pass_id = NEW.pass_id ORDER BY x.live_from DESC, x.rowid DESC LIMIT 1)
    AND l.end_reason = 'expiry'
    AND p.mode = 'live' AND p.status != 'voided' AND p.removed_at IS NULL AND p.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM pass_live_spans o WHERE o.pass_id = NEW.pass_id AND o.live_to IS NULL);
END;
