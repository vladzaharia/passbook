import { describe, expect, it } from 'vitest';
import { requireScreenArt } from './require.ts';
import { FakeScreenArtStore } from './test-fakes.ts';

const sha = (n: number) => `${n}`.padStart(64, '0');
const store = new FakeScreenArtStore();
store.seed('org-1', 'mark', sha(1));
store.seed('org-1', 'poster', sha(2));
store.seed('org-1', 'poster', sha(3), 'quarantined');
store.seed('org-2', 'poster', sha(4));

const refused = (refs: Parameters<typeof requireScreenArt>[2], orgId = 'org-1') =>
  requireScreenArt(store, orgId, refs).then(
    () => null,
    (e) => e as { code: string; status: number },
  );

describe('requireScreenArt', () => {
  it('passes known shas of the right kind, and empty or absent lists', async () => {
    expect(await refused({ marks: [sha(1)], posters: [sha(2)] })).toBeNull();
    expect(await refused({})).toBeNull();
    expect(await refused({ marks: null, posters: [] })).toBeNull();
  });

  it('refuses an unknown sha with 422 SCREEN_ART_UNKNOWN', async () => {
    expect(await refused({ posters: [sha(9)] })).toMatchObject({
      code: 'SCREEN_ART_UNKNOWN',
      status: 422,
    });
  });

  it('refuses a sha of the wrong kind in either slot', async () => {
    expect(await refused({ posters: [sha(1)] })).toMatchObject({ code: 'SCREEN_ART_UNKNOWN' });
    expect(await refused({ marks: [sha(2)] })).toMatchObject({ code: 'SCREEN_ART_UNKNOWN' });
    expect(await refused({ marks: [sha(1)], posters: [sha(1)] })).toMatchObject({
      code: 'SCREEN_ART_UNKNOWN',
    });
  });

  it("refuses a quarantined row and another org's row", async () => {
    expect(await refused({ posters: [sha(3)] })).toMatchObject({ code: 'SCREEN_ART_UNKNOWN' });
    expect(await refused({ posters: [sha(4)] })).toMatchObject({ code: 'SCREEN_ART_UNKNOWN' });
  });

  it('refuses more references than a screen can hold, before the store', async () => {
    const posters = Array.from({ length: 55 }, (_, n) => sha(100 + n));
    expect(await refused({ posters })).toMatchObject({ code: 'SCREEN_ART_UNKNOWN' });
  });
});
