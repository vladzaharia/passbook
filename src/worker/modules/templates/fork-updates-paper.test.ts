/// <reference types="vite/client" />

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { PrintDesignSchema } from '../../../passkit/print/schema.ts';
import { type ForkKit, forkKit } from './fork-updates-test-fixtures.ts';

const slot = (id: string, extra: Record<string, unknown>) => ({ id, ...extra });
const bg = slot('bg', { type: 'fill', role: 'bg', bleed: true, box: { l: 0, t: 0, r: 0, b: 0 } });
const title = slot('title', {
  type: 'text',
  bind: { role: 'title' },
  font: 'bold',
  size: [13, 8],
  colour: 'fg',
  box: { l: 4, t: 4, w: 40, h: 8 },
});
const code = slot('code', { type: 'code', symbology: 'qr', box: { r: 4, w: 34, b: 4, h: 34 } });
const designOf = (slots: unknown[]): PrintDesign =>
  PrintDesignSchema.parse({
    id: 'test-card',
    name: 'Test',
    fits: {
      kinds: [
        'admission',
        'membership',
        'permit',
        'coupon',
        'pickup',
        'journey',
        'booking',
        'stay',
        'badge',
        'credential',
      ],
    },
    formats: { 'card-landscape': { front: { slots }, back: { slots: [] } } },
  });

// The generated registry ships empty: one design is injected, and a test can revise it in place.
const registry = vi.hoisted(() => [] as PrintDesign[]);
vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: registry,
}));

let k: ForkKit;
beforeAll(async () => {
  k = await forkKit();
});

const paper = { schema: 1, size: 'cr80', barcode: 'qr', design: 'test-card' };

describe('a merged print design', () => {
  it('keeps a slot edit the design revised away: invalid, never applied', async () => {
    registry.splice(0, registry.length, designOf([bg, title, code]));
    await k.publish('paper-bad', { paper });
    const id = await k.fork('paper-bad', 'Copy of paper-bad');
    await k.edit(id, (d) => ({
      ...d,
      manifest: {
        ...d.manifest,
        paper: { ...paper, custom: { slots: { title: { text: 'Hi' } } } },
      },
    }));
    const before = (await k.versions(id)).length;
    registry.splice(0, registry.length, designOf([bg, code]));
    await k.publish('paper-bad', { paper, tier: 'Level' });
    await k.tick();
    const [row] = await k.updates(id);
    expect(row).toMatchObject({ status: 'invalid', merged_version: null });
    expect(JSON.parse(row?.conflicts ?? '[]')).toEqual([
      expect.objectContaining({ kind: 'invalid', path: ['paper.custom.slots.title'] }),
    ]);
    expect(await k.versions(id)).toHaveLength(before);
  });

  it('with the slot still there merges clean', async () => {
    registry.splice(0, registry.length, designOf([bg, title, code]));
    await k.publish('paper-ok', { paper });
    const id = await k.fork('paper-ok', 'Copy of paper-ok');
    await k.edit(id, (d) => ({
      ...d,
      manifest: {
        ...d.manifest,
        paper: { ...paper, custom: { slots: { title: { text: 'Hi' } } } },
      },
    }));
    await k.publish('paper-ok', { paper, tier: 'Level' });
    await k.tick();
    const [row] = await k.updates(id);
    expect(row).toMatchObject({ status: 'clean' });
  });
});
