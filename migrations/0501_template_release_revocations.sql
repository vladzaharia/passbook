-- A release a reviewer withdraws can no longer be a rollback target. Append-only, like the approvals it undoes.
CREATE TABLE template_release_revocations (
  release_id TEXT PRIMARY KEY REFERENCES template_releases(id),
  org_id TEXT NOT NULL REFERENCES orgs(id),
  actor_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX template_release_revocations_org ON template_release_revocations(org_id);
CREATE TRIGGER template_release_revocations_immutable BEFORE UPDATE ON template_release_revocations
BEGIN SELECT RAISE(ABORT, 'template release revocations are immutable'); END;
-- The purge clause of 0136: only an org purge in progress, with no hold, may delete.
CREATE TRIGGER template_release_revocations_no_delete BEFORE DELETE ON template_release_revocations
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'template release revocations are immutable'); END;
