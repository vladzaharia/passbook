import { describe, expect, it } from 'vitest';
import { customerLook, effectiveWords } from './display-settings.ts';

describe('effectiveWords', () => {
  it('lets the more specific layer win, per slot', () => {
    expect(effectiveWords([{ in: 'Welcome in', out: 'Bye' }, { in: { word: 'Hello' } }])).toEqual({
      in: 'Hello',
      out: 'Bye',
    });
  });

  it('skips a word that is empty or not a record', () => {
    expect(effectiveWords([null, { in: '', out: 3 }])).toEqual({});
  });
});

describe('customerLook words', () => {
  it('reads the words a device configures, so the screen says them', () => {
    const look = customerLook({
      verdict: { style: 'v2', slots: { in: { word: 'Welcome in' } } },
    } as never);
    expect(look.words).toEqual({ in: 'Welcome in' });
  });

  it('is empty with no settings or no slots', () => {
    expect(customerLook(undefined).words).toEqual({});
    expect(customerLook({} as never).words).toEqual({});
  });

  it('resolves the same words the Console preview does', () => {
    const slots = { in: { word: 'Welcome in' }, desk: { word: 'See the desk' } };
    expect(customerLook({ verdict: { slots } } as never).words).toEqual(effectiveWords([slots]));
  });
});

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
