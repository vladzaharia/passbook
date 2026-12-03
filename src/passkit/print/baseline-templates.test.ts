import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockIssues } from '../template/paper-block-issues.ts';
import type { PaperExtras } from '../template/paper-extras.ts';
import { BaselinePartSchema } from './baseline-parts.ts';
import { type BindScope, baselineForTemplate, passFieldKeys } from './blocks/bind.ts';
import { BLOCK_REGIONS, type Block, type BlockRegion } from './blocks/schema.ts';
import { facesOf } from './frames.ts';
import { layoutScene } from './layout.ts';
import { EXTRAS, inputFor, REGIONS } from './layout-fixtures.ts';
import type { PrintDesign } from './schema.ts';

const root = join(import.meta.dirname, '../../..');
const FAMILY: Record<string, string[]> = {
  admission: ['starter-event-ticket'],
  identity: ['starter-staff-badge', 'starter-credential'],
  membership: ['starter-store-card'],
  commerce: ['starter-coupon', 'starter-pack'],
  journeys: ['starter-booking', 'starter-hotel-stay'],
};
const part = (f: string) =>
  BaselinePartSchema.parse(
    JSON.parse(readFileSync(join(import.meta.dirname, 'parts', `baseline-${f}.json`), 'utf8')),
  );
function scopeOf(starter: string): BindScope {
  const dir = join(root, 'templates', starter);
  const passJson = JSON.parse(readFileSync(join(dir, 'pass.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(dir, 'wallet.template.json'), 'utf8'));
  const printed = manifest.paper?.fields;
  const known = passFieldKeys(passJson);
  return {
    printedFields: Array.isArray(printed) ? printed.length : 0,
    ...(known.size > 0 ? { knownFields: known } : {}),
  };
}
/** The save-time bind issues for these blocks, as `region.index`. */
function bindIssues(scope: BindScope, lists: Partial<Record<BlockRegion, Block[]>>): string[] {
  const got: string[] = [];
  blockIssues(
    {
      size: 'cr80',
      extras: {
        blocks: {
          regions: Object.fromEntries(Object.entries(lists).map(([r, blocks]) => [r, { blocks }])),
        },
      } as unknown as PaperExtras,
      error: (code, _m, path) => got.push(`${code}:${path}`),
      warn: () => undefined,
      fieldCarries: () => undefined,
      ...(scope.knownFields ? { knownFields: scope.knownFields } : {}),
      ...(scope.printedFields === undefined ? {} : { printedFields: scope.printedFields }),
    },
    EXTRAS,
  );
  return got.filter((g) => g.startsWith('PAPER_BLOCK_BIND'));
}
const filtered = (f: string, scope: BindScope) =>
  Object.fromEntries(
    BLOCK_REGIONS.flatMap((r) => {
      const list = part(f).regions[r];
      return list ? [[r, baselineForTemplate(list, scope)]] : [];
    }),
  ) as Partial<Record<BlockRegion, Block[]>>;

describe.each(Object.entries(FAMILY))('baseline-%s on its starters', (f, starters) => {
  it.each(starters)('%s: the filtered part raises no PAPER_BLOCK_BIND', (starter) => {
    const scope = scopeOf(starter);
    const lists = filtered(f, scope);
    expect(bindIssues(scope, lists)).toEqual([]);
    expect(Object.values(lists).flat().length).toBeGreaterThan(0);
  });

  it('keeps the keep blocks that the template can bind', () => {
    for (const starter of starters) {
      const kept = Object.values(filtered(f, scopeOf(starter)))
        .flat()
        .filter((b) => b.keep);
      expect(kept.length, starter).toBeGreaterThan(0);
    }
  });
});

describe('what the filter leaves out', () => {
  it('the unfiltered parts do raise on at least one starter', () => {
    const raised = Object.entries(FAMILY).flatMap(([f, starters]) =>
      starters.map((s) => bindIssues(scopeOf(s), part(f).regions as never).length),
    );
    expect(raised.some((n) => n > 0)).toBe(true);
  });

  it('an org-added block with a bad binding still raises', () => {
    const scope = scopeOf('starter-coupon');
    const bad: Block = { id: 'mine', kind: 'columns', source: 'fields' } as Block;
    expect(bindIssues(scope, { details: [bad] })).toEqual([
      'PAPER_BLOCK_BIND:paper.blocks.regions.details.blocks.0',
    ]);
  });

  it('is deterministic and order-preserving', () => {
    const scope = scopeOf('starter-coupon');
    const list = part('commerce').regions.details ?? [];
    const a = baselineForTemplate(list, scope);
    expect(baselineForTemplate(list, scope)).toEqual(a);
    expect(a.map((b) => b.id)).toEqual(
      list.map((b) => b.id).filter((id) => a.some((x) => x.id === id)),
    );
  });
});

describe('the draw path agrees with the filter', () => {
  it('draws a part for a template as it draws the filtered list', () => {
    const scope = scopeOf('starter-coupon');
    const withBaseline = (pick: (r: BlockRegion) => Block[]) => {
      const d = structuredClone(REGIONS) as PrintDesign;
      for (const { frame } of facesOf(d))
        frame.baseline = Object.fromEntries(BLOCK_REGIONS.map((r) => [r, pick(r)]));
      return d;
    };
    const whole = withBaseline((r) => part('commerce').regions[r] ?? []);
    const cut = withBaseline((r) => baselineForTemplate(part('commerce').regions[r] ?? [], scope));
    const draw = (d: PrintDesign, bind?: BindScope) =>
      JSON.stringify(layoutScene(inputFor(d, 'cr80', bind ? { bind } : {})).pages);
    expect(draw(whole, scope)).toBe(draw(cut, scope));
  });
});
