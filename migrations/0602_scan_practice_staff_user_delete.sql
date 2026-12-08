-- A user delete removes that creator's practice rows first. Without it created_by turns NULL and the row collides
-- with Sam Practice on scan_staff_practice_one. Children of scan_staff cascade or null by their foreign keys.
CREATE TRIGGER users_delete_practice_staff BEFORE DELETE ON users
BEGIN DELETE FROM scan_staff WHERE practice = 1 AND created_by = OLD.id; END;
