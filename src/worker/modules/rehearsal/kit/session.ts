import { DOOR_SESSION_NAME } from '../../../../shared/copy/rehearsal-open-a-door.ts';
import { NotFoundError } from '../../../platform/errors.ts';
import { readOrgTimeZone } from '../../scan/repo-org-clock.ts';
import { captureConsoleSessionCountAuthority } from '../../scan/scanning-session-dto.ts';
import { createScanningSession } from '../../scan/scanning-sessions.ts';
import { sessionAuthority } from '../../scan/target-authority.ts';
import { kitTemplateId, learnerName, requireTest } from '../kit-support.ts';
import type { KitBuilder } from '../types.ts';

/** A Test scanning session that admits a kit template, made under the person's own scanning grants: Front desk takes the stamp card, Front door the door day pass. */
const FRONT_DESK = { name: 'Front desk', template: 'template' };
const FRONT_DOOR = { name: DOOR_SESSION_NAME, template: 'template:door' };

const SESSIONS: Readonly<Record<string, { name: string; template: string }>> = {
  session: FRONT_DESK,
  'session:front-desk': FRONT_DESK,
  'session:door': FRONT_DOOR,
};

export const kitBuilder: KitBuilder = {
  async build(scope, piece) {
    requireTest(scope);
    const session = SESSIONS[piece];
    if (!session) throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
    const { ctx, auth, orgId } = scope;
    const authority = await sessionAuthority(ctx, auth, orgId, 'scanning:manage');
    const read = await sessionAuthority(ctx, auth, orgId, 'scanning:read');
    const countAuthority = await captureConsoleSessionCountAuthority(ctx, auth, read);
    const templateId = await kitTemplateId(scope, session.template);
    const made = await createScanningSession(
      ctx,
      auth.userId,
      'test',
      {
        orgId,
        name: piece === 'session:door' ? learnerName(scope, session.name) : session.name,
        timeZone: await readOrgTimeZone(ctx.env.DB, orgId),
        accepts: { templateIds: [templateId] },
      },
      authority,
      countAuthority,
    );
    return { kind: 'scanning-session', id: made.id };
  },
};
