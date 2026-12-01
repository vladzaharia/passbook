-- ai.orgConcurrency (1-3) is enforced by the count check inside the reserving insert (one statement),
-- so the one-open-run unique index only capped every org at 1.
DROP INDEX IF EXISTS ai_runs_one_open;
