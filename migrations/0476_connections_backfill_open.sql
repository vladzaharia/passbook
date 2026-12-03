-- A backfill is a sync run too: one open run per connection, so a backfill and a sync never page at once.
DROP INDEX connection_runs_open_sync;
CREATE UNIQUE INDEX connection_runs_open_sync ON connection_runs (connection_id)
WHERE outcome = 'running' AND trigger IN ('schedule', 'admin', 'backfill') AND pass_id IS NULL;
