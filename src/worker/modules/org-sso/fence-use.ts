import { setExemptionUseHook } from './fence.ts';
import { mailOrgSsoChange } from './notice.ts';
import { recordExemptionUse } from './repo-exemptions.ts';

setExemptionUseHook(async (ctx, orgId, userId, idHash) => {
  const first = await recordExemptionUse(ctx, orgId, idHash, {
    orgId,
    actorType: 'user',
    actorId: userId,
    action: 'org_sso.exemption_used',
    targetType: 'user',
    targetId: userId,
    detail: {},
  });
  if (first) ctx.waitUntil(mailOrgSsoChange(ctx, orgId, 'exemption_used'));
});
