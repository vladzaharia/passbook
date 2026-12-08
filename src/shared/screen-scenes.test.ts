import { describe, expect, it } from 'vitest';
import { effectiveScenes, SCENE_LEVELS, type ScenesInput } from './screen-scenes.ts';

const on = { level: 'lively', buddy: true, whiteLabel: false, killed: false } as const;

describe('effectiveScenes', () => {
  it('lists the levels quietest first, off as the default', () => {
    expect(SCENE_LEVELS).toEqual(['off', 'idle', 'lively']);
  });

  it('keeps the level while Buddy is on', () => {
    expect(effectiveScenes(on)).toBe('lively');
    expect(effectiveScenes({ ...on, level: 'idle' })).toBe('idle');
  });

  it.each([
    ['white-label', { whiteLabel: true }],
    ['Buddy off', { buddy: false }],
    ['killed', { killed: true }],
  ])('is off for %s', (_name, patch) => {
    expect(effectiveScenes({ ...on, ...patch })).toBe('off');
  });

  // Every combination: on only when Buddy shows, the brand is ours and the platform has not killed it.
  const rows: [ScenesInput, string][] = [];
  for (const level of SCENE_LEVELS)
    for (const buddy of [true, false])
      for (const whiteLabel of [true, false])
        for (const killed of [true, false])
          rows.push([
            { level, buddy, whiteLabel, killed },
            buddy && !whiteLabel && !killed ? level : 'off',
          ]);
  it.each(rows)('%o resolves to %s', (input, want) => {
    expect(effectiveScenes(input)).toBe(want);
  });
});
