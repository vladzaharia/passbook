import type { CreateTagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { assertBindable } from './pass-state.ts';
import { ownerIsActive } from './repo-enrollments.ts';
import { onlyPageKeyset, pageKeysetOf } from './repo-keying-pages.ts';
import { passFacts } from './repo-tag-bindings.ts';
import { limitedKeyRefusal } from './route-access.ts';

/** Kill switch: on unless the var is "0". */
export const blankKeyingOn = (ctx: ServiceContext): boolean =>
  (ctx.env as { DEVICE_BLANK_KEYING_ENABLED?: string }).DEVICE_BLANK_KEYING_ENABLED !== '0';

/** A page-keying keyset is usable for a key job: per tag, programmable, live and with no station key bound. */
export function keysetUsable(k: {
  perTag: boolean;
  programmable: boolean;
  disabled: boolean;
  pageKeying: boolean;
  bound: boolean;
}): boolean {
  return k.pageKeying && k.perTag && k.programmable && !k.disabled && !k.bound;
}

/** The create rules for a `key` job. Returns the keyset the job is pinned to. */
export async function checkKeyJob(
  ctx: ServiceContext,
  a: TenantPassWrite,
  opt: { limited: boolean; reaches: (passId: string) => Promise<boolean> },
  input: CreateTagJob,
): Promise<string> {
  if (a.mode !== 'live')
    throw new ConflictError('Keying is for live tags only.', 'TAG_KEY_LIVE_ONLY');
  if (opt.limited) throw limitedKeyRefusal();
  if (!blankKeyingOn(ctx))
    throw new ConflictError('Keying on a device is off.', 'TAG_DEVICE_CANNOT_KEY');
  const keysetId = input.keysetId ?? (await onlyPageKeyset(ctx.env.DB, a.orgId, a.mode));
  const required = () => new ConflictError('Pick the keyset to key into.', 'TAG_KEYSET_REQUIRED');
  if (!keysetId) throw required();
  const keyset = await pageKeysetOf(ctx.env.DB, a.orgId, a.mode, keysetId);
  if (!keyset) throw new NotFoundError('Keyset not found.', 'KEYSET_NOT_FOUND');
  if (!keysetUsable(keyset)) throw required();
  if (input.passId) {
    const pass = await passFacts(ctx.env.DB, input.passId);
    const missing = () => new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
    if (!pass || pass.orgId !== a.orgId || pass.mode !== a.mode || pass.deletedAt !== null)
      throw missing();
    if (!(await opt.reaches(input.passId))) throw missing();
    await assertBindable(ctx, a.orgId, input.passId);
    if (input.binding === 'user' && !(await ownerIsActive(ctx.env.DB, pass.ownerUserId)))
      throw new ValidationError(
        'This person has no account yet. Assign the tag to the pass instead.',
        [],
        'TAG_NO_ACCOUNT',
      );
  }
  return keysetId;
}
