-- Sync rules of a connection's outbound side: whether a voided or removed pass deletes the vendor record.
-- Off keeps the record, so the delete ops a connector maps are dropped before they are queued.
ALTER TABLE connection_outbound ADD COLUMN delete_on_void INTEGER NOT NULL DEFAULT 0 CHECK (delete_on_void IN (0, 1));
