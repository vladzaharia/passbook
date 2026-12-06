import { describe, expect, it } from 'vitest';
import { assertColour, assertSafeSvg } from './svg-guard.ts';

const wrap = (inner: string, root = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"${root}>${inner}</svg>`;

describe('svg guard', () => {
  it('accepts local references and the allowed vocabulary', () => {
    expect(() =>
      assertSafeSvg(
        wrap(
          '<defs><mask id="m"><rect width="24" height="24" fill="#fff"/></mask></defs><g mask="url(#m)" data-o="1" aria-label="x"><path d="M0 0" style="fill:var(--f1,#000);stroke:url(#m)"/></g>',
        ),
        'ok',
      ),
    ).not.toThrow();
  });

  const refused: [string, string][] = [
    ['an unknown tag', wrap('<text>x</text>')],
    ['<style>', wrap('<style>a{}</style>')],
    ['<script>', wrap('<script>1</script>')],
    ['<foreignObject>', wrap('<foreignObject/>')],
    ['<image>', wrap('<image href="#a"/>')],
    ['<use> to elsewhere', wrap('<use href="https://x.test/a.svg#a"/>')],
    ['<use> at all', wrap('<use href="#a"/>')],
    ['an on* attribute', wrap('<path d="M0 0" onload="x()"/>')],
    ['href', wrap('<path d="M0 0" href="#a"/>')],
    ['xlink:href', wrap('<path d="M0 0" xlink:href="https://x.test/a"/>')],
    ['an unknown attribute', wrap('<path d="M0 0" bogus="1"/>')],
    ['an external fill url', wrap('<path d="M0 0" fill="url(https://x.test/a.svg#p)"/>')],
    ['an external stroke url', wrap('<path d="M0 0" stroke="url(//x.test/a)"/>')],
    ['an external url in style', wrap('<path d="M0 0" style="fill:url(https://x.test/a)"/>')],
    ['an external mask', wrap('<g mask="url(https://x.test/m)"/>')],
    ['an external clip-path', wrap('<g clip-path="url(a.svg#c)"/>')],
    ['an external filter', wrap('<g filter="url(//x.test/f)"/>')],
    ['a style import', wrap('<path d="M0 0" style="fill:red;@import x"/>')],
    ['a javascript url', wrap('<path d="M0 0" style="fill:javascript:x"/>')],
    ['image-set in style', wrap('<path d="M0 0" style="fill:image-set(a 1x)"/>')],
    ['-webkit-image-set in style', wrap('<path d="M0 0" style="fill:-webkit-image-set(a 1x)"/>')],
    ['cross-fade in style', wrap('<path d="M0 0" style="fill:cross-fade(a,b)"/>')],
    ['image() in style', wrap('<path d="M0 0" style="fill:image(a)"/>')],
    ['element() in style', wrap('<path d="M0 0" style="fill:element(#a)"/>')],
    ['a quote in style', wrap('<path d="M0 0" style="font-family:\'x\'"/>')],
    ['leading whitespace', ` ${wrap('')}`],
    ['a BOM', `\uFEFF${wrap('')}`],
    ['an xml declaration', `<?xml version="1.0"?>${wrap('')}`],
    ['an entity', wrap('<path d="M0 0" aria-label="&#60;"/>')],
  ];
  it.each(refused)('refuses %s', (_name, svg) => {
    expect(() => assertSafeSvg(svg, 'fixture')).toThrow(/fixture/);
  });
});

describe('colour guard', () => {
  it('accepts hex and refuses anything else', () => {
    expect(() => assertColour('#7A2FFF', 'x')).not.toThrow();
    for (const bad of ['red', 'url(https://x.test/a)', '#12', '#7A2FFF;}a{', 'var(--x)', '', null])
      expect(() => assertColour(bad, 'x')).toThrow(/hex colour/);
  });
});
