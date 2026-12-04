-- BL10: a linked staff badge's save and download links work once per link generation. One row records the use;
-- a rotated link has a new generation, so it is free again. Sorts after 0460; adds a table only.
CREATE TABLE pass_link_uses (
  pass_id TEXT NOT NULL REFERENCES passes (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('download', 'google', 'samsung')),
  link_generation INTEGER NOT NULL,
  used_at INTEGER NOT NULL,
  PRIMARY KEY (pass_id, kind, link_generation)
) WITHOUT ROWID;
