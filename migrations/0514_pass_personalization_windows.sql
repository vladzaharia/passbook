-- Apple personalization window: one row per pass, opened by each delivery of the file to the holder.
-- Personalizing is refused outside it, or when credential_generation no longer matches the pass.
-- Adds only; reads passes.

CREATE TABLE pass_personalization_windows (
  pass_id TEXT PRIMARY KEY REFERENCES passes (id) ON DELETE CASCADE,
  credential_generation INTEGER NOT NULL CHECK (credential_generation > 0),
  closes_at INTEGER NOT NULL
);
