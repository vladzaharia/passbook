import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SCREEN, type ScreenTone } from '../../result/screen-look.ts';
import { MarqueeScreen } from '../marquee-screen.tsx';
import { SLOT } from '../slots.ts';
import { PRESETS } from './registry.ts';

const TONES = Object.keys(SLOT) as ScreenTone[];
const rows = [
  { label: 'Ticket', value: 'General' },
  { label: 'Seat', value: '7' },
];
const base = { replay: 0, brandName: 'Henry', logoUrl: null };

describe.each(['split', 'desk'])('%s preset', (preset) => {
  it('is registered', () => {
    expect(PRESETS[preset]).toBeTypeOf('function');
  });
  it.each(TONES)('renders the %s slot with a heading or status and no overflow marker', (tone) => {
    const { container } = render(
      <MarqueeScreen {...base} preset={preset} tone={tone} rows={rows} eyebrow="Welcome, Priya" />,
    );
    const layer = container.querySelector('.layer');
    expect(layer?.getAttribute('data-preset')).toBe(preset);
    expect(container.querySelector('[aria-live="polite"]')).not.toBeNull();
    expect(container.textContent?.trim().length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.cstage-brand')).toHaveLength(1);
    expect(container.querySelector('[data-overflow]')).toBeNull();
    // frame only on verdict slots
    expect(!!container.querySelector('.fr')).toBe(SLOT[tone].frame);
  });
  it('shows details only on an accepted entry', () => {
    const inn = render(<MarqueeScreen {...base} preset={preset} tone="accepted" rows={rows} />);
    expect(inn.container.textContent).toContain('General');
    const out = render(<MarqueeScreen {...base} preset={preset} tone="rejected" rows={rows} />);
    expect(out.container.textContent).not.toContain('General');
  });
  it('keeps a refused card anonymous', () => {
    const { container } = render(
      <MarqueeScreen
        {...base}
        preset={preset}
        tone="rejected"
        title="Dana R. is expired"
        eyebrow="Hi Dana"
      />,
    );
    expect(container.textContent).not.toMatch(/Dana|expired/i);
    expect(container.textContent).toContain(SCREEN.rejected.title);
  });
  it('swaps the poster art', () => {
    const { container } = render(
      <MarqueeScreen {...base} preset={preset} tone="ready" poster={<i data-testid="art" />} />,
    );
    expect(container.querySelector('[data-testid="art"]')).not.toBeNull();
  });
});
