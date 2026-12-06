import { describe, expect, it } from 'vitest';
import { assertSafeSvg } from './svg-guard.ts';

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
    ['an entity', wrap('<path d="M0 0" aria-label="&#60;"/>')],
  ];
  it.each(refused)('refuses %s', (_name, svg) => {
    expect(() => assertSafeSvg(svg, 'fixture')).toThrow(/fixture/);
  });
});
