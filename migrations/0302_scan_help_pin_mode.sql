-- Approval PIN mode (staff-device-architecture D29): what each remote decision recorded, and who an Approve as scan was for.
ALTER TABLE scan_help_requests ADD COLUMN decided_pin_mode TEXT CHECK (decided_pin_mode IS NULL OR decided_pin_mode IN ('always', 'shared', 'never'));
ALTER TABLE scan_help_requests ADD COLUMN decided_with_pin INTEGER CHECK (decided_with_pin IS NULL OR decided_with_pin IN (0, 1));
ALTER TABLE scans ADD COLUMN approved_for TEXT;
