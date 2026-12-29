-- A pending desk challenge has no pass yet. Any active hold in its organization retains it.
CREATE VIEW profile_unheld_challenges AS
SELECT c.id,c.expires_at FROM profile_desk_challenges c
WHERE NOT EXISTS (SELECT 1 FROM profile_desk_proofs p WHERE p.challenge_id=c.id)
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id=c.org_id AND h.released_at IS NULL);
