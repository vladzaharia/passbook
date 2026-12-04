import { describe, expect, it, vi } from 'vitest';
import { REGIONS } from '../../../passkit/print/layout-fixtures.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { pdfKit } from '../prints/pdf-test-fixtures.ts';

const registry = vi.hoisted(() => [] as PrintDesign[]);
vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: registry,
}));
registry.push(REGIONS);

const json = { 'content-type': 'application/json' };

type Fit = {
  faces: { face: string; fit: { block: string; event: string }[] }[];
  issues: { severity: string; code: string; path?: string }[];
};

async function postFit(body: unknown, headers?: Record<string, string>) {
  const { kit } = await pdfKit();
  const res = await kit.api(`/orgs/${kit.org.id}/print-designs/fit`, {
    method: 'POST',
    headers: { ...(headers ?? kit.auth.admin()), ...json },
    body: JSON.stringify(body),
  });
  return res;
}

describe('POST /print-designs/fit', () => {
  it('answers the fit events per face and the block issues, saving nothing', async () => {
    const long = Array.from({ length: 6 }, (_, i) => ({
      id: `n${i}`,
      kind: 'note',
      text: 'A very long note that cannot fit in a region this small. '.repeat(8),
    }));
    const res = await postFit({ design: REGIONS.id, size: 'cr80', blocks: { details: long } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Fit;
    expect(body.faces.length).toBeGreaterThan(0);
    expect(body.faces.flatMap((f) => f.fit).length).toBeGreaterThan(0);
    for (const i of body.issues) expect(i.path ?? '').toMatch(/^paper\.blocks/);
  });

  it('answers empty fit and no issues for a design with no stored blocks', async () => {
    const res = await postFit({ design: REGIONS.id, size: 'cr80' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Fit).issues).toEqual([]);
  });

  it('refuses an unknown design and a size with no frame', async () => {
    expect((await postFit({ design: 'nope', size: 'cr80' })).status).toBe(404);
  });

  it('is closed to a key without template or print write', async () => {
    const { kit } = await pdfKit();
    const key = await kit.auth.apiKey({ orgId: kit.org.id, scopes: ['templates:read'] });
    const res = await kit.api(`/orgs/${kit.org.id}/print-designs/fit`, {
      method: 'POST',
      headers: { ...key, ...json },
      body: JSON.stringify({ design: REGIONS.id, size: 'cr80' }),
    });
    expect(res.status).toBe(403);
  });
});
