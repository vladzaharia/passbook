import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Checkbox } from './checkbox.tsx';

afterEach(cleanup);

describe('Checkbox size', () => {
  it('large has a 44 px hit area at any pointer; default only on coarse pointers', () => {
    render(
      <>
        <Checkbox size="large" aria-label="big" />
        <Checkbox aria-label="small" />
      </>,
    );
    const big = screen.getByRole('checkbox', { name: 'big' });
    expect(big.className).toMatch(/(^| )size-11( |$)/);
    expect(big.querySelector('span')?.className).toContain('size-8');
    const small = screen.getByRole('checkbox', { name: 'small' });
    expect(small.className).not.toMatch(/(^| )size-11( |$)/);
    expect(small.querySelector('span')?.className).toContain('size-5');
  });
});
