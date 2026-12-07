import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ERROR_SLUGS } from '@/shared/errors/slugs.ts';
import { ScanErrorCard } from './scan-error-card.tsx';
import { ScanErrorCardImpl } from './scan-error-card-body.tsx';

describe('ScanErrorCard', () => {
  it('renders every slug as the staff card with a mark and no stage', () => {
    for (const slug of ERROR_SLUGS) {
      const { container, unmount } = render(<ScanErrorCardImpl slug={slug} />);
      const card = container.querySelector('.ec');
      expect(card?.getAttribute('data-slug'), slug).toBe(slug);
      expect(card?.getAttribute('data-audience'), slug).toBe('staff');
      expect(container.querySelector('[data-error-stage]'), slug).toBeNull();
      expect(container.querySelector('.ec-lockup svg'), slug).not.toBeNull();
      unmount();
    }
  });

  it('keeps the test id and shows the request id', async () => {
    const { container } = render(
      <ScanErrorCard slug="our-fault" testId="scan-err" requestId="01JH7K2M9Q4X" />,
    );
    await waitFor(() => expect(container.querySelector('.ec')).not.toBeNull());
    expect(container.querySelector('[data-testid="scan-err"]')).not.toBeNull();
    expect(container.textContent).toContain('01JH7K2M9Q4X');
  });

  it('retries from the auto action', async () => {
    const onRetry = vi.fn();
    render(<ScanErrorCard slug="back-soon" onRetry={onRetry} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try now' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('falls back to one line and the retry when the chunk cannot load', async () => {
    vi.resetModules();
    vi.doMock('./scan-error-card-body.tsx', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const { ScanErrorCard: Lazy } = await import('./scan-error-card.tsx');
    const onRetry = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<Lazy slug="offline" onRetry={onRetry} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong.');
    vi.doUnmock('./scan-error-card-body.tsx');
  });
});
