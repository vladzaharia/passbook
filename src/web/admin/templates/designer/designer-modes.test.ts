import { describe, expect, it } from 'vitest';
import { printMode } from './designer-modes.tsx';

describe('printMode', () => {
  it('is open without a print design, by stock', () => {
    expect(printMode(undefined)).toBe('PassPrint · Paper');
    expect(printMode({ size: 'cr80' })).toBe('PassPrint · Card');
    expect(printMode({ size: 'letter', design: 'sig' })).toBe('PassPrint · Paper');
  });
});
