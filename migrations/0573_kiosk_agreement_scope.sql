-- A published agreement version also keeps its id, org and mode (defence in depth: no code path changes them).
DROP TRIGGER scan_agreement_versions_immutable;
CREATE TRIGGER scan_agreement_versions_immutable BEFORE UPDATE ON scan_agreement_versions
WHEN OLD.published_at IS NOT NULL
  AND (NEW.title IS NOT OLD.title OR NEW.body IS NOT OLD.body OR NEW.version IS NOT OLD.version
    OR NEW.published_at IS NOT OLD.published_at OR NEW.requires_reaccept IS NOT OLD.requires_reaccept
    OR NEW.id IS NOT OLD.id OR NEW.agreement_id IS NOT OLD.agreement_id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode)
BEGIN SELECT RAISE(ABORT, 'agreement_version_published'); END;
