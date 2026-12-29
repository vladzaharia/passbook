-- Existing requests cover only the birth date. The remaining bits select
-- the full name, primary address and mailing address, respectively.
ALTER TABLE person_corrections ADD COLUMN field_mask INTEGER NOT NULL DEFAULT 1
  CHECK(typeof(field_mask)='integer' AND field_mask BETWEEN 1 AND 15);

CREATE TRIGGER person_correction_fields_fixed BEFORE UPDATE OF field_mask ON person_corrections
WHEN NEW.field_mask IS NOT OLD.field_mask
BEGIN SELECT RAISE(ABORT,'correction fields are fixed'); END;
