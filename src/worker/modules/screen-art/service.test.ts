import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../../platform/ids.ts';
import { createLogger } from '../../platform/log.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { uploadPoster } from './service.ts';
import { FakeScreenArtStore, fakeHooks, fakeImages, jpegLike, webp } from './test-fakes.ts';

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

const { hooks } = fakeHooks();
const keyActor = { type: 'api_key' as const, id: 'key-1', keyName: 'Signage sync' };
const upload = (orgId = ORG, who: typeof actor | typeof keyActor = actor) => ({
  orgId,
  actor: who,
  query,
  bytes: jpegLike(),
});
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
    const { art, created } = await uploadPoster(ctx, { store, images, hooks }, upload());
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
    const first = await uploadPoster(ctx, { store, images, hooks }, upload());
    const second = await uploadPoster(ctx, { store, images, hooks }, upload());
    expect(second).toMatchObject({ created: false, art: { id: first.art.id } });
    expect(store.rows).toHaveLength(1);
  });

  it('is 503 without the binding, before any store call', async () => {
    const store = new FakeScreenArtStore();
    expect(
      await error(uploadPoster(ctx, { store, images: undefined, hooks }, upload())),
    ).toMatchObject({
      code: 'SCREEN_ART_UNAVAILABLE',
      status: 503,
    });
    expect(store.marked).toEqual([]);
  });

  it('refuses at the cap before the pipeline runs', async () => {
    const store = new FakeScreenArtStore();
    for (let i = 0; i < 30; i++) store.seed(ORG, 'poster', `${i}`.padStart(64, '0'));
    const { images, calls } = fakeImages({ out: OUT });
    expect(await error(uploadPoster(ctx, { store, images, hooks }, upload()))).toMatchObject({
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
    blocked.blocked.add(`${ORG}:${sha}`);
    expect(
      await error(uploadPoster(ctx, { store: blocked, images, hooks }, upload())),
    ).toMatchObject({
      code: 'SCREEN_ART_BLOCKED',
      status: 409,
    });
    expect(blocked.objects.size).toBe(0);
    const held = new FakeScreenArtStore();
    held.seed(ORG, 'poster', sha, 'quarantined');
    expect(await error(uploadPoster(ctx, { store: held, images, hooks }, upload()))).toMatchObject({
      code: 'SCREEN_ART_BLOCKED',
    });
  });

  it('posters: a blocked input is refused under a different encoder output', async () => {
    const store = new FakeScreenArtStore();
    store.blocked.add(`${ORG}:${await sha256Hex(jpegLike())}`);
    const { images } = fakeImages({ out: OUT });
    expect(await error(uploadPoster(ctx, { store, images, hooks }, upload()))).toMatchObject({
      code: 'SCREEN_ART_BLOCKED',
      status: 409,
    });
    expect(store.objects.size).toBe(0);
  });

  it('posters: the same input under a different output returns the stored row', async () => {
    const store = new FakeScreenArtStore();
    store.seed(ORG, 'poster', 'f'.repeat(64));
    store.rows[0]!.inputSha = await sha256Hex(jpegLike());
    const { images } = fakeImages({ out: OUT });
    const result = await uploadPoster(ctx, { store, images, hooks }, upload());
    expect(result.created).toBe(false);
    expect(store.rows).toHaveLength(1);
  });

  it('does not carry a block from another org', async () => {
    const sha = await sha256Hex(OUT);
    const store = new FakeScreenArtStore();
    store.blocked.add(`org-other:${sha}`);
    const { images } = fakeImages({ out: OUT });
    expect((await uploadPoster(ctx, { store, images, hooks }, upload())).created).toBe(true);
  });

  it('removes the object when the grant was lost, keeps it after an unknown failure', async () => {
    const { images } = fakeImages({ out: OUT });
    const lost = new FakeScreenArtStore();
    lost.loseInsert = true;
    expect(await error(uploadPoster(ctx, { store: lost, images, hooks }, upload()))).toMatchObject({
      status: 403,
    });
    expect(lost.objects.size).toBe(0);
    const definite = new FakeScreenArtStore();
    definite.insertFails = new Error('FOREIGN KEY constraint failed');
    await error(uploadPoster(ctx, { store: definite, images, hooks }, upload()));
    expect(definite.objects.size).toBe(0);
    const unknown = new FakeScreenArtStore();
    unknown.insertFails = new Error('network lost');
    await error(uploadPoster(ctx, { store: unknown, images, hooks }, upload()));
    expect(unknown.objects.size).toBe(1);
  });

  it('returns the stored row when a concurrent upload of the same bytes wins', async () => {
    const store = new FakeScreenArtStore();
    const { images } = fakeImages({ out: OUT });
    const sha = await sha256Hex(OUT);
    store.raceRow = (s) => {
      s.seed(ORG, 'poster', sha);
    };
    const result = await uploadPoster(ctx, { store, images, hooks }, upload());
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
    expect(await error(uploadPoster(ctx, { store, images, hooks }, upload()))).toMatchObject({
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
    expect(await error(uploadPoster(ctx, { store, images, hooks }, upload()))).toMatchObject({
      status: 403,
    });
  });

  it('keeps one org out of another: the same bytes in two orgs are two rows', async () => {
    const store = new FakeScreenArtStore();
    const { images } = fakeImages({ out: OUT });
    await uploadPoster(ctx, { store, images, hooks }, upload('org-a'));
    const other = await uploadPoster(ctx, { store, images, hooks }, upload('org-b'));
    expect(other.created).toBe(true);
  });

  describe('audit and key notice', () => {
    it('a session upload records the audit and sends no mail', async () => {
      const store = new FakeScreenArtStore();
      const { images } = fakeImages({ out: OUT });
      const { hooks, mail } = fakeHooks();
      await uploadPoster(ctx, { store, images, hooks }, upload());
      expect(store.audit).toEqual([
        {
          orgId: ORG,
          actor,
          kind: 'poster',
          sha: await sha256Hex(OUT),
          inputSha: await sha256Hex(jpegLike()),
          width: 2560,
          height: 1440,
          bytes: OUT.length,
        },
      ]);
      expect(mail).toEqual([]);
    });

    it('a key upload records the audit and sends the mail', async () => {
      const store = new FakeScreenArtStore();
      const { images } = fakeImages({ out: OUT });
      const { hooks, mail } = fakeHooks();
      await uploadPoster(ctx, { store, images, hooks }, upload(ORG, keyActor));
      expect(store.audit).toHaveLength(1);
      expect(store.audit[0]?.actor).toEqual(keyActor);
      expect(mail).toEqual(store.audit);
    });

    it('a refusal, a dedupe and a lost race write neither', async () => {
      const { images } = fakeImages({ out: OUT });
      const { hooks, mail } = fakeHooks();
      const full = new FakeScreenArtStore();
      for (let i = 0; i < 30; i++) full.seed(ORG, 'poster', `${i}`.padStart(64, '0'));
      await error(uploadPoster(ctx, { store: full, images, hooks }, upload(ORG, keyActor)));
      const lost = new FakeScreenArtStore();
      lost.loseInsert = true;
      await error(uploadPoster(ctx, { store: lost, images, hooks }, upload(ORG, keyActor)));
      const blocked = new FakeScreenArtStore();
      blocked.blocked.add(`${ORG}:${await sha256Hex(OUT)}`);
      await error(uploadPoster(ctx, { store: blocked, images, hooks }, upload(ORG, keyActor)));
      const bad = fakeImages({ info: new Error('down') });
      await error(
        uploadPoster(ctx, { store: new FakeScreenArtStore(), images: bad.images, hooks }, upload()),
      );
      const store = new FakeScreenArtStore();
      await uploadPoster(ctx, { store, images, hooks }, upload(ORG, keyActor));
      await uploadPoster(ctx, { store, images, hooks }, upload(ORG, keyActor));
      for (const untouched of [full, lost, blocked]) expect(untouched.audit).toEqual([]);
      expect(store.audit).toHaveLength(1);
      expect(mail).toHaveLength(1);
    });

    it('a failed mail never undoes the upload', async () => {
      const { images } = fakeImages({ out: OUT });
      const noMail = fakeHooks({ noticeFails: new Error('smtp') });
      const store = new FakeScreenArtStore();
      const result = await uploadPoster(
        ctx,
        { store, images, hooks: noMail.hooks },
        upload(ORG, keyActor),
      );
      expect(result.created).toBe(true);
      expect(store.audit).toHaveLength(1);
    });

    it('a failed audit stores nothing and sends no mail; the retry is audited', async () => {
      const { images } = fakeImages({ out: OUT });
      const { hooks, mail } = fakeHooks();
      const store = new FakeScreenArtStore();
      store.auditFails = new Error('FOREIGN KEY constraint failed');
      expect(
        await error(uploadPoster(ctx, { store, images, hooks }, upload(ORG, keyActor))),
      ).toBeInstanceOf(Error);
      expect(store.rows).toHaveLength(0);
      expect(store.objects.size).toBe(0);
      expect(mail).toEqual([]);

      store.auditFails = null;
      const retry = await uploadPoster(ctx, { store, images, hooks }, upload(ORG, keyActor));
      expect(retry.created).toBe(true);
      expect(store.audit).toHaveLength(1);
      expect(mail).toHaveLength(1);
    });
  });
});
