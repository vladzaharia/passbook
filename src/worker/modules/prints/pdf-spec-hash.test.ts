import { describe, expect, it } from 'vitest';
import { facesOf } from '../../../passkit/print/frames.ts';
import { PARTS, REGIONS } from '../../../passkit/print/layout-fixtures.ts';
import type { PrintDesign, PrintPart } from '../../../passkit/print/schema.ts';
import { designHash } from './pdf-spec.ts';

/** The fixture design with one front frame that uses the code tile part. */
const WITH_PART = (() => {
  const d = structuredClone(REGIONS);
  for (const { frame } of facesOf(d))
    frame.parts = [{ part: 'code-tile', box: { l: 0, t: 0, r: 0, b: 0 } }];
  return d;
})();

describe('designHash', () => {
  it('is stable for the same design and parts', async () => {
    expect(await designHash(REGIONS, PARTS)).toBe(await designHash(REGIONS, PARTS));
  });
  it('changes when a part the design uses changes', async () => {
    const part = PARTS.get('code-tile') as PrintPart;
    const edited = new Map<string, PrintPart>(PARTS).set('code-tile', {
      ...part,
      aliases: [...part.aliases, 'edited'],
    });
    expect(await designHash(WITH_PART, edited)).not.toBe(await designHash(WITH_PART, PARTS));
  });
  it('ignores a part the design does not use', async () => {
    const more = new Map<string, PrintPart>(PARTS);
    more.set('unused-part', { id: 'unused-part', aliases: [], slots: [] } as unknown as PrintPart);
    expect(await designHash(REGIONS, more)).toBe(await designHash(REGIONS, PARTS));
  });
});
