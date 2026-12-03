-- The objects a connection syncs: a JSON array of object keys. Null: every object the connector reads (rows made before this).
ALTER TABLE connections ADD COLUMN objects TEXT
  CHECK (objects IS NULL OR (json_valid(objects) AND json_type(objects) = 'array' AND json_array_length(objects) <= 50));

-- objects joins the generation bump set: it decides which records apply. Same trigger as 0102 plus objects.
DROP TRIGGER connections_generation_bump;
CREATE TRIGGER connections_generation_bump AFTER UPDATE OF enabled, mode, org_id, connector_type, connector_version, config, credential_id, webhook_credential_id, mapping, default_template_id, holder_email_field, auto_create, auto_email, on_missing, void_when, objects ON connections
WHEN NEW.generation = OLD.generation AND (
  NEW.enabled IS NOT OLD.enabled OR NEW.mode IS NOT OLD.mode OR NEW.org_id IS NOT OLD.org_id
  OR NEW.connector_type IS NOT OLD.connector_type OR NEW.connector_version IS NOT OLD.connector_version
  OR NEW.config IS NOT OLD.config OR NEW.credential_id IS NOT OLD.credential_id
  OR NEW.webhook_credential_id IS NOT OLD.webhook_credential_id OR NEW.mapping IS NOT OLD.mapping
  OR NEW.default_template_id IS NOT OLD.default_template_id
  OR NEW.holder_email_field IS NOT OLD.holder_email_field OR NEW.auto_create IS NOT OLD.auto_create
  OR NEW.auto_email IS NOT OLD.auto_email OR NEW.on_missing IS NOT OLD.on_missing
  OR NEW.void_when IS NOT OLD.void_when OR NEW.objects IS NOT OLD.objects)
BEGIN UPDATE connections SET generation = generation + 1 WHERE id = NEW.id; END;
