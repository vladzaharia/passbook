import { describe, expect, it } from 'vitest';
import { EVENT_MANIFEST, EVENT_PASS } from '@/passkit/template/paper-fixtures.ts';
import { applyOp } from '@/shared/designer-ops/apply.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import { type Baseline, baselineStatus } from './baseline.ts';
import type { RegionList } from './schema.ts';

describe('blocks written by the designer paper-block ops', () => {
  const doc = (): DesignDoc => {
    const d: DesignDoc = {
      passJson: structuredClone(EVENT_PASS) as unknown as DesignDoc['passJson'],
      manifest: structuredClone(EVENT_MANIFEST) as unknown as DesignDoc['manifest'],
      assets: [],
    };
    d.manifest.paper = { schema: 1, size: 'cr80', barcode: 'qr', ink: 'mono' };
    return d;
  };
  const added = applyOp(doc(), {
    op: 'paper-block-add',
    region: 'info',
    block: { kind: 'note', text: 'Doors at 7.' },
  });
  const stored = (added.manifest.paper as { blocks: { regions: Record<string, RegionList> } })
    .blocks.regions.info as RegionList;

  it('carry neither base nor fromHash, and are read by the legacy rule', () => {
    expect(stored.base).toBeUndefined();
    expect(stored.blocks.every((b) => !('fromHash' in b))).toBe(true);
    const baseline: Baseline = [];
    expect(baselineStatus(baseline, stored).state).toBe('current');
  });
});
