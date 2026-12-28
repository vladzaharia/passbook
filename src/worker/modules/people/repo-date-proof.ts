// p is the active person and v is the chosen field version. Expiry or withdrawal
// closes the proposed edit, but a disputed document still needs an independent decision.
export const noOpenDispute = `NOT EXISTS (
 SELECT 1 FROM person_corrections x
 WHERE x.person_id=p.id AND x.recovery_epoch=p.recovery_epoch AND x.first_review IS NOT NULL
 AND (x.field_mask & 1)<>0
 AND x.final_review IS NULL AND x.state IN ('disputed','expired','cancelled')
 AND NOT EXISTS (
   SELECT 1 FROM person_corrections y
   WHERE y.person_id=x.person_id AND y.recovery_epoch=x.recovery_epoch
   AND (y.field_mask & 1)<>0 AND y.first_review=x.first_review
   AND y.final_review IS NOT NULL
   AND (y.revision,y.created_at,y.rowid)>(x.revision,x.created_at,x.rowid)))`;

export const proofExpiry = `(SELECT c.proof_until FROM person_corrections c
 WHERE c.applied_write=v.write_id AND c.person_id=p.id AND c.recovery_epoch=p.recovery_epoch
 AND (c.field_mask & 1)<>0 AND v.assurance='verified'
 AND c.proof_until>? AND c.state='approved' AND ${noOpenDispute})`;
