import { ACCESS_REQUESTS_COPY } from '@/shared/copy/access-requests.ts';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { ApiError, isApiError, UserMessageError } from '@/web/lib/errors.ts';

import type { ProvisionDraft } from './provision-draft.ts';

const status = (e: ApiError) => e.status;

/** A row's error key: the first row's are bare, later rows' are `<index>.<field>`. */
export const rowKey = (index: number, field: string) => (index === 0 ? field : `${index}.${field}`);

const ROW_FIELDS = ['orgId', 'roles', 'name', 'slug', 'staff', 'mode', 'wait'] as const;
/** Every key a row error can take, for the wizard's field-to-step map. */
export const rowFieldKeys = (rows: number) =>
  Array.from({ length: Math.max(rows, 1) }, (_, i) => ROW_FIELDS.map((f) => rowKey(i, f))).flat();

/** The row a refusal is about: named by the server as `orgs.N.field`, else the first row it can apply to. */
function rowOf(cause: ApiError, d: ProvisionDraft | undefined, field: string): number {
  for (const key of Object.keys(cause.fields)) {
    const named = /^(?:orgs\.)?(\d+)\./.exec(key);
    if (named?.[1]) return Number(named[1]);
  }
  const rows = d?.orgs ?? [];
  const at = rows.findIndex((r) =>
    field === 'slug' ? r.mode === 'new' : r.mode === 'existing' && Boolean(r.orgId),
  );
  return Math.max(at, 0);
}

/** One sentence per code; a refusal about a field comes back as that field, so the wizard returns to its step. */
export function provisionError(cause: unknown, d?: ProvisionDraft): unknown {
  if (!isApiError(cause)) return cause;
  // Staff eligibility and mode are refused per row: `orgs.<i>.staff` lands on that row's switch.
  for (const [key, message] of Object.entries(cause.fields)) {
    const named = /^(?:orgs\.)?(\d+)\.(staff|mode)$/.exec(key);
    if (named?.[1])
      return new ApiError({
        status: status(cause),
        code: cause.code,
        fields: { [rowKey(Number(named[1]), named[2] ?? 'staff')]: String(message) },
      });
  }
  const field = (name: string, message: string) =>
    new ApiError({
      status: status(cause),
      code: cause.code,
      fields: {
        [(ROW_FIELDS as readonly string[]).includes(name)
          ? rowKey(rowOf(cause, d, name), name)
          : name]: message,
      },
    });
  switch (cause.code) {
    case 'PROVISION_SLUG_TAKEN':
      return field('slug', COPY.slugTaken);
    case 'ORG_SLUG_RESERVED':
      return field('slug', COPY.slugReserved);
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
    case 'ACCESS_REQUEST_NOT_PENDING':
      return new UserMessageError(ACCESS_REQUESTS_COPY.notPending);
    case 'ACCESS_REQUEST_NOT_FOUND':
      return new UserMessageError(ACCESS_REQUESTS_COPY.notFound);
    case 'PERSON_REQUIRED':
      return new UserMessageError(COPY.person);
    default:
      return cause;
  }
}
