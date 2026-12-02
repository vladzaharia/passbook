-- The tag bindings an admin accepted when linking a badge (BL7). Only these count as the badge: a tag bound
-- to the person or the pass later, or on another pass of theirs, needs a new link. Adds only; rows are
-- written with the link, in its grant, and never change.

CREATE TABLE scan_staff_badge_tags (
  badge_id TEXT NOT NULL REFERENCES scan_staff_badges (id) ON DELETE CASCADE,
  binding_id TEXT NOT NULL REFERENCES tag_bindings (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (badge_id, binding_id)
);
CREATE INDEX scan_staff_badge_tags_binding ON scan_staff_badge_tags (binding_id);
CREATE INDEX scan_staff_badge_tags_org ON scan_staff_badge_tags (org_id);

-- The badge and the binding's tag belong to the row's org and mode.
CREATE TRIGGER scan_staff_badge_tags_insert BEFORE INSERT ON scan_staff_badge_tags
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM scan_staff_badges WHERE id = NEW.badge_id AND org_id = NEW.org_id AND mode = NEW.mode)
      THEN RAISE(ABORT, 'badge_tag_badge_org')
    WHEN NOT EXISTS (SELECT 1 FROM tag_bindings b JOIN nfc_tags t ON t.id = b.tag_id
      WHERE b.id = NEW.binding_id AND t.org_id = NEW.org_id AND t.mode = NEW.mode)
      THEN RAISE(ABORT, 'badge_tag_binding_org')
  END;
END;
CREATE TRIGGER scan_staff_badge_tags_fixed BEFORE UPDATE ON scan_staff_badge_tags
BEGIN SELECT RAISE(ABORT, 'scan_staff_badge_tags is immutable'); END;

-- A developer org holds no Live data (0393 left scan_staff_badges without its guard). Created last so
-- they fire first.
CREATE TRIGGER scan_staff_badges_developer_no_live BEFORE INSERT ON scan_staff_badges
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER scan_staff_badge_tags_developer_no_live BEFORE INSERT ON scan_staff_badge_tags
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
