-- Webhook receiver ownership proof: the receiver answers a signed webhook.verify challenge with an HMAC of
-- the secret. verified_at is the last pass (NULL until then, and again after a URL change); verify_failed_at
-- is the last failed challenge made at delivery time, which holds the next one off for an hour. Adds only.

ALTER TABLE webhook_endpoints ADD COLUMN verified_at INTEGER;
ALTER TABLE webhook_endpoints ADD COLUMN verify_failed_at INTEGER;
