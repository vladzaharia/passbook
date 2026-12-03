import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fixtures, makeEnv, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { PrintDesignSchema } from '../../../passkit/print/schema.ts';
import { ManualClock } from '../../platform/clock.ts';
import type { AppEnv } from '../../platform/env.ts';
import { basicPackage, zipOf } from './package/fixtures.ts';
import { getImport } from './repo.ts';
import { importZip } from './testing.ts';

const registry = vi.hoisted(() => [] as PrintDesign[]);
vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: registry,
}));
registry.push(
  PrintDesignSchema.parse({
    id: 'slot-card',
    name: 'slot-card',
    fits: { kinds: ['admission', 'membership', 'coupon', 'badge'] },
    formats: {
      'card-landscape': {
        front: {
          slots: [
            {
              id: 'title',
              type: 'text',
              bind: { role: 'title' },
              font: 'bold',
              size: [13, 8],
              colour: 'fg',
              box: { l: 4, t: 4, w: 40, h: 8 },
            },
            { id: 'code', type: 'code', symbology: 'qr', box: { r: 4, w: 34, b: 4, h: 34 } },
            { id: 'foot', type: 'meta', size: 6, box: { l: 4, b: 3, w: 40, h: 4 } },
            { id: 'bg', type: 'fill', role: 'bg', box: { l: 0, t: 0, w: 85, h: 54 } },
          ],
        },
      },
    },
  }),
);

let env: AppEnv;
let clock: ManualClock;
let orgId: string;

beforeAll(async () => {
  env = await makeEnv();
  clock = new ManualClock();
  const f = fixtures(env, clock);
  orgId = (await makeOrg(f)).id;
  await makeUser(f);
});

const manifestWith = (slot: string) =>
  JSON.stringify({
    schema: 1,
    name: `Slots ${slot}`,
    inputs: { type: 'object', properties: { name: { type: 'string' } } },
    sample: { name: 'Alex' },
    bindings: [{ to: { field: 'name' }, value: '{{name}}' }],
    display: { title: '{{name}}' },
    paper: {
      schema: 1,
      size: 'cr80',
      barcode: 'qr',
      design: 'slot-card',
      custom: { slots: { [slot]: { hide: true } } },
    },
  });

/** An uploaded package runs the import pipeline; its report names why a stored slot edit is refused. */
async function codesOf(slot: string) {
  const r = await importZip(env, clock, {
    orgId,
    zip: zipOf(basicPackage({ 'wallet.template.json': manifestWith(slot) })),
  });
  expect(r.result).toBeNull();
  return (await getImport(env.DB, r.p.uploadId))?.report?.issues.map((i) => i.code) ?? [];
}

describe('slot edits arriving in an uploaded or imported package', () => {
  it.each(['code', 'foot'])('refuses an edit of the locked slot %s', async (slot) => {
    expect(await codesOf(slot)).toContain('PAPER_SLOT_LOCKED');
  });

  it('refuses an edit of a decor slot', async () => {
    const codes = await codesOf('bg');
    expect(codes).toContain('PAPER_SLOT_DECOR');
    expect(codes).not.toContain('PAPER_SLOT_LOCKED');
  });

  it('accepts an edit of a content slot', async () => {
    const r = await importZip(env, clock, {
      orgId,
      zip: zipOf(basicPackage({ 'wallet.template.json': manifestWith('title') })),
    });
    expect(r.result).not.toBeNull();
  });
});
