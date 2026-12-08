import { describe, expect, it } from 'vitest';
import { checkDesign } from './check.ts';
import { layoutPage } from './frames.ts';
import { layoutFaces, layoutScene } from './layout.ts';
import { designOf, run } from './layout-data-fixtures.ts';
import { CODE, inputFor, PARTS } from './layout-fixtures.ts';
import { ROLES } from './roles.ts';
import { sampleContent } from './sample-content.ts';
import { type PrintDesign, type PrintDesignInput, PrintDesignSchema } from './schema.ts';

const ground = { id: 'bg', type: 'fill', role: 'paper', box: { l: 0, t: 0, r: 0, b: 0 } };

function page(ledger: object[]): PrintDesign {
  const letter = [
    ground,
    { id: 'code', type: 'code', symbology: 'qr', box: { l: 20, t: 20, w: 55, h: 55 } },
  ];
  return PrintDesignSchema.parse({
    id: 'test-ledger',
    name: 'Ledger',
    fits: { kinds: ['admission'] },
    formats: { page: { front: { slots: letter }, sizes: { ledger: { slots: ledger } } } },
  } as PrintDesignInput);
}

const typed = (box: object) => ({ id: 's', type: 'typed', lines: 2, size: 10, box });

const issues = (d: PrintDesign) =>
  checkDesign(d, { motifs: new Set(), parts: PARTS })
    .filter((i) => !i.code.startsWith('PRINT_REGION_'))
    .map((i) => `${i.code} ${i.at}`);

describe('Ledger sheet', () => {
  it('places a frame on the Tabloid page, the page the layout turns', () => {
    expect(layoutPage('ledger')).toEqual(layoutPage('tabloid'));
    expect(layoutPage('letter')).not.toEqual(layoutPage('tabloid'));
  });

  it('checks a Ledger frame against the same page the layout draws it on', () => {
    // 350 mm down is on the Tabloid page (431.8 mm tall) and off the landscape sheet (279.4 mm).
    const code = {
      id: 'code',
      type: 'code',
      symbology: 'qr',
      box: { l: 20, t: 350, w: 55, h: 55 },
    };
    expect(issues(page([ground, code]))).toEqual([]);
    const laid = layoutFaces(
      inputFor(page([ground, code]), 'ledger', {
        code: { value: CODE, draw: () => ({ drawing: 'qr', modules: 25 }) },
      }),
    );
    expect(laid.faces[0]?.page.hMm).toBeCloseTo(279.4);
  });

  it('still refuses a Ledger frame that leaves the Tabloid page', () => {
    const code = {
      id: 'code',
      type: 'code',
      symbology: 'qr',
      box: { l: 20, t: 400, w: 55, h: 55 },
    };
    expect(issues(page([ground, code])).join()).toContain('PRINT_CODE_MARGIN');
  });
});

describe('typed code on paper', () => {
  const words = (items: ReturnType<typeof run>['items']) =>
    items.flatMap((i) =>
      i.type === 'text' && i.runs[0]?.face.startsWith('JetBrains') ? [Math.round(i.baseline)] : [],
    );

  it('sets two groups of four side by side in a 42.2 mm box on a half sheet', () => {
    const r = run(
      { type: 'typed', lines: 2, size: 10, box: { l: 10, t: 10, w: 42.21, h: 13 } },
      {},
      'half-letter',
    );
    expect(new Set(words(r.items)).size).toBe(1);
    expect(r.scene.fit ?? []).toEqual([]);
  });

  it('accepts that box in the design check', () => {
    const d = designOf([
      { id: 'code', type: 'code', symbology: 'qr', box: { l: 10, t: 30, w: 45, h: 45 } },
      { id: 'typed', type: 'typed', lines: 2, size: 10, box: { l: 10, t: 10, w: 42.21, h: 13 } },
    ]);
    expect(issues(d).filter((i) => i.startsWith('PRINT_TYPED') && i.includes('half'))).toEqual([]);
  });

  it('stacks the two groups only when the width needs it, and reports it', () => {
    const r = run(
      { type: 'typed', lines: 2, size: 10, box: { l: 10, t: 10, w: 14, h: 22 } },
      {},
      'half-letter',
    );
    expect(new Set(words(r.items)).size).toBe(2);
    expect(r.scene.fit?.some((e) => e.block === 'typed' && e.rows === 2)).toBe(true);
  });
});

describe('typed code fit event', () => {
  it('is not reported for a card using its 2 x 4 portrait column', () => {
    const d = PrintDesignSchema.parse({
      id: 'typed-portrait',
      name: 'Typed portrait',
      fits: { kinds: ['admission'] },
      formats: {
        'card-portrait': {
          front: { slots: [typed({ l: 10, t: 10, w: 22, h: 40 })] },
          back: { slots: [] },
          solo: { slots: [typed({ l: 10, t: 10, w: 22, h: 40 })] },
        },
      },
    });
    const r = layoutScene(inputFor(d, 'cr80p', { faces: 'front' }));
    expect(r.fit?.some((e) => e.block === 'typed') ?? false).toBe(false);
  });
});

describe('sample content', () => {
  it('gives paper a ticket wording and card the card wording', () => {
    expect(sampleContent().roles.terms).toContain('card');
    expect(String(sampleContent('paper').roles.terms)).not.toMatch(/card/i);
  });

  it('gives each list role its own entries and no text role the bare placeholder', () => {
    const c = sampleContent('paper');
    const lists = Object.entries(ROLES)
      .filter(([, k]) => k === 'list')
      .map(([r]) => JSON.stringify(c.roles[r]));
    expect(new Set(lists).size).toBe(lists.length);
    for (const [role, kind] of Object.entries(ROLES))
      if (kind === 'text') expect(c.roles[role], role).not.toBe('Sample');
  });
});
