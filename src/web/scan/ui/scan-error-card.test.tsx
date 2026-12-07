import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ERROR_SLUGS } from '@/shared/errors/slugs.ts';
import { ScanErrorCard } from './scan-error-card.tsx';

describe('ScanErrorCard', () => {
  it('renders every slug as the staff card with a mark and no stage', () => {
    for (const slug of ERROR_SLUGS) {
      const { container, unmount } = render(<ScanErrorCard slug={slug} />);
      const card = container.querySelector('.ec');
      expect(card?.getAttribute('data-slug'), slug).toBe(slug);
      expect(card?.getAttribute('data-audience'), slug).toBe('staff');
      expect(container.querySelector('[data-error-stage]'), slug).toBeNull();
      expect(container.querySelector('.ec-lockup svg'), slug).not.toBeNull();
      unmount();
    }
  });

  it('keeps the test id and shows the request id', () => {
    const { container } = render(
      <ScanErrorCard slug="our-fault" testId="scan-err" requestId="01JH7K2M9Q4X" />,
    );
    expect(container.querySelector('[data-testid="scan-err"]')).not.toBeNull();
    expect(container.textContent).toContain('01JH7K2M9Q4X');
  });

  it('retries from the auto action', () => {
    const onRetry = vi.fn();
    render(<ScanErrorCard slug="back-soon" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try now' }));
    expect(onRetry).toHaveBeenCalled();
  });
});
