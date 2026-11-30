-- Images a member adds to an assistant run (at most two, PNG). Bytes live in R2 under `r2_key`; `owner` is
-- the run principal tag (`user:{id}` or `key:{id}`). `run_id` is set when a run claims the image, after
-- which only that run reads it.
CREATE TABLE ai_images (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  owner TEXT NOT NULL,
  run_id TEXT,
  r2_key TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX ai_images_owner ON ai_images (org_id, owner, run_id);
CREATE INDEX ai_images_run ON ai_images (run_id);
