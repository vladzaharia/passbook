import { beforeAll, describe, expect, it } from 'vitest';
import { seedRolling } from './rolling-test-fixtures.ts';
import { type TagScanFixture, tagScanFixture } from './tags-scan-test-fixtures.ts';

let f: TagScanFixture;
beforeAll(async () => {
  f = await tagScanFixture();
});

const lookup = async (headers: Record<string, string>, q: string) =>
  (await (await f.kit.post(headers, '/lookup', { q })).json()) as { items?: { passId: string }[] };

describe('lookup and tags with rolling codes on', () => {
  it('lookup by the static scan code finds no rolling pass, but serial still does', async () => {
    const s = await f.desk();
    const { pass } = await f.pass();
    const plain = await f.pass();
    await seedRolling(f.kit, pass);
    expect((await lookup(s.headers, pass.scanCode ?? '')).items ?? []).toEqual([]);
    expect((await lookup(s.headers, pass.serial)).items?.map((i) => i.passId)).toEqual([pass.id]);
    expect(
      (await lookup(s.headers, plain.pass.scanCode ?? '')).items?.map((i) => i.passId),
    ).toEqual([plain.pass.id]);
  });

  it('assigning a tag by the static code of a rolling pass is refused', async () => {
    const s = await f.desk({ tags: { assignAll: 'desk' } });
    const { pass, card } = await f.pass({ owner: true });
    await seedRolling(f.kit, pass);
    const res = await f.bind(s, { card, preview: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'ROLLING_STATIC_REFUSED' });
  });
});
