import {
  ProfileSharingPolicySchema,
  SharingConditionSchema,
} from '../../../shared/contracts/profile-sharing.ts';
import { requiredCondition } from '../../../shared/copy/profile-sharing.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** Call only after verifying the beneficiary invitation or personal pass ownership. */
export async function issuedConditions(
  ctx: ServiceContext,
  passId: string,
  ownerGeneration: number,
) {
  const rows = await all<{ terms: string; askAt: 'first_scan' | 'when_added' }>(
    ctx.env.DB,
    `SELECT pin.terms_json AS terms,pin.ask_at AS askAt
     FROM pass_profile_policies pin JOIN passes p ON p.id=pin.pass_id AND p.org_id=pin.org_id
       AND p.mode=pin.mode AND p.owner_generation=? AND p.status='active'
       AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0
     WHERE pin.pass_id=? AND pin.mode='test' AND pin.required=1
       AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id=p.id AND tr.state='pending')
     ORDER BY pin.id`,
    [ownerGeneration, passId],
  );
  if (!rows.length) return {};
  const conditions = rows.map(({ terms, askAt }) =>
    SharingConditionSchema.parse(
      requiredCondition(ProfileSharingPolicySchema.parse(JSON.parse(terms)), askAt),
    ),
  );
  return { conditions };
}
