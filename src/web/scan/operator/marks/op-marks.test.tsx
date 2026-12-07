import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { hasFeatureName, MarkedText } from './op-marks.tsx';

describe('MarkedText', () => {
  it('puts a mark before each feature name', () => {
    const { container } = render(<MarkedText text="LiveCode not accepted here." />);
    expect(container.querySelector('[data-brand="livecode"]')).not.toBeNull();
    expect(container.textContent).toContain('LiveCode not accepted here.');
  });

  it('uses the Tag mark for a Basic tag', () => {
    const { container } = render(<MarkedText text="Basic tag not accepted." />);
    expect(container.querySelector('[data-brand="tag"]')).not.toBeNull();
  });

  it('shows Greenlight as its lockup', () => {
    const { container } = render(<MarkedText text="Needs a Greenlight" />);
    expect(
      container.querySelector('[data-brand="greenlight"][data-brand-shape="lockup"]'),
    ).not.toBeNull();
  });

  it('leaves other words alone', () => {
    expect(hasFeatureName('Scan code not accepted')).toBe(false);
    const { container } = render(<MarkedText text="Scan code" />);
    expect(container.querySelector('[data-brand]')).toBeNull();
  });
});
