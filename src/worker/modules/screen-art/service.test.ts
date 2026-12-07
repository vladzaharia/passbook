import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../../platform/ids.ts';
import { createLogger } from '../../platform/log.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { uploadPoster } from './service.ts';
import { FakeScreenArtStore, fakeImages, jpegLike, webp } from './test-fakes.ts';

const OUT = webp({ width: 2560, height: 1440 });
const ORG = 'org-1';
const query = { name: 'Lobby', fx: 30, fy: 70 };
const actor = { type: 'user' as const, id: 'user-1' };

let counter = 0;
const ctx = {
  clock: { now: () => 1000 },
  ids: { id: () => `art-${++counter}`, token: () => 't' },
  log: createLogger({}, { sink: () => {} }),
} as unknown as ServiceContext;

const upload = (orgId = ORG) => ({ orgId, actor, query, bytes: jpegLike() });
async function error(promise: Promise<unknown>): Promise<{ code?: string; status?: number }> {
  return promise.then(
    () => ({}),
    (e) => e,
  );
}

describe('uploadPoster', () => {
  it('stores the re-encoded bytes under the org key and returns 201 material', async () => {
    const store = new FakeScreenArtStore();
    const { images } = fakeImages({ out: OUT });
    const { art, created } = await uploadPoster(ctx, { store, images }, upload());
    expect(created).toBe(true);
    expect(art).toMatchObject({
      kind: 'poster',
      contentType: 'image/webp',
      focus: { x: 30, y: 70 },
    });
    expect(art.sha).toBe(await sha256Hex(OUT));
    expect(store.marked).toEqual([ORG]);
    expect([...store.objects.keys()]).toEqual([`orgs/${ORG}/screen-art/${store.rows[0]?.id}.webp`]);
  });

  it('returns the stored row for the same bytes again', async () => {
    const store = new FakeScreenArtStore();
    const { images } = fakeImages({ out: OUT });
    const first = await uploadPoster(ctx, { store, images }, upload());
    const second = await uploadPoster(ctx, { store, images }, upload());
    expect(second).toMatchObject({ created: false, art: { id: first.art.id } });
    expect(store.rows).toHaveLength(1);
  });

  it('is 503 without the binding, before any store call', async () => {
    const store = new FakeScreenArtStore();
    expect(await error(uploadPoster(ctx, { store, images: undefined }, upload()))).toMatchObject({
      code: 'SCREEN_ART_UNAVAILABLE',
      status: 503,
    });
    expect(store.marked).toEqual([]);
  });

  it('refuses at the cap before the pipeline runs', async () => {
    const store = new FakeScreenArtStore();
    for (let i = 0; i < 30; i++) store.seed(ORG, 'poster', `${i}`.padStart(64, '0'));
    const { images, calls } = fakeImages({ out: OUT });
    expect(await error(uploadPoster(ctx, { store, images }, upload()))).toMatchObject({
      code: 'SCREEN_ART_QUOTA',
      status: 409,
    });
    expect(calls.info).toBe(0);
    expect(store.objects.size).toBe(0);
  });

  it('refuses a blocked sha and a quarantined row of the same bytes', async () => {
    const sha = await sha256Hex(OUT);
    const { images } = fakeImages({ out: OUT });
    const blocked = new FakeScreenArtStore();
    blocked.blocked.add(sha);
    expect(await error(uploadPoster(ctx, { store: blocked, images }, upload()))).toMatchObject({
      code: 'SCREEN_ART_BLOCKED',
    });
    expect(blocked.objects.size).toBe(0);
    const held = new FakeScreenArtStore();
    held.seed(ORG, 'poster', sha, 'quarantined');
    expect(await error(uploadPoster(ctx, { store: held, images }, upload()))).toMatchObject({
      code: 'SCREEN_ART_BLOCKED',
    });
  });

  it('removes the object when the grant was lost, keeps it after an unknown failure', async () => {
    const { images } = fakeImages({ out: OUT });
    const lost = new FakeScreenArtStore();
    lost.loseInsert = true;
    expect(await error(uploadPoster(ctx, { store: lost, images }, upload()))).toMatchObject({
      status: 403,
    });
    expect(lost.objects.size).toBe(0);
    const definite = new FakeScreenArtStore();
    definite.insertFails = new Error('FOREIGN KEY constraint failed');
    await error(uploadPoster(ctx, { store: definite, images }, upload()));
    expect(definite.objects.size).toBe(0);
    const unknown = new FakeScreenArtStore();
    unknown.insertFails = new Error('network lost');
    await error(uploadPoster(ctx, { store: unknown, images }, upload()));
    expect(unknown.objects.size).toBe(1);
  });

  it('returns the stored row when a concurrent upload of the same bytes wins', async () => {
    const store = new FakeScreenArtStore();
    const { images } = fakeImages({ out: OUT });
    const sha = await sha256Hex(OUT);
    store.raceRow = (s) => {
      s.seed(ORG, 'poster', sha);
    };
    const result = await uploadPoster(ctx, { store, images }, upload());
    expect(result).toMatchObject({ created: false, art: { sha } });
    expect(store.rows).toHaveLength(1);
    expect(store.objects.size).toBe(0);
  });

  it('reads a lost insert at the cap as a quota refusal, not a lost grant', async () => {
    const store = new FakeScreenArtStore();
    const { images } = fakeImages({ out: OUT });
    store.raceRow = (s) => {
      for (let i = 0; i < 30; i++) s.seed(ORG, 'poster', `${i}`.padStart(64, '0'));
    };
    expect(await error(uploadPoster(ctx, { store, images }, upload()))).toMatchObject({
      code: 'SCREEN_ART_QUOTA',
      status: 409,
    });
    expect(store.objects.size).toBe(0);
  });

  it('keeps the original outcome when the object delete fails', async () => {
    const store = new FakeScreenArtStore();
    const { images } = fakeImages({ out: OUT });
    store.loseInsert = true;
    store.deleteObject = async () => {
      throw new Error('r2 down');
    };
    expect(await error(uploadPoster(ctx, { store, images }, upload()))).toMatchObject({
      status: 403,
    });
  });

  it('keeps one org out of another: the same bytes in two orgs are two rows', async () => {
    const store = new FakeScreenArtStore();
    const { images } = fakeImages({ out: OUT });
    await uploadPoster(ctx, { store, images }, upload('org-a'));
    const other = await uploadPoster(ctx, { store, images }, upload('org-b'));
    expect(other.created).toBe(true);
  });
});
