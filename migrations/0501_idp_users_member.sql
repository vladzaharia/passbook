-- PM4: the Polaris ID `users` group follows PassBook access. The binding keeps no grant for it, so PassBook
-- records here the subjects it added; only those are removed again. A member added in Polaris ID has no row.
CREATE TABLE idp_users_member (
  subject TEXT PRIMARY KEY,
  user_id TEXT,
  added_at INTEGER NOT NULL
);
