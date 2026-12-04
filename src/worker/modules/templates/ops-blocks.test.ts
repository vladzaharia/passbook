/// <reference types="vite/client" />

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EXTRAS } from '../../../passkit/print/layout-fixtures.ts';
import { type PrintDesign, PrintDesignSchema } from '../../../passkit/print/schema.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '../../../passkit/template/paper-fixtures.ts';
import type { DesignDoc } from '../../../shared/designer-ops/doc.ts';
import type { Op } from '../../../shared/designer-ops/types.ts';
import { type BlueprintKit, blueprintKit } from './blueprint-test-fixtures.ts';
import { applyAll } from './ops-service.ts';

const registry = vi.hoisted(() => [] as PrintDesign[]);
vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: registry,
}));
registry.push(
  PrintDesignSchema.parse({
    ...EXTRAS,
    fits: { kinds: ['admission', 'membership', 'coupon', 'badge'] },
  }),
);

let kit: BlueprintKit;
let seq = 0;
beforeAll(async () => {
  kit = await blueprintKit();
});

const paper = (design: string) => ({ op: 'paper', patch: { size: 'cr80', barcode: 'qr', design } });
const add = (text: string) => ({
  op: 'paper-block-add',
  region: 'details',
  block: { kind: 'note', text },
});

async function fresh() {
  seq += 1;
  const res = await kit.post('/baked:starter-store-card/use', {
    orgId: kit.org.id,
    name: `Blocks ${seq}`,
  });
  const body = (await res.json()) as { id: string; versions: { version: string }[] };
  return { id: body.id, base: body.versions[0]?.version ?? '' };
}
const send = (t: { id: string; base: string }, ops: unknown[]) =>
  kit.post(`/${t.id}/ops`, { baseVersion: t.base, ops, dryRun: true });
const body = async (res: Response) => JSON.stringify(await res.json());

/** The baseline's `sect` block binds `fields.section`, so the pass must have that field. */
const withSection = () => {
  const pass = structuredClone(EVENT_PASS) as unknown as {
    eventTicket: { auxiliaryFields: unknown[] };
  };
  pass.eventTicket.auxiliaryFields.push({ key: 'section', label: 'Section', value: 'B' });
  return pass as unknown as DesignDoc['passJson'];
};

const doc = (): DesignDoc => ({
  passJson: withSection(),
  manifest: {
    ...structuredClone(EVENT_MANIFEST),
    paper: { schema: 1, size: 'cr80', barcode: 'qr', design: 'fixture-every' },
  } as unknown as DesignDoc['manifest'],
  assets: [],
});
const ids = (d: DesignDoc) =>
  (
    d.manifest.paper as { blocks?: { regions: { details?: { blocks: { id: string }[] } } } }
  ).blocks?.regions.details?.blocks.map((b) => b.id);

describe('block ops apply with the design baseline', () => {
  it('leaves a baseline block out when the pass has no field for it', () => {
    const bare = doc();
    bare.passJson = structuredClone(EVENT_PASS) as unknown as DesignDoc['passJson'];
    expect(ids(applyAll(bare, [add('Hello.') as Op]))).toEqual(['rule', 'note', 'note-1']);
  });

  it('keeps the baseline blocks when an add starts an empty region', () => {
    expect(ids(applyAll(doc(), [add('Hello.') as Op]))).toEqual(['rule', 'sect', 'note', 'note-1']);
  });

  it('removes, edits and nudges a baseline block', () => {
    const ops = [
      { op: 'paper-block-remove', id: 'rule' },
      { op: 'paper-block-set', id: 'note', patch: { text: 'Changed.' } },
      { op: 'paper-block-nudge', id: 'note', delta: -1 },
    ] as Op[];
    expect(ids(applyAll(doc(), ops))).toEqual(['note', 'sect']);
  });

  it('fails on an unknown design and on a paper with none', () => {
    const unknown = doc();
    (unknown.manifest.paper as { design: string }).design = 'nope';
    expect(() => applyAll(unknown, [add('x') as Op])).toThrow(
      expect.objectContaining({ code: 'PRINT_DESIGN_NOT_FOUND' }),
    );
    const bare = doc();
    delete (bare.manifest.paper as { design?: string }).design;
    expect(() => applyAll(bare, [add('x') as Op])).toThrow(
      expect.objectContaining({ code: 'PRINT_DESIGN_REQUIRED' }),
    );
  });
});

describe('block ops through POST /templates/{id}/ops', () => {
  it('saves an add and a remove on the design', async () => {
    const t = await fresh();
    const res = await send(t, [
      paper('fixture-every'),
      add('Hello.'),
      { op: 'paper-block-remove', id: 'rule' },
    ]);
    expect(res.status).toBe(200);
  });

  it('fails cleanly on an unknown design and on a paper with none', async () => {
    const t = await fresh();
    const unknown = await send(t, [paper('nope'), add('x')]);
    expect(unknown.status).toBe(404);
    expect(await body(unknown)).toContain('PRINT_DESIGN_NOT_FOUND');
    const bare = await send(t, [add('x')]);
    expect(bare.status).toBe(422);
    expect(await body(bare)).toContain('PRINT_DESIGN_REQUIRED');
  });
});
