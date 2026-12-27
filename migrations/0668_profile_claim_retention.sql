-- Keep relationship tombstones for generation checks, even after an unheld proof expires.
CREATE VIEW profile_unheld_sun_claims AS
SELECT c.id,c.expires_at,
  (p.status='erased' OR t.status='erased') AS erased
FROM shared_sun_claims c
JOIN profile_relationships r ON r.id=c.relationship_id AND r.org_id=c.org_id
  AND r.mode=c.mode AND r.pass_id=c.pass_id AND r.relationship_generation=c.relationship_generation
JOIN subject_links l ON l.org_id=r.org_id AND l.mode=r.mode AND l.id=r.subject_link_id
  AND l.subject_id=r.subject_id
JOIN test_people t ON t.id=l.test_person_id AND t.org_id=l.org_id AND t.mode=l.mode
  AND t.user_id=c.holder_id
LEFT JOIN people p ON p.user_id=c.holder_id
WHERE NOT EXISTS (SELECT 1 FROM retention_holds h
  WHERE h.org_id=c.org_id AND h.released_at IS NULL AND (h.pass_id IS NULL OR h.pass_id=c.pass_id));
CREATE INDEX shared_claim_retention ON shared_sun_claims(expires_at,id);
