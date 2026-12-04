-- The minute sweep of stuck runs reads only open runs, by last step.
CREATE INDEX ai_runs_open_updated ON ai_runs (updated_at) WHERE status IN ('queued', 'running');
