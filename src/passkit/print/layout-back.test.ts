/** The card back flow (02 1.6): blocks drop in the documented order when the back runs out of room. */
import { describe, expect, it } from 'vitest';
import { layoutFaces } from './layout.ts';
import { EVERY, inputFor } from './layout-fixtures.ts';
import type { SceneItem } from './scene.ts';
import { PrintDesignSchema } from './schema.ts';

const text = (id: string, role: string, h: number) => ({
  id,
  type: 'text',
  bind: { role },
  font: 'regular',
  size: [7, 7],
  colour: 'ink',
  lines: 3,
  box: { l: 6, t: 4, w: 48, h },
});

/** EVERY with a back whose stack holds the heading, the org blocks, the contact and the terms. */
function backDesign(stackH: number, orgH: number) {
  const card = EVERY.formats['card-landscape'];
  const slots = [
    { id: 'ground', type: 'fill', role: 'paper', box: { l: 0, t: 0, r: 0, b: 0 } },
    {
      id: 'column',
      type: 'stack',
      from: 'top',
      gap: 1,
      items: [
        { slot: 'heading' },
        { slot: 'org', drop: 4 },
        { slot: 'contact', drop: 5 },
        { slot: 'terms', drop: 6 },
      ],
      box: { l: 6, t: 4, w: 48, h: stackH },
    },
    text('heading', 'title', 5),
    { id: 'org', type: 'back', size: 6, box: { l: 6, t: 4, w: 48, h: orgH } },
    text('contact', 'contact', 5),
    text('terms', 'terms', 8),
  ];
  return PrintDesignSchema.parse({
    ...EVERY,
    formats: { 'card-landscape': { ...card, back: { slots } } },
  });
}

const BLOCKS = ['Parking is free after 6 pm.', 'Under 12s need an adult.', 'Bring photo ID.'];

function drawn(stackH: number, over: Record<string, string | string[]> = {}, orgH = 18) {
  const input = inputFor(backDesign(stackH, orgH), 'cr80');
  const roles = { ...input.content.roles, contact: '(408) 555-0134', back: BLOCKS, ...over };
  const back = layoutFaces({ ...input, content: { ...input.content, roles } }).faces.find(
    (f) => f.face === 'back',
  );
  const words = (items: SceneItem[]): string[] =>
    items.flatMap((i) =>
      i.type === 'text'
        ? [i.runs.map((r) => r.text).join('')]
        : i.type === 'group' || i.type === 'clip'
          ? words(i.items)
          : [],
    );
  const out = words(back?.page.items ?? []).join('|');
  return {
    heading: out.includes('Harbour Lights'),
    org: out.includes('Bring photo ID'),
    contact: out.includes('555-0134'),
    terms: out.includes('Valid for one entry'),
    out,
  };
}

describe('card back drop order', () => {
  it('keeps everything when there is room', () => {
    const d = drawn(40);
    expect([d.heading, d.org, d.contact, d.terms]).toEqual([true, true, true, true]);
  });

  it('drops terms, then contact, then the org blocks, never the heading', () => {
    const seen = [38, 28, 20, 16, 15, 14, 13, 12, 8].map((h) => drawn(h));
    const present = seen.map((d) => [d.org, d.contact, d.terms].filter(Boolean).length);
    expect(present).toEqual([...present].sort((a, b) => b - a));
    // Terms leave before the contact, the contact before the org blocks.
    const gone = (key: 'terms' | 'contact' | 'org') => seen.findIndex((d) => !d[key]);
    expect(gone('terms')).toBeGreaterThanOrEqual(0);
    expect(gone('terms')).toBeLessThanOrEqual(gone('contact') === -1 ? 99 : gone('contact'));
    expect(gone('contact') === -1 ? 99 : gone('contact')).toBeLessThanOrEqual(
      gone('org') === -1 ? 99 : gone('org'),
    );
    expect(seen.every((d) => d.heading)).toBe(true);
  });
});

describe('card back drop order, every height', () => {
  it('never keeps terms without contact, or contact without the org blocks', () => {
    for (let h = 8; h <= 40; h++) {
      const d = drawn(h);
      if (d.terms) expect(d.contact, `contact at ${h} mm`).toBe(true);
      if (d.contact) expect(d.org, `org at ${h} mm`).toBe(true);
    }
  });
});

describe('back blocks', () => {
  it('flow in order and drop the last block first', () => {
    const many = Array.from({ length: 6 }, (_, i) => `Block number ${i + 1} of the back.`);
    const roomy = drawn(40, { back: many }, 24).out;
    for (let i = 1; i <= 6; i++) expect(roomy).toContain(`Block number ${i}`);
    const tight = drawn(40, { back: many }, 18).out;
    expect(tight).toContain('Block number 1');
    expect(tight).toContain('Block number 5');
    expect(tight).not.toContain('Block number 6');
  });

  it('draws at most 6 blocks', () => {
    const eight = Array.from({ length: 8 }, (_, i) => `Item ${i + 1}.`);
    const out = drawn(60, { back: eight }, 40).out;
    expect(out).toContain('Item 6.');
    expect(out).not.toContain('Item 7.');
  });

  it('drops a block that names a credential and keeps the rest', () => {
    const out = drawn(40, { back: ['Fine.', 'Code SCAN-9F3K2 here'] }).out;
    expect(out).not.toContain('SCAN-9F3K2');
    expect(out).toContain('Fine.');
  });
});
