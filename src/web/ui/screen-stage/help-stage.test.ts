import { describe, expect, it } from 'vitest';
import { cutsBack, helpGrowAt, helpStageFor } from './help-stage.ts';

describe('help stage', () => {
  it('takes the big stage only on the way, and never under reduced motion', () => {
    expect(helpStageFor({ phase: 'onway' }, false)).toBe('big');
    expect(helpStageFor({ phase: 'onway' }, true)).toBe('seat');
    for (const phase of ['raising', 'admit', 'nobody'] as const) {
      expect(helpStageFor({ phase }, false)).toBe('seat');
    }
  });

  it('grows at max(600 ms, the handoff end)', () => {
    expect(helpGrowAt({ phase: 'onway' })).toBe(600);
    expect(helpGrowAt({ phase: 'onway', handoffEndMs: 300 })).toBe(600);
    expect(helpGrowAt({ phase: 'onway', handoffEndMs: 1400 })).toBe(1400);
  });

  it('cuts back at once on Lobby and on a rapid scan', () => {
    expect(cutsBack('lobby', false)).toBe(true);
    expect(cutsBack('marquee', true)).toBe(true);
    expect(cutsBack('marquee', false)).toBe(false);
  });
});
