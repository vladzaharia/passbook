-- The pass id a request's scrub phase works from: `pass_id` is cleared when the pass row goes.
ALTER TABLE data_request_passes ADD COLUMN scrub_id TEXT;
