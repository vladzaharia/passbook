-- Zapier (N1): a hook endpoint owned by a connection, and the key bound to that connection.
-- An owned endpoint is the connection's, not the org's: it takes no `webhooks.endpoints` slot, keeps the Zapier
-- host and its owner for life, and is gone with its connection.
ALTER TABLE webhook_endpoints ADD COLUMN owner_connection_id TEXT REFERENCES connections (id) ON DELETE CASCADE;
CREATE INDEX webhook_endpoints_owner ON webhook_endpoints (owner_connection_id) WHERE owner_connection_id IS NOT NULL;

CREATE TRIGGER webhook_endpoints_owner_org BEFORE INSERT ON webhook_endpoints WHEN NEW.owner_connection_id IS NOT NULL
  AND (NOT EXISTS (SELECT 1 FROM connections c
        WHERE c.id = NEW.owner_connection_id AND c.org_id = NEW.org_id AND c.connector_type = 'zapier')
    OR substr(NEW.url, 1, 25) <> 'https://hooks.zapier.com/')
BEGIN SELECT RAISE(ABORT, 'webhook endpoint owner'); END;

CREATE TRIGGER webhook_endpoints_owner_fixed BEFORE UPDATE OF owner_connection_id, url ON webhook_endpoints
WHEN OLD.owner_connection_id IS NOT NULL
  AND (NEW.owner_connection_id IS NOT OLD.owner_connection_id OR NEW.url IS NOT OLD.url)
BEGIN SELECT RAISE(ABORT, 'immutable owned endpoint'); END;

-- An unowned endpoint is never handed to a connection later.
CREATE TRIGGER webhook_endpoints_owner_set_once BEFORE UPDATE OF owner_connection_id ON webhook_endpoints
WHEN OLD.owner_connection_id IS NULL AND NEW.owner_connection_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'immutable owned endpoint'); END;

CREATE TRIGGER webhook_endpoints_owned_cap BEFORE INSERT ON webhook_endpoints WHEN NEW.owner_connection_id IS NOT NULL
  AND (SELECT count(*) FROM webhook_endpoints WHERE owner_connection_id = NEW.owner_connection_id) >= 100
BEGIN SELECT RAISE(ABORT, 'owned endpoint limit'); END;

-- 0248's per-mode ceiling counts the org's own endpoints; a connection's are capped above.
DROP TRIGGER webhook_endpoints_cap;
CREATE TRIGGER webhook_endpoints_cap BEFORE INSERT ON webhook_endpoints
WHEN NEW.owner_connection_id IS NULL
  AND (SELECT count(*) FROM webhook_endpoints
    WHERE org_id = NEW.org_id AND mode = NEW.mode AND owner_connection_id IS NULL) >= 100
BEGIN SELECT RAISE(ABORT, 'webhook endpoint limit'); END;

-- The key a Zapier connection's hooks are made with. Written once, with the key (the api_key_terminals pattern);
-- a new binding is a new key. It goes away with its key or its connection.
CREATE TABLE api_key_connections (
  key_id TEXT PRIMARY KEY REFERENCES api_keys (id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES connections (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX api_key_connections_connection ON api_key_connections (connection_id);

CREATE TRIGGER api_key_connections_immutable BEFORE UPDATE ON api_key_connections
BEGIN SELECT RAISE(ABORT, 'api key connection is immutable'); END;

-- The key holds `zapier:hooks` and nothing else, in the connection's org; the connection is a Zapier one.
CREATE TRIGGER api_key_connections_new_key_only BEFORE INSERT ON api_key_connections
WHEN NOT EXISTS (SELECT 1 FROM api_keys k, connections c
    WHERE k.id = NEW.key_id AND c.id = NEW.connection_id AND c.org_id = k.org_id AND c.connector_type = 'zapier'
      AND k.kind = 'service' AND k.scopes = '["zapier:hooks"]' AND k.revoked_at IS NULL AND k.last_used_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'a connection key holds zapier:hooks only'); END;

-- Revoking or retiring the connection's last unretired, open key of a mode disables its endpoints of that mode
-- (an owned endpoint takes its key's mode): Zapier then stops being sent anything. A retiring key does not count
-- (it ends by time, with no write to catch), so revoking its successor during the overlap ends it too. A retired or revoked key whose successor is unretired and open leaves the endpoints alone.
CREATE TRIGGER api_key_connections_revoke AFTER UPDATE OF revoked_at ON api_keys
WHEN NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL
  AND EXISTS (SELECT 1 FROM api_key_connections b WHERE b.key_id = NEW.id)
  AND NOT EXISTS (
    SELECT 1 FROM api_key_connections b JOIN api_keys o ON o.id = b.key_id
    WHERE b.connection_id = (SELECT connection_id FROM api_key_connections WHERE key_id = NEW.id)
      AND o.id <> NEW.id AND o.mode = NEW.mode AND o.revoked_at IS NULL AND o.retire_at IS NULL
      AND (o.expires_at IS NULL OR o.expires_at > NEW.revoked_at))
BEGIN
  UPDATE api_keys SET revoked_at = NEW.revoked_at
  WHERE revoked_at IS NULL AND retire_at IS NOT NULL AND id <> NEW.id AND mode = NEW.mode
    AND id IN (SELECT key_id FROM api_key_connections
               WHERE connection_id = (SELECT connection_id FROM api_key_connections WHERE key_id = NEW.id));
  UPDATE webhook_endpoints SET status = 'disabled', disabled_at = NEW.revoked_at, lane_token = NULL, lane_until = NULL
  WHERE owner_connection_id = (SELECT connection_id FROM api_key_connections WHERE key_id = NEW.id)
    AND mode = NEW.mode AND status <> 'disabled';
END;

CREATE TRIGGER api_key_connections_retire AFTER UPDATE OF retire_at ON api_keys
WHEN NEW.retire_at IS NOT NULL AND OLD.retire_at IS NULL AND NEW.revoked_at IS NULL
  AND EXISTS (SELECT 1 FROM api_key_connections b WHERE b.key_id = NEW.id)
  AND NOT EXISTS (
    SELECT 1 FROM api_key_connections b JOIN api_keys o ON o.id = b.key_id
    WHERE b.connection_id = (SELECT connection_id FROM api_key_connections WHERE key_id = NEW.id)
      AND o.id <> NEW.id AND o.mode = NEW.mode AND o.revoked_at IS NULL AND o.retire_at IS NULL
      AND (o.expires_at IS NULL OR o.expires_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000))
BEGIN
  UPDATE webhook_endpoints
  SET status = 'disabled', disabled_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000, lane_token = NULL, lane_until = NULL
  WHERE owner_connection_id = (SELECT connection_id FROM api_key_connections WHERE key_id = NEW.id)
    AND mode = NEW.mode AND status <> 'disabled';
END;

-- Deleting a connection revokes its key; the endpoints go by cascade.
CREATE TRIGGER api_key_connections_connection_deleted BEFORE DELETE ON connections
BEGIN
  UPDATE api_keys SET revoked_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
  WHERE revoked_at IS NULL AND id IN (SELECT key_id FROM api_key_connections WHERE connection_id = OLD.id);
END;
