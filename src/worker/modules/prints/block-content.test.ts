import { describe, expect, it } from 'vitest';
import { Block } from '../../../passkit/print/blocks/schema.ts';
import { layoutScene } from '../../../passkit/print/layout.ts';
import { CAP_URL, CODE, EXTRAS, inputFor } from '../../../passkit/print/layout-fixtures.ts';
import type { SceneItem, SceneText } from '../../../passkit/print/scene.ts';
import { resolvePaper } from '../../../passkit/template/paper.ts';
import { blockListsOf } from '../../../passkit/template/paper-blocks.ts';
import type { PaperContent } from '../../../passkit/template/paper-content.ts';
import { paperContent } from '../../../passkit/template/paper-content-static.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '../../../passkit/template/paper-fixtures.ts';
import { layoutContent } from './pdf-spec-input.ts';

const words = (items: SceneItem[]): string[] =>
  items.flatMap((i) =>
    i.type === 'text'
      ? [(i as SceneText).runs.map((r) => r.text).join('')]
      : i.type === 'group' || i.type === 'clip'
        ? words(i.items)
        : [],
  );

const content = {
  brand: 'Northwind',
  title: 'Spring Gala',
  venue: 'Hall',
  holder: 'Ada Lovelace',
  seat: { seat: '12' },
  bound: { 'role:holder': 'Ada Lovelace', 'role:venue': 'Hall', 'role:seat': '12' },
  zone: 'UTC',
} as unknown as PaperContent;

const draw = (text: string) => {
  const base = inputFor(EXTRAS, 'cr80');
  const scene = layoutScene({
    ...base,
    content: { ...layoutContent(content, 'UTC'), brand: 'Northwind' },
    blocks: { details: [Block.parse({ id: 'n', kind: 'note', text })] },
  });
  return { scene, text: scene.pages.flatMap((p) => words(p.items)).join('|') };
};

describe('block text through layoutContent', () => {
  it('reads the holder, event and pass values the binder kept', () => {
    const { text } = draw('{{holder.name}} at {{event.venue}}, seat {{pass.seat}}');
    expect(text).toContain('Ada Lovelace at Hall, seat 12');
  });
  it('is caught by the scene guard like slot text', () => {
    for (const secret of [`Code ${CODE}`, `See ${CAP_URL}`]) {
      const { scene, text } = draw(secret);
      expect(text).not.toContain(CODE);
      expect(text).not.toContain(CAP_URL);
      expect(scene.blanked?.length).toBeGreaterThan(0);
    }
  });
});

/** The production path: the template and pass through `paperContent`, no content injected by hand. */
describe('data-reading kinds through paperContent', () => {
  const drawn = (blocks: unknown[], fields: string[] = []) => {
    const design = resolvePaper({
      schema: 1,
      size: 'a4',
      barcode: 'qr',
      fields,
      blocks: { regions: { details: { blocks } } },
    });
    const c = paperContent({
      passJson: EVENT_PASS,
      manifest: EVENT_MANIFEST as never,
      personalization: {},
      design,
      scanCode: 'SECRET-SCAN-CODE',
    });
    const scene = layoutScene({
      ...inputFor(EXTRAS, 'cr80'),
      content: { ...layoutContent(c, 'UTC'), brand: 'Northwind' },
      blocks: blockListsOf(design),
    });
    return scene.pages.flatMap((p) => words(p.items)).join('|');
  };
  it('columns from the template fields print their label and value', () => {
    const text = drawn([{ id: 'c', kind: 'columns', source: 'fields' }], ['level', 'order']);
    expect(text).toContain('LEVEL|Balcony');
    expect(text).toContain('ORDER|A-1042');
  });
  it('a list by role prints the content it names', () => {
    const line = 'This page or your phone ticket';
    const count = (t: string) => t.split(line).length - 1;
    const without = count(drawn([{ id: 'n', kind: 'note', text: 'x' }]));
    expect(count(drawn([{ id: 'l', kind: 'list', role: 'bring' }]))).toBeGreaterThan(without);
  });
  it('terms print the template terms', () => {
    expect(drawn([{ id: 't', kind: 'terms' }])).toContain('No refunds.');
  });
});

describe('layoutContent carries which times are plain dates', () => {
  const dated = (start: string, validUntil: string) =>
    layoutContent({ ...content, start, validUntil } as PaperContent, 'America/Los_Angeles');
  it('flags a plain date, never a midnight UTC instant', () => {
    expect(dated('2030-01-01', '2030-02-01').dateOnly).toEqual(['start', 'validUntil']);
    expect(dated('2030-01-01T00:00:00Z', '2030-02-01T00:00:00Z').dateOnly).toBeUndefined();
  });
});
