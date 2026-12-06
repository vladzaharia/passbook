import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PICTOGRAMS } from '../../generated/pictograms.ts';
import { useSvg } from './svg-markup.tsx';

const Svg = ({ markup }: { markup: string }) => useSvg(markup);
const SHAPES = /<(path|circle|rect|g|line|polyline|polygon|ellipse|clipPath|defs|mask)\b/g;

describe('useSvg', () => {
  it('renders every pictogram with all its shapes and no innerHTML', () => {
    for (const [name, markup] of Object.entries(PICTOGRAMS)) {
      const out = renderToStaticMarkup(<Svg markup={markup} />);
      expect(out.match(SHAPES)?.length, name).toBe(markup.match(SHAPES)?.length);
      expect(out, name).toContain('aria-hidden="true"');
    }
  });
  it('maps hyphenated attributes and keeps aria and data names', () => {
    expect(
      renderToStaticMarkup(
        <Svg
          markup={'<svg stroke-width="2" aria-hidden="true" data-k="x"><path d="M0 0"/></svg>'}
        />,
      ),
    ).toBe('<svg stroke-width="2" aria-hidden="true" data-k="x"><path d="M0 0"></path></svg>');
  });
  it('gives each copy of a pictogram with ids its own ids', () => {
    const out = renderToStaticMarkup(
      <>
        <Svg markup={PICTOGRAMS['verdict-decide-print']} />
        <Svg markup={PICTOGRAMS['verdict-decide-print']} />
      </>,
    );
    const ids = [...out.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBe(2);
    expect(new Set(ids).size).toBe(2);
  });
});
