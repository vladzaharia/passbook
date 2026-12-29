-- A credential can rotate in place, and a verified owner can leave and return without rotation.
ALTER TABLE passes ADD COLUMN owner_generation INTEGER NOT NULL DEFAULT 1
  CHECK (typeof(owner_generation) = 'integer' AND owner_generation BETWEEN 1 AND 9007199254740991);

CREATE TRIGGER passes_owner_generation_initial
BEFORE INSERT ON passes
WHEN NEW.owner_generation IS NOT 1
BEGIN SELECT RAISE(ABORT, 'invalid initial owner generation'); END;

-- The prior Worker and verified links write the relationship alone. A transaction-local mark
-- lets the trigger increment the epoch while rejecting even a standalone +1 from a writer.
CREATE TABLE pass_owner_generation_marks (
  pass_id TEXT PRIMARY KEY NOT NULL REFERENCES passes(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL
);

CREATE TRIGGER passes_owner_generation_monotonic
BEFORE UPDATE OF owner_generation ON passes
WHEN NEW.owner_generation IS NOT OLD.owner_generation
  AND (NEW.owner_generation IS NOT 1 + OLD.owner_generation
    OR NOT EXISTS (SELECT 1 FROM pass_owner_generation_marks
      WHERE pass_id = OLD.id AND generation = NEW.owner_generation))
BEGIN SELECT RAISE(ABORT, 'epoch_monotonic'); END;

CREATE TRIGGER passes_owner_generation_changed
AFTER UPDATE OF owner_user_id, holder_email ON passes
WHEN NEW.owner_user_id IS NOT OLD.owner_user_id OR NEW.holder_email IS NOT OLD.holder_email
BEGIN
  INSERT INTO pass_owner_generation_marks (pass_id, generation)
    VALUES (NEW.id, OLD.owner_generation + 1);
  UPDATE passes SET owner_generation = owner_generation + 1 WHERE id = NEW.id;
  DELETE FROM pass_owner_generation_marks WHERE pass_id = NEW.id;
END;
