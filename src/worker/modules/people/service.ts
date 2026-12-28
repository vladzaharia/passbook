import {
  type EditProfile,
  type PersonalProfile,
  PreferredNameSchema,
  ProfileETagSchema,
} from '../../../shared/contracts/person-profile.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import { BadRequestError, ConflictError } from '../../platform/errors.ts';
import { assertKeyNotReserved } from '../../platform/idempotency.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { confirmProfileRead, profileAccess, profileChanged, profileETag } from './access.ts';
import { editsFor, myDetails, openField } from './fields.ts';
import { requirePrivateProfile } from './profile-rollout.ts';
import type { ProfileAccess } from './repo-access.ts';
import {
  birthLocked,
  type FieldHead,
  historyRows,
  profileActivityRows,
  readHeads,
  saveChanges,
  writeReceipt,
} from './repo-fields.ts';

async function ownerFields(ctx: ServiceContext, session: SessionAuth, profile: ProfileAccess) {
  const heads = await readHeads(ctx.env.DB, session, profile, ctx.clock.now());
  if (!heads) throw profileChanged();
  return heads;
}

async function preferredName(ctx: ServiceContext, profile: ProfileAccess, head?: FieldHead) {
  if (!head || head.operation === 'remove') return null;
  return PreferredNameSchema.parse(await openField(ctx, profile.id, head));
}

export async function myProfile(
  ctx: ServiceContext,
  session: SessionAuth,
): Promise<PersonalProfile> {
  const profile = await profileAccess(ctx, session);
  const heads = await ownerFields(ctx, session, profile);
  const result = {
    state: 'ready' as const,
    etag: await profileETag(profile),
    ...(await myDetails(ctx, profile, heads, await birthLocked(ctx.env.DB, profile.id))),
  };
  await confirmProfileRead(ctx, session, profile);
  return result;
}

interface Edit {
  body: EditProfile;
  ifMatch?: string | undefined;
  key?: string | undefined;
}

export async function saveProfile(ctx: ServiceContext, session: SessionAuth, edit: Edit) {
  const { body, ifMatch, key } = edit;
  if (!key) throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
  assertKeyNotReserved(key);
  if (!ProfileETagSchema.safeParse(ifMatch).success) throw profileChanged();
  const profile = await profileAccess(ctx, session, true);
  const [keyDigest, requestDigest] = await Promise.all([
    keyedDigest(ctx.env, 'person.retry', JSON.stringify([profile.id, key])),
    keyedDigest(ctx.env, 'person.request', JSON.stringify([profile.id, key, ifMatch, body])),
  ]);
  const replay = async (current: ProfileAccess) => {
    const receipt = await writeReceipt(ctx.env.DB, session, current, ctx.clock.now(), keyDigest);
    if (!receipt) return null;
    if (receipt.recoveryEpoch !== current.recoveryEpoch) throw profileChanged();
    if (receipt.requestDigest !== requestDigest)
      throw new ConflictError(
        'Use a new request key for a different edit.',
        'IDEMPOTENCY_CONFLICT',
      );
    return { etag: await profileETag({ ...current, revision: receipt.revision }) };
  };
  const retry = await replay(profile);
  if (retry) return retry;
  const addsValues = Object.values(body).some((value) => value !== null && value !== undefined);
  if (addsValues) requirePrivateProfile(ctx, session.userId);
  if ((await profileETag(profile)) !== ifMatch) throw profileChanged();
  const heads = await readHeads(ctx.env.DB, session, profile, ctx.clock.now());
  if (!heads) {
    const raced = await replay(await profileAccess(ctx, session, true));
    if (raced) return raced;
    throw profileChanged();
  }
  const revision = profile.revision + 1;
  const details = await editsFor(
    ctx,
    profile,
    heads,
    body,
    await birthLocked(ctx.env.DB, profile.id),
  );
  if (addsValues) requirePrivateProfile(ctx, session.userId);
  const saved = await saveChanges(ctx.env.DB, session, profile, ctx.clock.now(), {
    id: ctx.ids.id(),
    keyDigest,
    requestDigest,
    ...details,
  });
  if (saved) return { etag: await profileETag({ ...profile, revision }) };
  const concurrent = await replay(await profileAccess(ctx, session, true));
  if (concurrent) return concurrent;
  throw profileChanged();
}
export async function myProfileActivity(
  ctx: ServiceContext,
  session: SessionAuth,
  query: { cursor?: string | undefined; limit: number },
) {
  const profile = await profileAccess(ctx, session);
  const rows = await profileActivityRows(
    ctx.env.DB,
    session,
    profile,
    ctx.clock.now(),
    query.cursor,
    query.limit,
  );
  const items = rows.slice(0, query.limit);
  return { items, nextCursor: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null };
}
export async function myNameHistory(
  ctx: ServiceContext,
  session: SessionAuth,
  field: 'preferred_name',
) {
  const profile = await profileAccess(ctx, session, true);
  const versions = await historyRows(ctx.env.DB, session, profile, ctx.clock.now(), field);
  const items = await Promise.all(
    versions.map(async (row) => ({
      revision: row.revision,
      changedAt: row.createdAt,
      value: await preferredName(ctx, profile, row),
    })),
  );
  await confirmProfileRead(ctx, session, profile, true);
  return { items };
}
