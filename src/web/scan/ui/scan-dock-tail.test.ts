import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/web/scan/ui/scan-dock-tail.css'), 'utf8');

describe('buddy seat on short screens', () => {
  it('stays on a 640 px tall phone and hides only below it, or on a wide short window', () => {
    expect(css).toContain(
      '@media (max-height: 639px), (min-width: 640px) and (max-height: 650px) {',
    );
    expect(css).not.toMatch(
      /@media \(max-height: 650px\) \{\s*\.scan-shell:not\(\[data-surface="duo"\]\) \.scan-buddy-seat/,
    );
  });
});
