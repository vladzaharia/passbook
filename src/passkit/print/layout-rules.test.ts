/** Layout rules from the 3A review: protect side, mono, labels, meta dates, roles and the scene guard. */
import { describe, expect, it } from 'vitest';
import { layoutFaces, layoutScene } from './layout.ts';
import { EVERY, inputFor, LOOKUP } from './layout-fixtures.ts';
import { derivePalette } from './palette.ts';
import type { SceneItem } from './scene.ts';
import { PrintDesignSchema } from './schema.ts';

function walk(items: SceneItem[]): SceneItem[] {
  return items.flatMap((i) =>
    i.type === 'group' || i.type === 'clip' ? [i, ...walk(i.items)] : [i],
  );
}

const slotItems = (input: ReturnType<typeof inputFor>, face: string, id: string) =>
  layoutFaces(input)
    .faces.find((f) => f.face === face)
    ?.slots.find((s) => s.placed.slot.id === id)?.drawn.items ?? [];

const words = (items: SceneItem[]) =>
  walk(items).flatMap((i) => (i.type === 'text' ? [i.runs.map((r) => r.text).join('')] : []));

/** EVERY with the card front's art box replaced. */
function artBox(box: object) {
  const card = EVERY.formats['card-landscape'];
  const front = (card?.front?.slots ?? []).map((s) => (s.id === 'art' ? { ...s, box } : s));
  return PrintDesignSchema.parse({
    ...EVERY,
    formats: { 'card-landscape': { ...card, front: { ...card?.front, slots: front } } },
  });
}

describe('art protect', () => {
  const fade = (design: typeof EVERY) => {
    const [art] = slotItems(inputFor(design, 'cr80'), 'front', 'art');
    return art?.type === 'image' ? art.fade : 'none';
  };

  it('fades towards the side where text sits over the art', () => {
    expect(fade(EVERY)).toBe('bottom');
    expect(fade(artBox({ l: 0, t: 0, r: 0, h: 24 }))).toBe('top');
    expect(fade(artBox({ l: 0, t: 0, w: 24, b: 0 }))).toBe('right');
  });

  it('does not fade art with no text over it', () => {
    expect(fade(artBox({ l: 0, b: 0, r: 0, h: 3 }))).toBeUndefined();
  });
});

describe('mono', () => {
  it('outlines a fill only where its edge shows: never a full-face or paper fill', () => {
    const input = inputFor(EVERY, 'cr80', { mode: 'mono' });
    const [bg] = slotItems(input, 'front', 'bg');
    const [ground] = slotItems(input, 'back', 'ground');
    const [band] = slotItems(input, 'back', 'band');
    expect(bg?.type === 'rect' && bg.stroke).toBeUndefined();
    expect(ground?.type === 'rect' && ground.stroke).toBeUndefined();
    expect(band?.type === 'rect' && band.stroke?.width).toBe(0.4);
  });

  it('native: drops art and keeps ink fills pure black', () => {
    const native = PrintDesignSchema.parse({ ...EVERY, mono: 'native' });
    const input = inputFor(native, 'cr80', { mode: 'mono' });
    expect(slotItems(input, 'front', 'art')).toEqual([]);
    const all = layoutScene(input).pages.flatMap((p) => walk(p.items));
    expect(all.some((i) => i.type === 'image' && i.ref === 'art-front')).toBe(false);
    const [band] = slotItems(input, 'back', 'band');
    expect(band?.type === 'rect' && band.fill).toBe('#000000');
  });
});

describe('labels', () => {
  it('are accent on paper and fg on a fill', () => {
    const input = inputFor(EVERY, 'half');
    const palette = derivePalette(EVERY, input.colours);
    const label = walk(slotItems(input, 'front', 'details')).find((i) => i.type === 'text');
    expect(label?.type === 'text' && label.color).toBe(palette.accent);
    const onFill = PrintDesignSchema.parse({
      ...EVERY,
      formats: {
        half: {
          front: {
            slots: [
              { id: 'bg', type: 'fill', role: 'bg', bleed: true, box: { l: 0, t: 0, r: 0, b: 0 } },
              ...(EVERY.formats.half?.front?.slots ?? []),
            ],
          },
        },
      },
    });
    const set = slotItems(inputFor(onFill, 'half'), 'front', 'details');
    const fgLabel = walk(set).find((i) => i.type === 'text');
    expect(fgLabel?.type === 'text' && fgLabel.color).toBe(palette.fg);
  });
});

describe('meta', () => {
  it('writes the month from a fixed table', () => {
    const at = (iso: string) =>
      words(
        slotItems(
          inputFor(EVERY, 'cr80', { issued: { n: 3, at: iso, zone: 'UTC' } }),
          'back',
          'meta',
        ),
      );
    expect(at('2026-09-05T10:00:00Z')).toEqual(['Print 3 · Issued 5 Sep 2026']);
    expect(at('2027-06-30T23:59:00Z')).toEqual(['Print 3 · Issued 30 Jun 2027']);
  });
});

describe('roles', () => {
  it('reads a role named toString only as the content’s own value', () => {
    const design = PrintDesignSchema.parse({
      ...EVERY,
      formats: {
        half: {
          front: {
            slots: [
              ...(EVERY.formats.half?.front?.slots ?? []).filter((s) => s.id !== 'title'),
              {
                id: 'title',
                type: 'text',
                bind: { role: 'toString' },
                font: 'bold',
                size: [13, 8],
                colour: 'ink',
                box: { l: 10, t: 10, w: 120, h: 20 },
              },
            ],
          },
        },
      },
    });
    const base = inputFor(design, 'half');
    expect(slotItems(base, 'front', 'title')).toEqual([]);
    const own = inputFor(design, 'half', {
      content: { ...base.content, roles: { ...base.content.roles, toString: 'Own value' } },
    });
    expect(words(slotItems(own, 'front', 'title'))).toEqual(['Own value']);
  });
});

describe('the scene guard', () => {
  it('blanks a list whose entries spell a credential between them', () => {
    const base = inputFor(EVERY, 'half');
    const scene = layoutScene(
      inputFor(EVERY, 'half', {
        content: { ...base.content, roles: { ...base.content.roles, bring: ['Ref LK-77', '219'] } },
      }),
    );
    expect(scene.blanked).toContain('details');
    expect(JSON.stringify(scene)).not.toContain('Ref LK');
  });

  it('defaults the print code to the code value', () => {
    const base = inputFor(EVERY, 'cr80');
    const scene = layoutScene(
      inputFor(EVERY, 'cr80', {
        credentials: { lookup: LOOKUP },
        content: {
          ...base.content,
          roles: { ...base.content.roles, title: `Code ${base.code.value}` },
        },
      }),
    );
    expect(scene.blanked).toContain('title');
  });
});
