/// <reference types="vite/client" />

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { PrintDesignSchema } from '../../../passkit/print/schema.ts';
import { type BlueprintKit, blueprintKit } from './blueprint-test-fixtures.ts';

const KINDS = ['admission', 'membership', 'coupon', 'badge'];
const box = { l: 4, t: 4, w: 40, h: 8 };
const text = (id: string) => ({
  id,
  type: 'text',
  bind: { role: 'title' },
  font: 'bold',
  size: [13, 8],
  colour: 'fg',
  box,
});
const code = { id: 'code', type: 'code', symbology: 'qr', box: { r: 4, w: 34, b: 4, h: 34 } };
const typed = { id: 'typed', type: 'typed', lines: 1, size: 8, box: { r: 4, w: 30, b: 4, h: 10 } };
const designOf = (id: string, ids: string[], back: boolean): PrintDesign =>
  PrintDesignSchema.parse({
    id,
    name: id,
    fits: { kinds: KINDS },
    formats: {
      'card-landscape': {
        front: { slots: [...ids.map(text), code, typed] },
        ...(back ? { back: { slots: [] } } : {}),
      },
    },
  });

const many = Array.from({ length: 17 }, (_, i) => `s${i}`);
const registry = vi.hoisted(() => [] as PrintDesign[]);
vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: registry,
}));
registry.push(designOf('wide-card', many, true), designOf('slim-card', ['s1'], false));

let kit: BlueprintKit;
let seq = 0;
beforeAll(async () => {
  kit = await blueprintKit();
});

const paper = (design: string) => ({
  op: 'paper',
  patch: { size: 'cr80', barcode: 'qr', design },
});
const slot = (id: string, edit: unknown) => ({ op: 'paper-slot', slot: id, edit });

async function fresh() {
  seq += 1;
  const res = await kit.post('/baked:starter-store-card/use', {
    orgId: kit.org.id,
    name: `Paper ${seq}`,
  });
  const body = (await res.json()) as { id: string; versions: { version: string }[] };
  return { id: body.id, base: body.versions[0]?.version ?? '' };
}
const send = (t: { id: string; base: string }, ops: unknown[]) =>
  kit.post(`/${t.id}/ops`, { baseVersion: t.base, ops });

/** The save refuses with VERSION_INVALID; the report names why. */
async function refused(res: Response, code: string) {
  await expectProblem(res, 422, 'VERSION_INVALID');
  expect(JSON.stringify(await res.json())).toContain(code);
}

describe('paper-slot and paper-back through POST /templates/{id}/ops', () => {
  it('saves a valid slot edit and back block', async () => {
    const t = await fresh();
    const res = await send(t, [
      paper('wide-card'),
      slot('s0', { text: 'Hello' }),
      { op: 'paper-back', blocks: [{ title: 'Terms', text: 'No refunds.' }] },
    ]);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { saved: boolean }).saved).toBe(true);
  });

  it('refuses an edit of the code and of the typed copy', async () => {
    for (const id of ['code', 'typed']) {
      const t = await fresh();
      await refused(
        await send(t, [paper('wide-card'), slot(id, { hide: true })]),
        'PAPER_SLOT_LOCKED',
      );
    }
  });

  it('refuses a 17th slot edit', async () => {
    const t = await fresh();
    const ops = [paper('wide-card'), ...many.map((id) => slot(id, { text: 'x' }))];
    await refused(await send(t, ops), 'PAPER_SLOT');
  });

  it('refuses a paper block over 16 KB', async () => {
    const t = await fresh();
    const long = 'x'.repeat(500);
    // Slot text stops at 500 characters, so the slots carry 1000-character expressions to pass the cap.
    const wide = `"${'x'.repeat(998)}"`;
    const ops = [
      paper('wide-card'),
      ...many.slice(0, 16).map((id) => slot(id, { expr: wide })),
      { op: 'paper-back', blocks: Array.from({ length: 6 }, () => ({ text: long })) },
    ];
    await refused(await send(t, ops), 'PAPER_TOO_LARGE');
  });

  it('refuses a binding to the scan code', async () => {
    const t = await fresh();
    await refused(
      await send(t, [paper('wide-card'), slot('s0', { text: 'pass.scanCode' })]),
      'PAPER_SCAN_CODE',
    );
  });
});

describe('paper op that changes the design', () => {
  it('drops the slot edits and back blocks the new design does not offer, keeps the rest', async () => {
    const t = await fresh();
    const first = await send(t, [
      paper('wide-card'),
      slot('s0', { text: 'Gone' }),
      slot('s1', { text: 'Kept' }),
      { op: 'paper-back', blocks: [{ text: 'No refunds.' }] },
    ]);
    expect(first.status).toBe(200);
    const saved = (await first.json()) as { version: string };
    const second = await send({ id: t.id, base: saved.version }, [paper('slim-card')]);
    expect(second.status).toBe(200);
    const version = ((await second.json()) as { version: string }).version;
    const detail = (await (await kit.call(`/${t.id}/versions/${version}`)).json()) as {
      manifest: { paper: { design: string; custom?: { slots?: object }; back?: unknown } };
    };
    expect(detail.manifest.paper.design).toBe('slim-card');
    expect(detail.manifest.paper.custom?.slots).toEqual({ s1: { text: 'Kept' } });
    expect(detail.manifest.paper).not.toHaveProperty('back');
  });

  it('leaves paper undefined for a null patch after a slot edit', async () => {
    const t = await fresh();
    const first = await send(t, [paper('wide-card'), slot('s0', { text: 'Gone' })]);
    expect(first.status).toBe(200);
    const saved = (await first.json()) as { version: string };
    const second = await send({ id: t.id, base: saved.version }, [{ op: 'paper', patch: null }]);
    expect(second.status).toBe(200);
    const version = ((await second.json()) as { version: string }).version;
    const detail = (await (await kit.call(`/${t.id}/versions/${version}`)).json()) as {
      manifest: { paper?: unknown };
    };
    expect(detail.manifest.paper).toBeUndefined();
  });
});
