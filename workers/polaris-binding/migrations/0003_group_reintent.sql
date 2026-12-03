-- An abandoned role intent may be taken up again (same key, name and friendly name): Set up no longer sticks on its key.
DROP TRIGGER idp_groups_guard;

CREATE TRIGGER idp_groups_guard BEFORE UPDATE ON idp_groups
WHEN NEW.key != OLD.key OR NEW.kind != OLD.kind OR NEW.name != OLD.name
  OR NEW.friendly_name IS NOT OLD.friendly_name
  OR NEW.created_by_binding != OLD.created_by_binding OR NEW.created_at != OLD.created_at
  OR (OLD.group_id IS NOT NULL AND NEW.group_id IS NOT OLD.group_id)
  OR (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NOT OLD.deleted_at)
  OR NOT (NEW.state = OLD.state OR (OLD.state = 'pending' AND NEW.state IN ('live', 'abandoned'))
    OR (OLD.state = 'abandoned' AND NEW.state = 'pending' AND OLD.kind = 'role')
    OR (OLD.state = 'live' AND NEW.state IN ('deleting', 'gone')) OR (OLD.state = 'gone' AND NEW.state = 'live') OR (OLD.state = 'deleting' AND NEW.state IN ('deleted', 'live')))
BEGIN SELECT RAISE(ABORT, 'idp_groups: immutable fields, or a state out of order'); END;
