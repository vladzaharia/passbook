import { describe, expect, it } from 'vitest';
import { Block } from '../../../passkit/print/blocks/schema.ts';
import { layoutScene } from '../../../passkit/print/layout.ts';
import { CAP_URL, CODE, EXTRAS, inputFor } from '../../../passkit/print/layout-fixtures.ts';
import type { SceneItem, SceneText } from '../../../passkit/print/scene.ts';
import type { PaperContent } from '../../../passkit/template/paper-content.ts';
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
  it('reads holder, event and pass values no slot binds', () => {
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
