-- Rehearsal practice registry: what a lesson made or marked in an org's Test mode, so Keep and Discard find it through its owner.
CREATE TABLE rehearsal_practice (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  lesson_id TEXT NOT NULL,
  piece TEXT,
  entity_kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, entity_kind, entity_id)
) WITHOUT ROWID;
CREATE INDEX rehearsal_practice_user ON rehearsal_practice (org_id, user_id, lesson_id);
CREATE UNIQUE INDEX rehearsal_practice_piece ON rehearsal_practice (org_id, user_id, piece) WHERE piece IS NOT NULL;
-- A user's delete cascades here: index the foreign key column on its own.
CREATE INDEX rehearsal_practice_user_id ON rehearsal_practice (user_id);
