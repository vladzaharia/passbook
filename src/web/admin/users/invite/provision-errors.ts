import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { ApiError, isApiError, UserMessageError } from '@/web/lib/errors.ts';
import { isStepUp } from '@/web/lib/step-up.ts';

const status = (e: ApiError) => e.status;

/** One sentence per code; a refusal about a field comes back as that field, so the wizard returns to its step. */
export function provisionError(cause: unknown): unknown {
  if (isStepUp(cause)) return new UserMessageError(COPY.stepUp);
  if (!isApiError(cause)) return cause;
  const field = (name: string, message: string) =>
    new ApiError({ status: status(cause), code: cause.code, fields: { [name]: message } });
  switch (cause.code) {
    case 'PROVISION_SLUG_TAKEN':
      return field('slug', COPY.slugTaken);
    case 'ORG_SLUG_RESERVED':
      return field('slug', COPY.slugReserved);
    case 'PROVISION_SUPPORT_ALONE':
      return field('none', COPY.supportAlone);
    case 'PROVISION_ORG_INVITATION_ENDED':
      return new UserMessageError(COPY.inviteEnded);
    case 'PROVISION_ORG_NOT_FOUND':
      return field('orgId', COPY.orgNotFound);
    case 'PROVISION_ORG_PERSONAL':
      return field('orgId', COPY.orgPersonal);
    case 'PROVISION_ROLE_NOT_ENTITLED':
      return field('roles', COPY.roleNotEntitled);
    case 'PLATFORM_INVITE_PENDING':
      return field('email', COPY.pending);
    case 'PROVISION_RATE':
      return new UserMessageError(COPY.rate);
    case 'PROVISION_NEEDS_ORGS_SCOPE':
      return new UserMessageError(COPY.needsOrgsScope);
    case 'PROVISION_SEND_FAILED':
      return new UserMessageError(COPY.sendFailed);
    case 'IDP_DRY_RUN':
      return new UserMessageError(COPY.dryRun);
    case 'IDP_UNAVAILABLE':
      return new UserMessageError(COPY.unavailable);
    case 'PERSON_REQUIRED':
      return new UserMessageError(COPY.person);
    default:
      return cause;
  }
}
