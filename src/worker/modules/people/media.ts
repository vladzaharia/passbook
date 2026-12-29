import type { PortraitHistory } from '../../../shared/contracts/person-portraits.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import {
  decryptSecretText,
  encryptSecret,
  keyedDigest,
  loadKekRing,
} from '../../platform/crypto.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { NotFoundError, UnavailableError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileAccess, profileChanged, profileETag } from './access.ts';
import { fieldAad } from './field-seal.ts';
import { portraitPixels, protectPixels, revealPixels } from './media-image.ts';
import { requirePrivateProfile } from './profile-rollout.ts';
import type { ProfileAccess } from './repo-access.ts';
import { historyRows, readHeads, saveChanges } from './repo-fields.ts';
import {
  abandonUpload,
  confirmCleanup,
  createLease,
  expiredPortraits,
  stageUpload,
  startUpload,
  visibleObject,
} from './repo-media.ts';

async function currentProfile(ctx: ServiceContext, session: SessionAuth, etag: string | undefined) {
  const profile = await profileAccess(ctx, session, true);
  if (etag !== (await profileETag(profile))) throw profileChanged();
  return profile;
}

export async function beginPortrait(
  ctx: ServiceContext,
  session: SessionAuth,
  etag: string | undefined,
) {
  requirePrivateProfile(ctx, session.userId);
  const profile = await currentProfile(ctx, session, etag);
  const lease = await createLease(ctx, session, profile, ctx.clock.now() + 10 * 60_000);
  if (!lease) throw profileChanged();
  return lease;
}

async function savePortrait(
  ctx: ServiceContext,
  session: SessionAuth,
  profile: ProfileAccess,
  id: string,
  reference: string | null,
) {
  const heads = await readHeads(ctx.env.DB, session, profile, ctx.clock.now());
  if (!heads) throw profileChanged();
  const current = heads.find((h) => h.field === 'portrait' && h.slot === 'primary');
  if (!reference && current?.operation !== 'set') throw new NotFoundError('No current portrait.');
  const fieldId = current?.fieldId ?? ctx.ids.id();
  const revision = profile.revision + 1;
  const envelope = await encryptSecret(
    await loadKekRing(ctx.env),
    reference ?? 'null',
    fieldAad(id, profile.id, fieldId, revision),
  );
  const keyDigest = await keyedDigest(ctx.env, 'person.portrait', id);
  const requestDigest = await keyedDigest(
    ctx.env,
    'person.portrait.write',
    JSON.stringify([profile.id, id, revision]),
  );
  if (reference) requirePrivateProfile(ctx, session.userId);
  const saved = await saveChanges(ctx.env.DB, session, profile, ctx.clock.now(), {
    id: ctx.ids.id(),
    keyDigest,
    requestDigest,
    changes: [
      {
        fieldId,
        id,
        field: 'portrait',
        slot: 'primary',
        operation: reference ? 'set' : 'remove',
        assurance: 'self',
        envelope,
      },
    ],
  });
  if (!saved) throw profileChanged();
  return { etag: await profileETag({ ...profile, revision }) };
}

export async function uploadPortrait(
  ctx: ServiceContext,
  session: SessionAuth,
  id: string,
  etag: string | undefined,
  image: string,
) {
  requirePrivateProfile(ctx, session.userId);
  const profile = await currentProfile(ctx, session, etag);
  const lease = await startUpload(ctx, session, profile, id);
  if (!lease) throw profileChanged();
  try {
    const pixels = await portraitPixels(ctx, image);
    const sealed = await protectPixels(profile.id, id, pixels);
    requirePrivateProfile(ctx, session.userId);
    const stored = await ctx.env.BUCKET.put(lease.key, sealed.ciphertext, {
      onlyIf: { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/octet-stream', cacheControl: 'private, no-store' },
    });
    if (!stored || !(await stageUpload(ctx, session, profile, id, pixels.length)))
      throw profileChanged();
    requirePrivateProfile(ctx, session.userId);
    return await savePortrait(ctx, session, profile, id, sealed.reference);
  } catch (error) {
    // A lost commit response may hide a successful activation. Cleanup only touches unfinished leases.
    await abandonUpload(ctx, profile.id, id, lease.key);
    if (classifyD1Error(error, { triggers: true })?.detail === 'portrait lease changed')
      throw profileChanged();
    throw error;
  }
}

export async function removePortrait(
  ctx: ServiceContext,
  session: SessionAuth,
  etag: string | undefined,
) {
  return savePortrait(ctx, session, await currentProfile(ctx, session, etag), ctx.ids.id(), null);
}

export async function portraitHistory(
  ctx: ServiceContext,
  session: SessionAuth,
): Promise<PortraitHistory> {
  const profile = await profileAccess(ctx, session, true);
  const rows = await historyRows(ctx.env.DB, session, profile, ctx.clock.now(), 'portrait');
  return {
    etag: await profileETag(profile),
    items: rows.map((row) => ({
      id: row.versionId,
      changedAt: row.createdAt,
      operation: row.operation,
      assurance: 'self',
    })),
  };
}

export async function readPortrait(ctx: ServiceContext, session: SessionAuth, id: string) {
  const profile = await profileAccess(ctx, session, true);
  const head = (await historyRows(ctx.env.DB, session, profile, ctx.clock.now(), 'portrait')).find(
    (row) => row.versionId === id && row.operation === 'set' && row.assurance === 'self',
  );
  const media = head && (await visibleObject(ctx, session, profile, id));
  if (!head || !media) throw new NotFoundError('Portrait unavailable.');
  const object = await ctx.env.BUCKET.get(media.key);
  if (!object || object.size !== media.length + 16)
    throw new UnavailableError('Portrait unavailable.', 'PORTRAIT_UNAVAILABLE');
  const reference = await decryptSecretText(
    await loadKekRing(ctx.env),
    {
      kekVersion: head.kekVersion,
      iv: new Uint8Array(head.iv),
      wrappedDek: new Uint8Array(head.wrappedDek),
      ciphertext: new Uint8Array(head.ciphertext),
    },
    fieldAad(id, profile.id, head.fieldId, head.revision),
  );
  const bytes = await revealPixels(profile.id, id, reference, await object.arrayBuffer());
  if (!(await visibleObject(ctx, session, profile, id))) throw profileChanged();
  return bytes;
}

export async function sweepPortraits(ctx: ServiceContext) {
  const due = await expiredPortraits(ctx.env.DB, ctx.clock.now());
  if (!due.length) return;
  const keys = due.map((item) => item.key);
  await ctx.env.BUCKET.delete(keys);
  await confirmCleanup(ctx.env.DB, due);
}
