-- Owner decision 2026-12-01: release samsung live (docs/operations.md, "Wallet release").
UPDATE wallet_provider_releases SET state = 'released', changed_at = 1796126400000 WHERE provider = 'samsung' AND mode = 'live';
