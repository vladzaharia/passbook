import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SCREEN, type ScreenTone } from './screen-look.ts';
import { VerdictCard } from './verdict-card.tsx';

const base = { replay: 0, brandName: 'Henry', logoUrl: null };

describe('VerdictCard.Screen', () => {
  it('has no action props', () => {
    // @ts-expect-error a Screen never acts
    const a = <VerdictCard.Screen {...base} tone="ready" actions={[]} />;
    // @ts-expect-error a Screen never acts
    const b = <VerdictCard.Screen {...base} tone="ready" onLetIn={() => {}} />;
    // @ts-expect-error a Screen never acts
    const c = <VerdictCard.Screen {...base} tone="ready" onCancel={() => {}} />;
    expect([a, b, c]).toHaveLength(3);
  });
  it.each(['rejected', 'attention', 'failed'] as const)(
    'a public %s card has no name and no reason',
    (tone) => {
      const { container } = render(
        <VerdictCard.Screen
          {...base}
          tone={tone}
          title="Dana R. is expired"
          eyebrow="Hi Dana"
          note="Membership expired"
        />,
      );
      expect(container.textContent).not.toMatch(/Dana|expired/i);
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBeTruthy();
    },
  );
  it('shows the offline state with no button and polite live text', () => {
    const { container } = render(<VerdictCard.Screen {...base} tone="offline" />);
    expect(screen.getByText('Waiting for connection')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('[aria-live="polite"]')).not.toBeNull();
    expect(container.querySelector('img, [data-avatar]')).toBeNull();
  });
  it('keeps a welcome greeting on an accepted card', () => {
    render(<VerdictCard.Screen {...base} tone="accepted" eyebrow="Welcome back" />);
    expect(screen.getByText('Welcome back')).toBeTruthy();
  });
  it('shows an allowed sub on a public card and never a free-form note', () => {
    const { container, rerender } = render(
      <VerdictCard.Screen {...base} tone="rejected" sub="Your guest pass has ended." />,
    );
    expect(screen.getByText('Your guest pass has ended.')).toBeTruthy();
    // @ts-expect-error only CUSTOMER_REASON_SUB values type-check
    const bad = <VerdictCard.Screen {...base} tone="rejected" sub="Membership expired" />;
    rerender(bad);
    expect(container.textContent).not.toMatch(/expired/i);
  });
  it.each(['rejected', 'attention', 'failed', 'offline'] as const)(
    '%s is slate, never red',
    (tone) => {
      const { container } = render(<VerdictCard.Screen {...base} tone={tone} />);
      expect(container.querySelector('[data-signal="slate"]')).not.toBeNull();
    },
  );
  it.each(Object.keys(SCREEN) as ScreenTone[])('a %s card never shows credential chips', (tone) => {
    const credential = { factor: 'rolling', pin: 'personal' };
    // @ts-expect-error the Customer screen takes no credential
    const card = <VerdictCard.Screen {...base} tone={tone} credential={credential} />;
    const { container } = render(card);
    expect(container.querySelector('.wl-creds, .wl-cred, [data-testid^="cred-"]')).toBeNull();
    expect(container.querySelector('[data-testid="scan-result-cred"]')).toBeNull();
  });
});
