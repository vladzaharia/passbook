import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Read as text: SSR pages inline this sheet (worker/ssr/theme.ts) and raw imports are empty there
// under test.
const ROOT = join(import.meta.dirname, '../../../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const css = read('src/web/ui/layout/brand-mark.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** Top-level blocks: [prelude, body]. */
function blocks(text: string): [string, string][] {
  const out: [string, string][] = [];
  let depth = 0;
  let start = 0;
  let open = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{' && depth++ === 0) open = i;
    else if (text[i] === '}' && --depth === 0) {
      out.push([text.slice(start, open).trim(), text.slice(open + 1, i)]);
      start = i + 1;
    }
  }
  return out;
}

describe('brand mark sheet', () => {
  const top = blocks(css);

  it('moves only under no-preference: the hover on fine pointers', () => {
    for (const [sel, body] of top) {
      if (sel.startsWith('@keyframes')) continue;
      if (/(^|[\s;{])(animation|transition)(-[a-z]+)?\s*:/.test(body)) {
        expect(sel).toMatch(/prefers-reduced-motion: no-preference/);
      }
      if (/:hover/.test(body)) {
        expect(sel).toBe(
          '@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)',
        );
      }
    }
    expect(css).not.toMatch(/infinite/);
  });

  it('has no keyframes: the hello is the motion chunk, which moves transform and opacity only', () => {
    expect(top.filter(([sel]) => sel.startsWith('@keyframes'))).toEqual([]);
    expect(css).not.toMatch(/data-hello\]\s*[[{]/);
    expect(css).toMatch(
      /\.wl-mark\[data-logo-motion\] :is\(\[data-p\], path\) \{\s*transition: none;/,
    );
  });

  it('is the one mark: SSR renders the same component with the same sheet', () => {
    const theme = read('src/worker/ssr/theme.ts');
    expect(theme).toContain("import markCss from '../../web/ui/layout/brand-mark.css?raw';");
    expect(theme).toContain('renderToStaticMarkup(createElement(BrandMark))');
    // One set of foil tokens: SSR pages carry the SPA's (src/generated/ssr-tokens.css).
    for (const n of [1, 2, 3]) expect(css).toContain(`fill: var(--wl-foil-${n});`);
  });
});
