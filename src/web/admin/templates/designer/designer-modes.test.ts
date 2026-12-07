import { describe, expect, it } from 'vitest';
import { printMode } from './designer-modes.tsx';

describe('printMode', () => {
  it('is open without a print design, by stock', () => {
    expect(printMode(undefined)).toBe('Paper');
    expect(printMode({ size: 'cr80' })).toBe('Card');
    expect(printMode({ size: 'letter', design: 'sig' })).toBe('Paper');
  });
});
