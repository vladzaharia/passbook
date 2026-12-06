import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarqueeScreen } from './marquee-screen.tsx';

const base = { replay: 0, brandName: 'Henry', logoUrl: null };
const brandStyle = (accent: string) => ({ '--scan-org-accent': accent }) as React.CSSProperties;

describe('MarqueeScreen reading state', () => {
  it('draws the shared checking ticket with the pass glyph', () => {
    const { container } = render(<MarqueeScreen {...base} tone="checking" />);
    const ticket = container.querySelector('[data-testid="mq-reading"] .chk');
    expect(ticket).not.toBeNull();
    expect(ticket?.getAttribute('data-glyph')).toBe('pass');
    expect(container.querySelector('.ld')).toBeNull();
  });
});

describe('MarqueeScreen brand clash', () => {
  it('uses the system frame when the brand reads as the verdict colour', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="accepted" style={brandStyle('#16a34a')} />,
    );
    expect(container.querySelector('.layer')?.getAttribute('data-brand')).toBe('system');
  });
  it('keeps the brand tint when it does not clash', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="accepted" style={brandStyle('#7c3aed')} />,
    );
    expect(container.querySelector('.layer')?.hasAttribute('data-brand')).toBe(false);
  });
});
