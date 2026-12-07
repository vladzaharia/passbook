import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/web/scan/marquee/shared.css', 'utf8');

describe('stage Buddy line', () => {
  it('measures the host and sizes the art from it, so the kit line follows the rendered height', () => {
    expect(css).toMatch(/\.cstage-buddy-art\s*\{[^}]*container-type:\s*inline-size/);
    expect(css).toMatch(/\.cstage-buddy-art\s*\{[^}]*display:\s*block/);
    expect(css).toMatch(/\.cstage-buddy-art \.wl-art\[data-size\]\s*\{[^}]*--art-h:\s*75cqw/);
  });
  it('does not size the art in vmin', () => {
    expect(css).not.toMatch(/--art-h:\s*[\d.]+vmin/);
  });
});
