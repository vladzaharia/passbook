-- Console tour progress: one row per person and tour. Users are disabled, not deleted; the cascade is for completeness.
CREATE TABLE user_tours (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  tour_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('offered', 'started', 'done', 'dismissed')),
  step INTEGER NOT NULL,
  version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, tour_id)
);
