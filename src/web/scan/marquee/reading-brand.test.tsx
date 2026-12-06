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
  const layerOf = (container: HTMLElement) => container.querySelector('.layer');
  const accentOf = (container: HTMLElement) =>
    (container.querySelector('main') as HTMLElement).style.getPropertyValue('--scan-org-accent');

  it('uses the system frame when the brand reads as the verdict colour (ok)', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="accepted" style={brandStyle('#16a34a')} />,
    );
    expect(layerOf(container)?.getAttribute('data-tone')).toBe('ok');
    expect(layerOf(container)?.getAttribute('data-brand')).toBe('system');
    expect(accentOf(container)).toBe('#16a34a');
  });
  it('uses the system frame when the brand reads as the neutral colour (neu)', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="checkedOut" style={brandStyle('#38bdf8')} />,
    );
    expect(layerOf(container)?.getAttribute('data-tone')).toBe('neu');
    expect(layerOf(container)?.getAttribute('data-brand')).toBe('system');
  });
  it('keeps the brand tint when it does not clash', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="accepted" style={brandStyle('#7c3aed')} />,
    );
    expect(layerOf(container)?.hasAttribute('data-brand')).toBe(false);
    expect(accentOf(container)).toBe('#7c3aed');
  });
  it('treats an invalid hex as a clash (system frame) without crashing', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="accepted" style={brandStyle('not-a-colour')} />,
    );
    expect(layerOf(container)?.getAttribute('data-brand')).toBe('system');
  });
  it('has no clash and no crash without a brand', () => {
    const { container } = render(<MarqueeScreen {...base} tone="accepted" />);
    expect(layerOf(container)).not.toBeNull();
    expect(layerOf(container)?.hasAttribute('data-brand')).toBe(false);
    expect(accentOf(container)).toBe('');
  });
});
