import { describe, expect, it } from 'vitest';
import { effectiveScenes } from './screen-scenes.ts';

const on = { level: 'lively', buddy: true, whiteLabel: false, killed: false } as const;

describe('effectiveScenes', () => {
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
});
