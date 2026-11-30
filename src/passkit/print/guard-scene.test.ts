import { describe, expect, it } from 'vitest';
import { sceneSafe } from './guard-scene.ts';
import { fontRuns } from './measure.ts';
import type { SceneRun } from './scene.ts';

const drawn = (runs: SceneRun[]) => ({
  h: 1,
  items: [
    {
      type: 'text' as const,
      x: 0,
      baseline: 0,
      width: 1,
      size: 1,
      color: '#000',
      letterSpacing: 0,
      runs,
    },
  ],
});

describe('sceneSafe', () => {
  it('checks the text as drawn and the source text before it became "?"', () => {
    const creds = { scanCode: '合格者ABCD1234' };
    const { runs } = fontRuns('regular', '合格者ABCD1234');
    expect(runs.map((r) => r.text).join('')).toContain('?');
    expect(sceneSafe(drawn(runs), 'text', creds)).toBe(false);
    // The same row without the source passes the drawn-text check alone: that was the gap.
    expect(sceneSafe(drawn(runs.map(({ src, ...r }) => r)), 'text', creds)).toBe(true);
  });

  it('leaves a printable row alone', () => {
    const { runs } = fontRuns('regular', 'Gate 4');
    expect(runs[0]?.src).toBeUndefined();
    expect(sceneSafe(drawn(runs), 'text', { scanCode: 'ZZZZ9999' })).toBe(true);
  });
});
