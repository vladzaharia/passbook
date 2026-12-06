import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PICTOGRAMS } from '../../generated/pictograms.ts';
import { svgElement } from './svg-element.tsx';

describe('svgElement', () => {
  it('renders every registry drawing to the same markup without innerHTML', () => {
    for (const [name, markup] of Object.entries(PICTOGRAMS)) {
      const out = renderToStaticMarkup(<>{svgElement(markup)}</>);
      expect(
        out.match(/<(path|circle|rect|g|line|polyline|polygon|ellipse)\b/g)?.length,
        name,
      ).toBe(markup.match(/<(path|circle|rect|g|line|polyline|polygon|ellipse)\b/g)?.length);
      expect(out, name).toContain('<svg');
    }
  });
  it('maps hyphenated attributes', () => {
    expect(
      renderToStaticMarkup(<>{svgElement('<svg stroke-width="2"><path d="M0 0"/></svg>')}</>),
    ).toBe('<svg stroke-width="2"><path d="M0 0"></path></svg>');
  });
});
