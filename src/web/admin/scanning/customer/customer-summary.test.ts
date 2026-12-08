import { describe, expect, it } from 'vitest';
import { summaryOf } from './customer-summary.ts';

describe('summaryOf: the Screen keys', () => {
  it('names sound and buddy by state, and says nothing while unset', () => {
    expect(summaryOf('sound', true)).toBe('On');
    expect(summaryOf('buddy', false)).toBe('Off');
    expect(summaryOf('sound', null)).toBe('');
  });

  it('capitalises scenes and names the brightness mode', () => {
    expect(summaryOf('scenes', 'idle')).toBe('Idle');
    expect(summaryOf('scenes', null)).toBe('');
    expect(summaryOf('brightness', { mode: 'fixed' })).toBe('Fixed');
    expect(summaryOf('brightness', null)).toBe('');
  });
});
