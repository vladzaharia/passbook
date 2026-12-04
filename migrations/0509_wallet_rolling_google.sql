-- BL15: a rolling change reaches Google through the dirty-instance sync (design bl15 §3). Adds only.
-- Reads pass_rolling (0491) and wallet_provider_instances (0037). The integrator renumbers at merge.

-- Whether the last Google write carried a rotating code, so turning rolling off still sends a PUT.
ALTER TABLE wallet_provider_instances ADD COLUMN rolling_emitted INTEGER NOT NULL DEFAULT 0 CHECK (rolling_emitted IN (0, 1));

-- A new seed, a new interval, a first enable or a turn-off marks the pass's live Google instances dirty.
-- A rewrap or reseal keeps handle_ref, so it does not fire.
CREATE TRIGGER pass_rolling_google_dirty_insert AFTER INSERT ON pass_rolling
BEGIN
  INSERT INTO wallet_provider_instance_dirty(instance_id, generation)
  SELECT id, 1 FROM wallet_provider_instances
  WHERE pass_id = NEW.pass_id AND provider = 'google' AND lifecycle NOT IN ('blocked', 'retired')
  ON CONFLICT(instance_id) DO UPDATE SET generation = generation + 1, next_attempt_at = 0;
END;
CREATE TRIGGER pass_rolling_google_dirty_update AFTER UPDATE OF handle_ref, interval_s ON pass_rolling
WHEN NEW.handle_ref IS NOT OLD.handle_ref OR NEW.interval_s IS NOT OLD.interval_s
BEGIN
  INSERT INTO wallet_provider_instance_dirty(instance_id, generation)
  SELECT id, 1 FROM wallet_provider_instances
  WHERE pass_id = NEW.pass_id AND provider = 'google' AND lifecycle NOT IN ('blocked', 'retired')
  ON CONFLICT(instance_id) DO UPDATE SET generation = generation + 1, next_attempt_at = 0;
END;
CREATE TRIGGER pass_rolling_google_dirty_delete AFTER DELETE ON pass_rolling
BEGIN
  INSERT INTO wallet_provider_instance_dirty(instance_id, generation)
  SELECT id, 1 FROM wallet_provider_instances
  WHERE pass_id = OLD.pass_id AND provider = 'google' AND lifecycle NOT IN ('blocked', 'retired')
  ON CONFLICT(instance_id) DO UPDATE SET generation = generation + 1, next_attempt_at = 0;
END;
