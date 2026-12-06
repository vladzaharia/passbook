import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCREEN, type ScreenTone } from '../result/screen-look.ts';
import { MarqueeScreen } from './marquee-screen.tsx';

const base = { replay: 0, brandName: 'Henry', logoUrl: null };

describe('MarqueeScreen', () => {
  it('has no action props', () => {
    // @ts-expect-error a Screen never acts
    const a = <MarqueeScreen {...base} tone="ready" actions={[]} />;
    // @ts-expect-error a Screen never acts
    const b = <MarqueeScreen {...base} tone="ready" onLetIn={() => {}} />;
    // @ts-expect-error a Screen never acts
    const c = <MarqueeScreen {...base} tone="ready" onCancel={() => {}} />;
    expect([a, b, c]).toHaveLength(3);
  });
  it.each(['rejected', 'attention', 'failed'] as const)(
    'a public %s card has no name and no reason',
    (tone) => {
      const { container } = render(
        <MarqueeScreen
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
    const { container } = render(<MarqueeScreen {...base} tone="offline" />);
    expect(screen.getByText('Waiting for connection')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('[aria-live="polite"]')).not.toBeNull();
    expect(container.querySelector('img, [data-avatar]')).toBeNull();
  });
  it('keeps a welcome greeting on an accepted card', () => {
    render(<MarqueeScreen {...base} tone="accepted" eyebrow="Welcome back" />);
    expect(screen.getByText('Welcome back')).toBeTruthy();
  });
  it('shows an allowed sub on a public card and never a free-form note', () => {
    const { container, rerender } = render(
      <MarqueeScreen {...base} tone="rejected" sub="Your guest pass has ended." />,
    );
    expect(screen.getByText('Your guest pass has ended.')).toBeTruthy();
    // @ts-expect-error only CUSTOMER_REASON_SUB values type-check
    const bad = <MarqueeScreen {...base} tone="rejected" sub="Membership expired" />;
    rerender(bad);
    expect(container.textContent).not.toMatch(/expired/i);
  });
  it.each(['rejected', 'attention', 'failed', 'offline'] as const)(
    '%s is slate, never red',
    (tone) => {
      const { container } = render(<MarqueeScreen {...base} tone={tone} />);
      expect(container.querySelector('[data-signal="slate"]')).not.toBeNull();
    },
  );
  it.each(Object.keys(SCREEN) as ScreenTone[])('a %s card never shows credential chips', (tone) => {
    const credential = { factor: 'rolling', pin: 'personal' };
    // @ts-expect-error the Customer screen takes no credential
    const card = <MarqueeScreen {...base} tone={tone} credential={credential} />;
    const { container } = render(card);
    expect(container.querySelector('.wl-creds, .wl-cred, [data-testid^="cred-"]')).toBeNull();
    expect(container.querySelector('[data-testid="scan-result-cred"]')).toBeNull();
  });

  it('paints the verdict words in the first render of an entry', () => {
    const { container, rerender } = render(<MarqueeScreen {...base} tone="ready" />);
    rerender(<MarqueeScreen {...base} tone="accepted" replay={1} />);
    const live = container.querySelector('[aria-live="polite"]');
    expect(live?.querySelector('h1')).toHaveTextContent(SCREEN.accepted.title);
    expect(container.querySelectorAll('.layer')).toHaveLength(1);
  });
  it('drops the old layer at once under reduced motion', () => {
    vi.stubGlobal(
      'matchMedia',
      (query: string) => ({ matches: true, media: query }) as MediaQueryList,
    );
    const { container, rerender } = render(<MarqueeScreen {...base} tone="accepted" />);
    rerender(<MarqueeScreen {...base} tone="ready" replay={1} />);
    expect(container.querySelectorAll('.layer')).toHaveLength(1);
  });
});

afterEach(() => vi.unstubAllGlobals());
