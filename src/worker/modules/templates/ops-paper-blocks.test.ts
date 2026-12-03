/// <reference types="vite/client" />

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { PrintDesignSchema } from '../../../passkit/print/schema.ts';
import { type BlueprintKit, blueprintKit } from './blueprint-test-fixtures.ts';

const KINDS = ['admission', 'membership', 'coupon', 'badge'];
const note = (id: string, text: string) => ({ id, kind: 'note', text });
const designOf = (id: string, baseline: object[] | undefined, drawn: boolean): PrintDesign =>
  PrintDesignSchema.parse({
    id,
    name: id,
    fits: { kinds: KINDS },
    formats: {
      'card-landscape': {
        front: { slots: [] },
        back: {
          slots: drawn
            ? [
                {
                  id: 'r-details',
                  type: 'region',
                  region: 'details',
                  boxes: [{ l: 4, t: 4, w: 40, h: 30 }],
                  base: 8,
                  max: 10,
                },
              ]
            : [],
          ...(baseline ? { baseline: { details: baseline } } : {}),
        },
      },
    },
  });

const registry = vi.hoisted(() => [] as PrintDesign[]);
vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: registry,
}));
registry.push(
  designOf('blocks-a', [note('hello', 'Hello A')], true),
  designOf('blocks-b', [note('hello', 'Hello B'), note('extra', 'Extra B')], true),
  designOf('blocks-bare', undefined, false),
);

let kit: BlueprintKit;
let seq = 0;
beforeAll(async () => {
  kit = await blueprintKit();
});

const paper = (design: string) => ({ op: 'paper', patch: { size: 'cr80', design } });

async function fresh() {
  seq += 1;
  const res = await kit.post('/baked:starter-store-card/use', {
    orgId: kit.org.id,
    name: `Switch ${seq}`,
  });
  const body = (await res.json()) as { id: string; versions: { version: string }[] };
  return { id: body.id, base: body.versions[0]?.version ?? '' };
}
const send = (t: { id: string; base: string }, ops: unknown[]) =>
  kit.post(`/${t.id}/ops`, { baseVersion: t.base, ops });

type Region = { blocks: { id: string; text?: string; from?: string }[]; removed?: string[] };
async function saved(t: { id: string }, res: Response) {
  expect(res.status).toBe(200);
  const version = ((await res.json()) as { version: string }).version;
  const detail = (await (await kit.call(`/${t.id}/versions/${version}`)).json()) as {
    manifest: { paper: { design: string; blocks?: { regions: Record<string, Region> } } };
  };
  return { version, paper: detail.manifest.paper };
}

describe('switching the print design re-seats stored blocks', () => {
  it('untouched baseline copies follow the new design; own blocks stay', async () => {
    const t = await fresh();
    const first = await saved(
      t,
      await send(t, [
        paper('blocks-a'),
        {
          op: 'paper-block-add',
          region: 'details',
          block: { id: 'mine', kind: 'note', text: 'Mine' },
        },
      ]),
    );
    expect(first.paper.blocks?.regions.details?.blocks.map((b) => b.text)).toEqual([
      'Hello A',
      'Mine',
    ]);
    const second = await saved(
      { id: t.id },
      await send({ id: t.id, base: first.version }, [paper('blocks-b')]),
    );
    const list = second.paper.blocks?.regions.details?.blocks ?? [];
    expect(list.find((b) => b.from === 'hello')?.text).toBe('Hello B');
    expect(list.some((b) => b.id === 'mine')).toBe(true);
    expect(list.some((b) => b.from === 'extra')).toBe(true);
  });

  it('keeps a region the new design does not draw', async () => {
    const t = await fresh();
    const first = await saved(
      t,
      await send(t, [
        paper('blocks-a'),
        {
          op: 'paper-block-add',
          region: 'details',
          block: { id: 'mine', kind: 'note', text: 'Mine' },
        },
      ]),
    );
    const second = await saved(
      { id: t.id },
      await send({ id: t.id, base: first.version }, [paper('blocks-bare')]),
    );
    expect(second.paper.blocks?.regions.details?.blocks.some((b) => b.id === 'mine')).toBe(true);
  });
});

describe('block op errors keep their own codes', () => {
  it('answers BLOCK_NOT_FOUND for a block that is not there', async () => {
    const t = await fresh();
    const res = await send(t, [paper('blocks-a'), { op: 'paper-block-remove', id: 'nope' }]);
    expect(res.status).toBe(422);
    const body = JSON.stringify(await res.json());
    expect(body).toContain('BLOCK_NOT_FOUND');
    expect(body).not.toContain('OP_FAILED');
  });
});
