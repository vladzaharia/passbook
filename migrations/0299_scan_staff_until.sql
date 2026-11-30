-- A staff binding can be extended by an hour at a time (SDA §5): the time it now lasts until. Null means
-- the default, staff_since + 12 h. A volatile column: it moves no epoch.
ALTER TABLE scanners ADD COLUMN staff_until INTEGER;
