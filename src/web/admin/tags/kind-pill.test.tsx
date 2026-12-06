import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { KindPill } from './enroll-result.tsx';

describe('KindPill', () => {
  it('shows TrueTag with a decorative mark', () => {
    const { container } = render(<KindPill assurance="secure" />);
    expect(screen.getByText('TrueTag')).toBeVisible();
    expect(container.querySelector('[data-brand="truetag"] [aria-hidden="true"]')).not.toBeNull();
  });

  it('shows Basic tag with the Tag mark and the tip', () => {
    const { container } = render(<KindPill assurance="basic" />);
    expect(screen.getByText('Basic tag')).toBeVisible();
    expect(container.querySelector('[data-brand="tag"] [aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByTitle('Can be copied. Fine for low-risk doors.')).toBeInTheDocument();
  });
});
