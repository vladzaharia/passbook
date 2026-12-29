import type { TemplateManifest } from '../../../passkit/types.ts';
import type { ProfileAttachment } from '../../../shared/contracts/profile-sharing.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { authorizeTemplateWrite } from '../templates/access.ts';
import { tenantPassForWrite } from './pass-access.ts';
import { preparePassProfilePolicies } from './profile-policies.ts';
import {
  attachReviewedProfilePolicy,
  existingProfileAttachment,
  readProfileAttachmentState,
} from './repo-profile-attachment.ts';
import type { PassScope } from './scope.ts';

export async function attachProfilePolicy(
  ctx: ServiceContext,
  auth: AuthContext,
  passId: string,
  scope: PassScope,
  input: ProfileAttachment,
  key: string,
): Promise<string> {
  const { pass, authority } = await tenantPassForWrite(ctx, auth, passId, scope);
  if (auth.kind !== 'session' || authority.kind !== 'session' || pass.mode !== 'test')
    throw new ForbiddenError();
  await authorizeTemplateWrite(ctx, auth, pass.orgId, 'templates:review');
  const prior = await existingProfileAttachment(ctx.env.DB, pass, authority.userId, key, input);
  if (prior) return prior;
  if (input.check.required || !pass.releaseId)
    throw new ConflictError(
      'This pass cannot take that detail sharing policy.',
      'TEMPLATE_RELEASE_CONFLICT',
    );
  const manifest = { scan: { profileChecks: [input.check] } } as unknown as TemplateManifest;
  const [pin] = await preparePassProfilePolicies(ctx, pass.orgId, pass.mode, manifest);
  if (!pin) throw new ConflictError('Detail sharing is unavailable.', 'TEMPLATE_RELEASE_CONFLICT');
  return attachReviewedProfilePolicy(ctx, pass, authority, pin, key, input);
}

export async function profileAttachmentState(
  ctx: ServiceContext,
  auth: AuthContext,
  passId: string,
  scope: PassScope,
) {
  const { pass, authority } = await tenantPassForWrite(ctx, auth, passId, scope);
  if (auth.kind !== 'session' || authority.kind !== 'session' || pass.mode !== 'test')
    throw new ForbiddenError();
  await authorizeTemplateWrite(ctx, auth, pass.orgId, 'templates:review');
  return readProfileAttachmentState(ctx.env.DB, pass);
}
