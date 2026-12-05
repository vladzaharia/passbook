-- The summary the approver was shown, kept so their receipt lists the same facts (holder masked). Null for grants made before this column.
ALTER TABLE scan_overrides ADD COLUMN summary TEXT;
