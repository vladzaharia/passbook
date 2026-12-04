-- PM4: the Polaris ID `users` group follows PassBook access. The binding keeps no grant for it, so PassBook
-- records here the subjects it added; only those are removed again. A member added in Polaris ID has no row.
-- state: 'pending' (written before the add, so a crash after it still counts as ours), 'confirmed', or
-- 'declined' (the owner took our member out: not put back, and a later re-add is external). refused_at: a
-- removal Polaris ID refused, not retried.
CREATE TABLE idp_users_member (
  subject TEXT PRIMARY KEY,
  user_id TEXT,
  added_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'confirmed' CHECK (state IN ('pending', 'confirmed', 'declined')),
  refused_at INTEGER
);
