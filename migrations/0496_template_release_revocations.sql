-- A release a reviewer withdraws can no longer be a rollback target. Append-only, like the approvals it undoes.
CREATE TABLE template_release_revocations (
  release_id TEXT PRIMARY KEY REFERENCES template_releases(id),
  actor_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TRIGGER template_release_revocations_immutable BEFORE UPDATE ON template_release_revocations
BEGIN SELECT RAISE(ABORT, 'template release revocations are immutable'); END;
CREATE TRIGGER template_release_revocations_no_delete BEFORE DELETE ON template_release_revocations
BEGIN SELECT RAISE(ABORT, 'template release revocations are immutable'); END;
