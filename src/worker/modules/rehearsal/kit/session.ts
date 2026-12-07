import { readOrgTimeZone } from '../../scan/repo-org-clock.ts';
import { captureConsoleSessionCountAuthority } from '../../scan/scanning-session-dto.ts';
import { createScanningSession } from '../../scan/scanning-sessions.ts';
import { sessionAuthority } from '../../scan/target-authority.ts';
import { kitTemplateId, requireTest } from '../kit-support.ts';
import type { KitBuilder } from '../types.ts';

/** Front desk: a Test scanning session that admits the kit template, made under the person's own scanning grants. */
export const kitBuilder: KitBuilder = {
  async build(scope) {
    requireTest(scope);
    const { ctx, auth, orgId } = scope;
    const authority = await sessionAuthority(ctx, auth, orgId, 'scanning:manage');
    const read = await sessionAuthority(ctx, auth, orgId, 'scanning:read');
    const countAuthority = await captureConsoleSessionCountAuthority(ctx, auth, read);
    const templateId = await kitTemplateId(scope);
    const made = await createScanningSession(
      ctx,
      auth.userId,
      'test',
      {
        orgId,
        name: 'Front desk',
        timeZone: await readOrgTimeZone(ctx.env.DB, orgId),
        accepts: { templateIds: [templateId] },
      },
      authority,
      countAuthority,
    );
    return { kind: 'scanning-session', id: made.id };
  },
};
