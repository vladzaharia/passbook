-- A signature's R2 object holds ciphertext only. Its envelope (KEK version, wrapped data key, iv) lives in the acceptance row, so keys.rewrap moves it and keys:retire counts it. `signature_object` names the live object (a unique name per write, so a writer only deletes what it wrote or replaced). `signature_retention_days` is the retention in force when the signature was taken.
ALTER TABLE scan_agreement_acceptances ADD COLUMN kek_version INTEGER CHECK (kek_version IS NULL OR kek_version > 0);
ALTER TABLE scan_agreement_acceptances ADD COLUMN wrapped_dek BLOB;
ALTER TABLE scan_agreement_acceptances ADD COLUMN iv BLOB;
ALTER TABLE scan_agreement_acceptances ADD COLUMN signature_retention_days INTEGER CHECK (signature_retention_days IS NULL OR signature_retention_days > 0);
ALTER TABLE scan_agreement_acceptances ADD COLUMN signature_object TEXT;
CREATE INDEX scan_agreement_acceptances_kek ON scan_agreement_acceptances (kek_version) WHERE kek_version IS NOT NULL;
