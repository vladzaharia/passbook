// d is the immutable decision. Missing, revoked or reassigned authority has already expired.
export const delegatedUntilSql = `CASE WHEN d.delegation_id IS NOT NULL THEN COALESCE((
  SELECT authority.expires_at FROM person_delegations authority
  JOIN users delegate ON delegate.id=authority.delegate_user_id AND delegate.status='active'
  WHERE authority.id=d.delegation_id AND authority.org_id=d.org_id AND authority.mode=d.mode
    AND authority.pass_id=d.pass_id AND authority.request_id=d.request_id AND authority.action='accept'
    AND authority.delegate_user_id=d.actor_user_id AND authority.revoked_at IS NULL
    AND authority.accepted_at<=d.created_at AND authority.expires_at>d.created_at
),0) END`;

export const scopedDelegatedUntilSql = delegatedUntilSql
  .replace('authority.org_id=d.org_id', 'authority.org_id={org}')
  .replace('authority.mode=d.mode', 'authority.mode={mode}');
