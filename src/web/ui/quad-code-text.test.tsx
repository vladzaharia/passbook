import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DEMO_QUAD_CODE } from '../../shared/quad-code.ts';
import { QuadCodeText } from './quad-code-text.tsx';

describe('QuadCodeText', () => {
  it('renders two groups of four, never one run of eight', () => {
    const { container } = render(<QuadCodeText code={DEMO_QUAD_CODE} />);
    const groups = [...container.querySelectorAll('.wl-quad-group')].map((g) => g.textContent);
    expect(groups).toEqual(['H6K3', '4V5J']);
    // No element holds more than four characters of the code in its own text.
    for (const el of container.querySelectorAll('.wl-quad-group'))
      expect((el.textContent ?? '').length).toBeLessThanOrEqual(4);
    expect(container.querySelector('.wl-quad')?.textContent).not.toContain(' ');
    expect(container.querySelectorAll('.wl-quad-group')).toHaveLength(2);
  });
  it('marks digits and letters for the two-tone style', () => {
    const { container } = render(<QuadCodeText code="H6K3 4V5J" tone="two-tone" />);
    const kinds = [...container.querySelectorAll('.wl-quad-ch')].map((c) =>
      c.getAttribute('data-kind'),
    );
    expect(kinds).toEqual([
      'letter',
      'digit',
      'letter',
      'digit',
      'digit',
      'letter',
      'digit',
      'letter',
    ]);
  });
  it('stacks on request and accepts the folded form', () => {
    const { container } = render(<QuadCodeText code="h6k3-4v5j" layout="stack" />);
    expect(container.querySelector('.wl-quad')?.getAttribute('data-layout')).toBe('stack');
    expect(container.querySelectorAll('.wl-quad-group')).toHaveLength(2);
  });
});
