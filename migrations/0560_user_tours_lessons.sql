-- Rehearsal lessons share the tour progress table. `chapter` lets a content version bump resume at the start of the same chapter; `context` is the launch context (JSON, at most 256 bytes). `started_at` is set on the first save of a lesson and bounds which practice items the lesson may mark.
ALTER TABLE user_tours ADD COLUMN kind TEXT NOT NULL DEFAULT 'tour' CHECK (kind IN ('tour', 'lesson'));
ALTER TABLE user_tours ADD COLUMN chapter INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_tours ADD COLUMN context TEXT CHECK (context IS NULL OR length(context) <= 256);
ALTER TABLE user_tours ADD COLUMN started_at INTEGER;
