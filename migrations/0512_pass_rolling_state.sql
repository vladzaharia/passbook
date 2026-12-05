-- Rolling wallet codes on Apple (BL14): the refresh schedule per rolling pass and channel, and the failed
-- pushes on a registration. Adds only. Sorts after 0498; reads pass_rolling (0491) and registrations (0001).
-- A step is not a version: nothing here is written per step except one row's next_push_at and last_step.
CREATE TABLE pass_rolling_state (
  pass_id TEXT NOT NULL REFERENCES pass_rolling (pass_id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('G', 'S', 'A', 'W')),
  next_push_at INTEGER NOT NULL,
  last_step INTEGER NOT NULL DEFAULT -1,
  PRIMARY KEY (pass_id, channel)
) WITHOUT ROWID;
CREATE INDEX pass_rolling_state_due ON pass_rolling_state (next_push_at);

-- Five failed pushes in a row stop a device refreshing until its next fetch of the updated-serials list.
-- seen_step is the Apple step the device last listed, so the list answers by step without a row per step.
ALTER TABLE registrations ADD COLUMN push_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE registrations ADD COLUMN seen_step INTEGER NOT NULL DEFAULT -1;

-- A staff badge pass is held to one device (BL14): a device a newer registration displaced is recorded here
-- for the badge's life, so its own re-registration is refused instead of taking the pass back. A new badge
-- link is a new badge_id and starts clean. The row is also what the move notice reads for its hourly cooldown.
CREATE TABLE badge_device_supersedes (
  pass_id TEXT NOT NULL REFERENCES passes (id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  badge_id TEXT NOT NULL REFERENCES scan_staff_badges (id) ON DELETE CASCADE,
  superseded_at INTEGER NOT NULL,
  PRIMARY KEY (pass_id, device_id, badge_id)
) WITHOUT ROWID;
CREATE INDEX badge_device_supersedes_badge ON badge_device_supersedes (badge_id);

-- The holder's acknowledgement of the latest takeover (BL15 shows "moved to another device" until then).
CREATE TABLE badge_move_acks (
  pass_id TEXT PRIMARY KEY REFERENCES passes (id) ON DELETE CASCADE,
  acknowledged_at INTEGER NOT NULL
) WITHOUT ROWID;
