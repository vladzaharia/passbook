import { describe, expect, it } from 'vitest';
import { run, textsOf } from './layout-data-fixtures.ts';

/** Eight code characters in a row: the QuadCode run together, which no print may draw. */
const RUN = /[2-9CFHJKMPRTVWX]{8}/;

describe('typed QuadCode on prints', () => {
  it.each(['cr80', 'half-letter'] as const)(
    'is two groups of four on %s, never one run of eight',
    (size) => {
      const r = run(
        { type: 'typed', lines: 2, size: 8, box: { l: 3, t: 3, w: 36, h: 13 } },
        {},
        size,
      );
      const texts = textsOf(r.items).filter((t) => t.replace(/ /g, '') !== 'PASSCODE');
      expect(texts.length).toBeGreaterThan(0);
      for (const t of texts) {
        expect(t).not.toMatch(RUN);
        expect(t.replace(/ /g, '')).toMatch(/^[2-9CFHJKMPRTVWX]{4}([2-9CFHJKMPRTVWX]{4})?$/);
      }
    },
  );
});
