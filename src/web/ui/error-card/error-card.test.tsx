import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ERROR_SLUGS } from '@/shared/errors/slugs.ts';
import { ErrorCard } from './error-card.tsx';

const AUDIENCES = ['console', 'holder', 'staff', 'developer'] as const;

describe('ErrorCard', () => {
  it('renders every slug for every audience with the stage mount', () => {
    for (const slug of ERROR_SLUGS) {
      for (const audience of AUDIENCES) {
        const { container, unmount } = render(<ErrorCard slug={slug} audience={audience} stage />);
        const card = container.querySelector('.ec');
        expect(card?.getAttribute('data-slug'), `${slug} ${audience}`).toBe(slug);
        expect(container.querySelector(`[data-error-stage="${slug}"]`)).not.toBeNull();
        expect(container.textContent).not.toContain('Reported');
        unmount();
      }
    }
  });

  it('says Reported only for a server-logged failure', () => {
    const { container } = render(
      <ErrorCard status={500} requestId="req-1" audience="console" reported />,
    );
    expect(container.textContent).toContain('Reported to PassBook.');
    const staff = render(<ErrorCard status={500} requestId="req-1" audience="staff" reported />);
    expect(staff.container.textContent).not.toContain('Reported');
  });

  it('titles with an h1 and sets the document title', () => {
    render(<ErrorCard status={404} audience="console" />);
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.textContent).toBeTruthy();
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
    expect(document.title).toContain(h1.textContent ?? '');
  });
});
