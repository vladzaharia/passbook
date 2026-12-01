import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CreditChip, creditTone } from './credit-chip.tsx';

describe('CreditChip', () => {
  it('reads as one text span', () => {
    const { container } = render(<CreditChip about={15} left={300} limit={300} />);
    const chip = container.querySelector('.as-credit');
    expect(chip?.querySelectorAll('span')).toHaveLength(1);
    expect(screen.getByText(/About 15 credits/)).toBeTruthy();
  });
  it('tones by what is left', () => {
    expect(creditTone(300, 300)).toBe('ok');
    expect(creditTone(40, 300)).toBe('low');
    expect(creditTone(0, 300)).toBe('out');
    expect(creditTone(null, null)).toBe('ok');
  });
});
