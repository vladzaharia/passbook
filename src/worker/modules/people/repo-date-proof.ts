// p is the active person and v is the chosen field version. Expiry closes the
// proposed edit, but a disputed document still needs an independent decision.
export const noOpenDispute = `NOT EXISTS (
 SELECT 1 FROM person_corrections x
 WHERE x.person_id=p.id AND x.recovery_epoch=p.recovery_epoch AND x.first_review IS NOT NULL
 AND x.final_review IS NULL AND x.state IN ('disputed','expired')
 AND NOT EXISTS (
   SELECT 1 FROM person_corrections y
   WHERE y.person_id=x.person_id AND y.recovery_epoch=x.recovery_epoch
   AND y.first_review=x.first_review AND y.final_review IS NOT NULL AND y.created_at>=x.created_at))`;

export const proofExpiry = `(SELECT c.proof_until FROM person_corrections c
 WHERE c.applied_write=v.write_id AND c.person_id=p.id AND c.recovery_epoch=p.recovery_epoch
 AND c.proof_until>? AND c.state='approved' AND ${noOpenDispute})`;
