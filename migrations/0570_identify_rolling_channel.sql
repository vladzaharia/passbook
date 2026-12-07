-- Look up: the rolling channel a live read used, so the check-in made from it raises that channel's mark at the stored step.
ALTER TABLE scan_identifies ADD COLUMN rolling_channel TEXT CHECK (rolling_channel IN ('G', 'S', 'A', 'W'));
