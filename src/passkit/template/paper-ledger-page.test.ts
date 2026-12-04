import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDesign } from '../../worker/modules/print-designs/catalogue.ts';
import { incompleteScene } from '../../worker/modules/prints/pdf-spec-refuse.ts';
import { layoutPage } from '../print/frames.ts';
import { PrintDesignSchema } from '../print/schema.ts';
import { resolvePaper } from './paper.ts';
import { blockIssues } from './paper-block-issues.ts';
import { designSlots } from './paper-design-slots.ts';

const pages: number[] = [];
const sheets: number[] = [];

vi.mock('../print/frames.ts', async (orig) => {
  const m = await orig<typeof import('../print/frames.ts')>();
  return {
    ...m,
    placeSlots: (...a: Parameters<typeof m.placeSlots>) => {
      pages.push(a[1].h);
      if (a[1].w > a[1].h) sheets.push(a[1].w);
      return m.placeSlots(...a);
    },
  };
});

const slot = (id: string, box: object) => ({
  id,
  type: 'code',
  symbology: 'qr',
  box,
});
const ledger = PrintDesignSchema.parse({
  id: 'ledger-page',
  name: 'Ledger page',
  fits: { kinds: ['admission'] },
  formats: {
    page: {
      front: { slots: [slot('a', { l: 10, t: 10, w: 20, h: 20 })] },
      sizes: {
        ledger: {
          slots: [
            slot('a', { l: 10, t: 270, w: 20, h: 5 }),
            slot('b', { l: 10, b: 30, w: 20, h: 5 }),
          ],
        },
      },
    },
  },
});
const tabloid = layoutPage('tabloid').h;

describe('Ledger frames are placed on the Tabloid page', () => {
  beforeEach(() => {
    pages.length = 0;
    sheets.length = 0;
  });

  it('designSlots', () => {
    designSlots(
      resolvePaper({ schema: 1, size: 'ledger', barcode: 'qr', design: ledger.id }),
      'admission',
      [ledger],
    );
    expect(pages.length).toBeGreaterThan(0);
    expect(new Set(pages)).toEqual(new Set([tabloid]));
  });

  it('blockIssues', () => {
    const check = {
      extras: { blocks: { regions: {} } },
      size: 'ledger',
      error: vi.fn(),
      warn: vi.fn(),
    };
    blockIssues(check as never, ledger);
    expect(pages.length).toBeGreaterThan(0);
    // The landscape sheet is 431.8 mm wide; a Ledger frame never sits on it.
    expect(sheets).not.toContain(layoutPage('ledger').h);
  });

  it('incompleteScene', () => {
    incompleteScene(
      { pages: [], blanked: ['a'] } as never,
      ledger,
      resolvePaper({ schema: 1, size: 'ledger', barcode: 'qr' }),
    );
    expect(pages.length).toBeGreaterThan(0);
    expect(new Set(pages)).toEqual(new Set([tabloid]));
  });

  it('getDesign orders slots by their place on the Tabloid page', () => {
    const ids = getDesign(ledger.id, 'ledger', [ledger]).slots.map((s) => s.id);
    expect(ids).toEqual(['a', 'b']);
  });
});
