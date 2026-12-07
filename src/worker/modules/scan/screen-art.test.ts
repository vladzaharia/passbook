import { beforeEach, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
const scan = { mode: 'entry' } as never;
const png = (tag: number) => {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, tag]);
  return bytes;
};

beforeEach(async () => {
  kit = await setupScanKit();
});

/** A template of `orgId` with a logo whose digest is recorded the way a release records it. */
async function templateWithLogo(tag: number, orgId?: string) {
  const bytes = png(tag);
  const id = await kit.scanTemplate(`Art ${tag}`, scan, {
    ...(orgId ? { orgId } : {}),
    assets: { 'logo.png': bytes },
  });
  const row = await first<{ hashes: string }>(
    kit.env.DB,
    'SELECT asset_hashes AS hashes FROM template_version_hashes WHERE template_id = ?',
    [id],
  );
  const sha = (JSON.parse(row?.hashes ?? '[]') as { name: string; sha256: string }[]).find(
    (digest) => digest.name === 'logo.png',
  )?.sha256 as string;
  return { id, sha, bytes };
}

const art = (headers: Record<string, string>, sha: string, query = '') =>
  kit.get(headers, `/screen/art/${sha}${query}`);

describe('GET /scan/screen/art/{sha}', () => {
  it('serves an image of the device org with immutable cache headers, and 304s on its etag', async () => {
    const { sha, bytes } = await templateWithLogo(1);
    const screen = await kit.scanner({ deviceRole: 'customer' });
    const res = await art(screen.headers, sha);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    const etag = res.headers.get('etag') ?? '';
    const again = await kit.get({ ...screen.headers, 'if-none-match': etag }, `/screen/art/${sha}`);
    expect(again.status).toBe(304);
  });

  it('a kiosk can fetch it', async () => {
    const { id, sha } = await templateWithLogo(2);
    const kiosk = await pairKiosk(kit, id);
    expect((await art(kiosk.headers, sha)).status).toBe(200);
  });

  it('answers every miss with one identical 404', async () => {
    const mine = await templateWithLogo(3);
    const other = await makeOrg(kit.fx);
    const theirs = await templateWithLogo(4, other.id);
    const screen = await kit.scanner({ deviceRole: 'customer' });
    const revoked = await kit.scanner({ deviceRole: 'customer', revoked: true });
    const unknown = 'a'.repeat(64);
    const misses = [
      await art(screen.headers, unknown),
      await art(screen.headers, theirs.sha),
      await art(revoked.headers, mine.sha),
    ];
    const bodies = await Promise.all(
      misses.map(async (res) => {
        expect(res.status).toBe(404);
        return (await res.text()).replace(/"requestId":"[^"]*"/, '');
      }),
    );
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toContain('IMAGE_NOT_FOUND');
  });

  it('a template that is no longer active serves nothing', async () => {
    const { id, sha } = await templateWithLogo(5);
    await run(kit.env.DB, "UPDATE templates SET status = 'archived' WHERE id = ?", [id]);
    const screen = await kit.scanner({ deviceRole: 'customer' });
    expect((await art(screen.headers, sha)).status).toBe(404);
  });

  it('a test-mode device of the same org reads the org templates, which have no mode', async () => {
    const { sha } = await templateWithLogo(6);
    const test = await kit.scanner({ deviceRole: 'customer', mode: 'test' });
    expect((await art(test.headers, sha)).status).toBe(200);
  });
});
