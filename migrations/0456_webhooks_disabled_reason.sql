-- Why an endpoint is disabled: a Zapier connection's key was revoked or retired (`revoked`), the plan lost the
-- `connectors` zapier entry (`plan`), or the endpoint kept failing (`failures`). Only `plan` resumes by itself.
ALTER TABLE webhook_endpoints ADD COLUMN disabled_reason TEXT
  CHECK (disabled_reason IN ('revoked', 'plan', 'failures'));

-- The key-revoke and key-retire triggers (0450) set `status = 'disabled'` and name no reason: an owned endpoint
-- that becomes disabled with none is a revoke.
CREATE TRIGGER webhook_endpoints_disabled_reason AFTER UPDATE OF status ON webhook_endpoints
WHEN NEW.status = 'disabled' AND NEW.owner_connection_id IS NOT NULL AND NEW.disabled_reason IS NULL
BEGIN
  UPDATE webhook_endpoints SET disabled_reason = 'revoked' WHERE id = NEW.id;
END;
