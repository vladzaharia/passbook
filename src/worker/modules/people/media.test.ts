import { beforeAll, describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { ManualClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import { toBase64 } from '../../platform/ids.ts';
import { createServiceContext, type ServiceContext } from '../../platform/service-context.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { updateProfilePrivacy } from '../data-requests/service-profile.ts';
import { makePng } from '../templates/package/fixtures.ts';
import { crc32 } from '../templates/package/hash.ts';
import { profileAccess, profileETag } from './access.ts';
import {
  beginPortrait,
  portraitHistory,
  readPortrait,
  removePortrait,
  sweepPortraits,
  uploadPortrait,
} from './media.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { confirmCleanup, expiredPortraits } from './repo-media.ts';

let ctx: ServiceContext;
const png = makePng(20, 20);
const image = toBase64(png);

function withMetadata() {
  const text = new TextEncoder().encode('Comment\0camera metadata');
  const chunk = new Uint8Array(text.length + 12);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, text.length);
  chunk.set(new TextEncoder().encode('tEXt'), 4);
  chunk.set(text, 8);
  view.setUint32(text.length + 8, crc32(chunk, 4, text.length + 8));
  return new Uint8Array([...png.slice(0, -12), ...chunk, ...png.slice(-12)]);
}

function binding(onDecode?: () => Promise<void>) {
  return {
    info: async () => ({ width: 20, height: 20, format: 'image/png' }),
    input: () => ({
      transform: () => ({
        output: async () => {
          await onDecode?.();
          return { image: () => new Response(withMetadata() as BufferSource).body };
        },
      }),
    }),
  } as unknown as ImagesBinding;
}

beforeAll(async () => {
  ctx = createServiceContext(await makeEnv(), { clock: new ManualClock(TEST_NOW) });
});

async function account() {
  const { principal, headers } = await profileOwner(ctx);
  const etag = await profileETag(await profileAccess(ctx, principal, true));
  return { principal, etag, headers };
}

describe('private portrait leases', () => {
  it('blocks new and pre-started uploads outside the cohort while allowing removal', async () => {
    const { principal, etag } = await account();
    const open = {
      ...ctx,
      env: {
        ...ctx.env,
        PROFILE_PRIVATE_ENABLED: '1',
        PROFILE_TEST_USER_IDS: principal.userId,
        IMAGES: binding(),
      },
    };
    const closed = { ...open, env: { ...open.env, PROFILE_PRIVATE_ENABLED: '0' } };
    await expect(beginPortrait(closed, principal, etag)).rejects.toMatchObject({
      code: 'PROFILE_UNAVAILABLE',
    });
    const lease = await beginPortrait(open, principal, etag);
    await expect(uploadPortrait(closed, principal, lease.id, etag, image)).rejects.toMatchObject({
      code: 'PROFILE_UNAVAILABLE',
    });
    const saved = await uploadPortrait(open, principal, lease.id, etag, image);
    expect(await readPortrait(closed, principal, lease.id)).toEqual(png);
    await removePortrait(closed, principal, saved.etag);
    expect((await portraitHistory(closed, principal)).items[0]?.operation).toBe('remove');
  });

  it('commits the winning object, strips metadata, and excludes another account', async () => {
    const { principal, etag } = await account();
    const other = await account();
    const firstLease = await beginPortrait(ctx, principal, etag);
    let secondLease: string | undefined;
    const racing = {
      ...ctx,
      env: {
        ...ctx.env,
        IMAGES: binding(async () => {
          secondLease = (await beginPortrait(ctx, principal, etag)).id;
        }),
      },
    };
    await expect(
      uploadPortrait(racing, principal, firstLease.id, etag, image),
    ).rejects.toMatchObject({ status: 412 });
    expect(await portraitHistory(ctx, principal)).toEqual({ etag, items: [] });
    if (!secondLease) throw new Error('Missing winning lease');
    const working = { ...ctx, env: { ...ctx.env, IMAGES: binding() } };
    const saved = await uploadPortrait(working, principal, secondLease, etag, image);
    expect(await readPortrait(ctx, principal, secondLease)).toEqual(png);
    await expect(readPortrait(ctx, other.principal, secondLease)).rejects.toMatchObject({
      status: 404,
    });
    const object = await first<{ key: string }>(
      ctx.env.DB,
      'SELECT object_key AS key FROM person_media WHERE id=?',
      [secondLease],
    );
    if (!object) throw new Error('Missing stored object');
    expect(object.key).toMatch(/^private\/person-media\//);
    const encrypted = await ctx.env.BUCKET.get(object.key);
    expect(encrypted?.size).toBe(png.length + 16);
    expect(new Uint8Array((await encrypted?.arrayBuffer()) ?? new ArrayBuffer(0))).not.toEqual(png);
    await expect(removePortrait(ctx, principal, etag)).rejects.toMatchObject({ status: 412 });
    await removePortrait(ctx, principal, saved.etag);
    expect((await portraitHistory(ctx, principal)).items.map((item) => item.operation)).toEqual([
      'remove',
      'set',
    ]);
    expect(await readPortrait(ctx, principal, secondLease)).toEqual(png);
    await expect(readPortrait(ctx, principal, firstLease.id)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('fails closed without a decoder and rejects a different session or expired lease', async () => {
    const { principal, etag } = await account();
    const lease = await beginPortrait(ctx, principal, etag);
    const absent = { ...ctx, env: { ...ctx.env, IMAGES: undefined as unknown as ImagesBinding } };
    await expect(uploadPortrait(absent, principal, lease.id, etag, image)).rejects.toMatchObject({
      status: 503,
    });
    const next = await beginPortrait(ctx, principal, etag);
    const another = await account();
    await expect(
      uploadPortrait(ctx, another.principal, next.id, another.etag, image),
    ).rejects.toMatchObject({ status: 412 });
    const later = { ...ctx, clock: new ManualClock(next.expiresAt) };
    await sweepPortraits(later);
    expect(await first(ctx.env.DB, 'SELECT id FROM person_media WHERE id=?', [next.id])).toBeNull();
    expect(
      await first(ctx.env.DB, 'SELECT object_key FROM person_media_gc WHERE remove_after<=?', [
        next.expiresAt,
      ]),
    ).toBeNull();
  });

  it.each(['queued', 'deleting', 'deleted'] as const)(
    'retains a deletion task for an upload completing after account erasure (%s)',
    async (cleanup) => {
      const { principal, etag } = await account();
      const lease = await beginPortrait(ctx, principal, etag);
      const object = await first<{ key: string }>(
        ctx.env.DB,
        'SELECT object_key AS key FROM person_media WHERE id=?',
        [lease.id],
      );
      if (!object) throw new Error('Missing portrait lease.');
      const later = { ...ctx, clock: { now: () => lease.expiresAt + 1 } };
      let pending: Awaited<ReturnType<typeof expiredPortraits>> = [];
      const erased = {
        ...ctx,
        env: {
          ...ctx.env,
          IMAGES: binding(async () => {
            await updateProfilePrivacy(
              ctx,
              principal,
              { expectedUserId: principal.userId, status: 'erased' },
              etag,
            );
            if (cleanup !== 'queued') {
              pending = await expiredPortraits(ctx.env.DB, lease.expiresAt);
              await ctx.env.BUCKET.delete(pending.map((row) => row.key));
              if (cleanup === 'deleted') await confirmCleanup(ctx.env.DB, pending);
            }
          }),
        },
      };
      await expect(uploadPortrait(erased, principal, lease.id, etag, image)).rejects.toMatchObject({
        status: 412,
      });
      if (cleanup === 'deleting') await confirmCleanup(ctx.env.DB, pending);
      expect(await ctx.env.BUCKET.get(object.key)).not.toBeNull();
      await expect(readPortrait(ctx, principal, lease.id)).rejects.toMatchObject({ status: 403 });
      expect(
        await first(ctx.env.DB, 'SELECT object_key FROM person_media_gc WHERE object_key=?', [
          object.key,
        ]),
      ).toEqual({ object_key: object.key });
      const failing = {
        ...later,
        env: {
          ...ctx.env,
          BUCKET: {
            delete: async () => {
              throw new Error('Interrupted deletion');
            },
          } as unknown as R2Bucket,
        },
      };
      await expect(sweepPortraits(failing)).rejects.toThrow('Interrupted deletion');
      expect(
        await first(ctx.env.DB, 'SELECT object_key FROM person_media_gc WHERE object_key=?', [
          object.key,
        ]),
      ).toEqual({ object_key: object.key });
      await sweepPortraits(later);
      await sweepPortraits(later);
      expect(await ctx.env.BUCKET.get(object.key)).toBeNull();
      expect(
        await first(ctx.env.DB, 'SELECT object_key FROM person_media_gc WHERE object_key=?', [
          object.key,
        ]),
      ).toBeNull();
    },
  );

  it('requires a fresh same-account session and rechecks at activation', async () => {
    const { principal, etag } = await account();
    const lease = await beginPortrait(ctx, principal, etag);
    const revoked = {
      ...ctx,
      env: {
        ...ctx.env,
        IMAGES: binding(async () => {
          await run(ctx.env.DB, 'UPDATE sessions SET revoked_at=? WHERE id_hash=?', [
            ctx.clock.now(),
            principal.sessionId,
          ]);
        }),
      },
    };
    await expect(uploadPortrait(revoked, principal, lease.id, etag, image)).rejects.toMatchObject({
      status: 412,
    });
    expect(
      await first(ctx.env.DB, 'SELECT id FROM person_field_versions WHERE id=?', [lease.id]),
    ).toBeNull();
  });

  it('serves only an authorized no-store PNG with a matching account header', async () => {
    const { principal, headers, etag } = await account();
    const app = createApp({
      clock: ctx.clock,
      stores: { ...denyAllStores, sessions: createSessionStore(ctx.env, ctx.clock) },
    });
    const url = 'https://wallet.test/api/v1/me/profile/photos';
    const request = (path: string, method: string, body?: string) =>
      app.request(
        url + path,
        {
          method,
          headers: {
            ...headers,
            'x-passbook-account': principal.userId,
            'if-match': etag,
            'content-type': 'application/json',
          },
          body,
        },
        { ...ctx.env, IMAGES: binding() },
      );
    const created = await request('', 'POST');
    expect(created.status).toBe(200);
    const { id } = await created.json<{ id: string }>();
    expect((await request(`/${id}`, 'PUT', JSON.stringify({ image }))).status).toBe(200);
    const served = await request(`/${id}`, 'GET');
    expect(served.status).toBe(200);
    expect(served.headers.get('cache-control')).toContain('no-store');
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png);
    expect(
      (
        await app.request(
          `${url}/${id}`,
          { headers: { ...headers, 'x-passbook-account': 'other' } },
          ctx.env,
        )
      ).status,
    ).toBe(403);
  });
});
