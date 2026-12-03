import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { ALTERNATE, EXTRAS, SIGNATURE } from '../../../passkit/print/layout-fixtures.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { PT } from '../prints/pdf-kit.ts';
import { pdfKit as buildPdfKit } from '../prints/pdf-test-fixtures.ts';

// The generated registry ships empty: the fixture designs are injected.
const registry = vi.hoisted(() => [] as PrintDesign[]);
vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: registry,
}));
registry.push(SIGNATURE, ALTERNATE);

let shared: ReturnType<typeof buildPdfKit> | undefined;
const pdfKit = () => {
  shared ??= buildPdfKit();
  return shared;
};

const base = (orgId: string) => `/orgs/${orgId}/print-designs`;
const list = '?kind=admission&size=cr80&blueprint=fixture-blueprint';

describe('print design catalogue access', () => {
  it('is for whoever may print passes for the org', async () => {
    const { kit } = await pdfKit();
    const url = `${base(kit.org.id)}${list}`;
    const ask = (headers?: Record<string, string>) =>
      kit.api(url, headers ? { headers } : undefined);
    expect((await ask()).status).toBe(401);
    expect((await ask(kit.auth.admin())).status).toBe(200);
    expect((await ask(kit.auth.user())).status).toBe(403);
    const key = await kit.auth.apiKey({ orgId: kit.org.id, scopes: ['passes:write'] });
    expect((await ask(key)).status).toBe(200);
    const readKey = await kit.auth.apiKey({ orgId: kit.org.id, scopes: ['passes:read'] });
    expect((await ask(readKey)).status).toBe(403);
    const other = await kit.auth.apiKey({
      orgId: (await makeOrg(kit.fx)).id,
      scopes: ['passes:write'],
    });
    expect((await ask(other)).status).toBe(403);
    for (const [path, init] of [
      [`${base(kit.org.id)}/${SIGNATURE.id}`, {}],
      [
        `${base(kit.org.id)}/preview`,
        {
          method: 'POST',
          body: JSON.stringify({ design: SIGNATURE.id, size: 'cr80' }),
        },
      ],
    ] as const) {
      expect(
        (
          await kit.api(path, {
            ...init,
            headers: { ...readKey, 'content-type': 'application/json' },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await kit.api(path, {
            ...init,
            headers: { ...other, 'content-type': 'application/json' },
          })
        ).status,
      ).toBe(403);
    }
  });
});

describe('print design list', () => {
  it('returns the signature design of the blueprint', async () => {
    const { kit } = await pdfKit();
    const res = await kit.api(`${base(kit.org.id)}${list}`, { headers: kit.auth.admin() });
    const body = (await res.json()) as {
      designs: { id: string; signature: boolean }[];
      total: number;
    };
    expect(body.designs.map((d) => d.id)).toEqual([SIGNATURE.id]);
    expect(body.designs[0]?.signature).toBe(true);
    expect(body.total).toBe(1);
  });

  it('leaves out a design that needs more than the template has', async () => {
    const { kit } = await pdfKit();
    const ask = async (q: string) =>
      (
        (await (
          await kit.api(`${base(kit.org.id)}?kind=membership&size=cr80${q}`, {
            headers: kit.auth.admin(),
          })
        ).json()) as { designs: { id: string }[] }
      ).designs.map((d) => d.id);
    expect(await ask('')).toEqual([]);
    expect(await ask('&has=photo')).toEqual([ALTERNATE.id]);
  });

  it('refuses an unknown kind, size or need', async () => {
    const { kit } = await pdfKit();
    for (const q of ['', '?kind=x&size=cr80', '?kind=admission&size=a0', `${list}&has=nope`])
      expect((await kit.api(`${base(kit.org.id)}${q}`, { headers: kit.auth.admin() })).status).toBe(
        422,
      );
  });
});

describe('print design get', () => {
  it('returns one design, with its slots at a size', async () => {
    const { kit } = await pdfKit();
    const res = await kit.api(`${base(kit.org.id)}/${SIGNATURE.id}?size=cr80`, {
      headers: kit.auth.admin(),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; slots: { id: string; face: string }[] };
    expect(body.id).toBe(SIGNATURE.id);
    expect(body.slots.length).toBeGreaterThan(0);
    const bare = (await (
      await kit.api(`${base(kit.org.id)}/${SIGNATURE.id}`, { headers: kit.auth.admin() })
    ).json()) as { slots: unknown[] };
    expect(bare.slots).toEqual([]);
  });

  it('sends the baseline blocks of each region', async () => {
    const { kit } = await pdfKit();
    registry.push(EXTRAS);
    const res = await kit
      .api(`${base(kit.org.id)}/${EXTRAS.id}?size=cr80`, { headers: kit.auth.admin() })
      .finally(() => registry.pop());
    const body = (await res.json()) as { baseline: Record<string, { id: string }[]> };
    expect(body.baseline.details?.map((b) => b.id)).toEqual(['rule', 'sect', 'note']);
    const bare = await kit.api(`${base(kit.org.id)}/${SIGNATURE.id}`, {
      headers: kit.auth.admin(),
    });
    expect(((await bare.json()) as { baseline: unknown }).baseline).toEqual({});
  });

  it('is a 404 for an unknown design', async () => {
    const { kit } = await pdfKit();
    const res = await kit.api(`${base(kit.org.id)}/no-such-design`, { headers: kit.auth.admin() });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe('PRINT_DESIGN_NOT_FOUND');
  });
});

describe('print design preview', () => {
  const post = async (body: unknown) => {
    const { kit } = await pdfKit();
    return kit.api(`${base(kit.org.id)}/preview`, {
      method: 'POST',
      headers: { ...kit.auth.admin(), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  };

  it('draws a card as a PDF, front then back', async () => {
    const res = await post({ design: SIGNATURE.id, size: 'cr80' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    const doc = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
    expect(doc.getPageCount()).toBe(2);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeCloseTo(85.6 * PT, 0);
    expect(height).toBeCloseTo(54 * PT, 0);
  });

  it('draws one face when asked', async () => {
    const res = await post({ design: SIGNATURE.id, size: 'cr80', face: 'front' });
    const doc = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
    expect(doc.getPageCount()).toBe(1);
  });

  it('is a 404 for an unknown design and a 422 for a size, face or key it lacks', async () => {
    expect((await post({ design: 'no-such-design', size: 'cr80' })).status).toBe(404);
    expect((await post({ design: SIGNATURE.id, size: 'cr80p' })).status).toBe(422);
    expect(
      (await post({ design: SIGNATURE.id, size: 'cr80', faces: 'front', face: 'back' })).status,
    ).toBe(422);
    expect((await post({ design: SIGNATURE.id, size: 'cr80', extra: 1 })).status).toBe(422);
  });
});

describe('print design region rules', () => {
  it("sends each region's allowed kinds and cap on the printed face", async () => {
    const { kit } = await pdfKit();
    registry.push(EXTRAS);
    const res = await kit
      .api(`${base(kit.org.id)}/${EXTRAS.id}?size=cr80`, { headers: kit.auth.admin() })
      .finally(() => registry.pop());
    const body = (await res.json()) as {
      regionRules: Record<string, { allow: string[]; cap: number }>;
      regionFaces: Record<string, string>;
    };
    const details = body.regionRules.details;
    expect(details?.cap).toBe(8);
    expect(details?.allow).toContain('note');
    expect(details?.allow).toContain('code');
    expect(Object.keys(body.regionRules)).toEqual(Object.keys(body.regionFaces));
  });
});
