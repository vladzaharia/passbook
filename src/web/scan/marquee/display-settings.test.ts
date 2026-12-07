import { describe, expect, it } from 'vitest';
import { customerLook } from './display-settings.ts';

describe('customerLook buddy and scenes', () => {
  it('an old blob with neither field resolves to the look defaults', () => {
    expect(customerLook({ preset: 'split' })).toMatchObject({ buddy: true, scenes: 'off' });
    expect(customerLook({ preset: 'line' })).toMatchObject({ buddy: false, scenes: 'off' });
    expect(customerLook({ preset: 'strip' })).toMatchObject({ buddy: false });
    expect(customerLook({})).toMatchObject({ buddy: true });
  });

  it('a set value reaches the screen', () => {
    expect(customerLook({ preset: 'line', buddy: true })).toMatchObject({ buddy: true });
    expect(customerLook({ preset: 'split', buddy: false })).toMatchObject({ buddy: false });
    expect(customerLook({ preset: 'split', scenes: 'lively' }).scenes).toBe('lively');
  });

  it('scenes go through effectiveScenes: off with Buddy off', () => {
    expect(customerLook({ preset: 'line', scenes: 'lively' }).scenes).toBe('off');
    expect(customerLook({ preset: 'split', buddy: false, scenes: 'idle' }).scenes).toBe('off');
  });
});
