import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee-screen.tsx';

const base = { replay: 0, brandName: 'Henry', logoUrl: null } as const;
const show = (p: Partial<MarqueeScreenProps> & Pick<MarqueeScreenProps, 'tone'>) =>
  render(<MarqueeScreen {...base} {...p} />).container;
const dock = (c: HTMLElement) => c.querySelector('[data-testid="marquee-livecode"]');

describe('the LiveCode pill on the Marquee', () => {
  it('is the scanner pill: round mark, wordmark and the verified status', () => {
    const d = dock(show({ tone: 'accepted', seal: true }));
    expect(d).not.toBeNull();
    const pill = d?.querySelector('[data-testid="scan-livecode-cue"]');
    expect(pill?.getAttribute('data-lc')).toBe('verified');
    expect(pill?.querySelector('.lcr-mark svg')).not.toBeNull();
    expect(pill?.textContent).toContain('LiveCode');
    expect(d?.querySelector('[data-testid="scan-livecode-status"]')).not.toBeNull();
  });
  it('wears the sealed mark beside an admit check, the plain check on a checkout or review', () => {
    expect(
      dock(show({ tone: 'accepted', seal: true }))?.querySelector('.lc-sealed'),
    ).not.toBeNull();
    expect(
      dock(show({ tone: 'accepted', seal: true, preset: 'frame' }))?.querySelector('.lc-sealed'),
    ).not.toBeNull();
    expect(dock(show({ tone: 'checkedOut', seal: true }))?.querySelector('.lc-sealed')).toBeNull();
    expect(dock(show({ tone: 'review', seal: true }))?.querySelector('.lc-sealed')).toBeNull();
  });
  it('marks the layer so the words keep room for it', () => {
    const c = show({ tone: 'accepted', seal: true });
    expect(c.querySelector('.layer[data-pill]')).not.toBeNull();
    expect(c.querySelector('.layer[data-pill] > .mq-lcdock')).not.toBeNull();
    expect(c.querySelector('[data-pill]')).not.toBeNull();
    expect(c.querySelector('.cstage-copy .mq-lcdock')).toBeNull();
  });
  it('draws on a checkout and on a review, only when on', () => {
    expect(dock(show({ tone: 'checkedOut', seal: true }))).not.toBeNull();
    expect(dock(show({ tone: 'checkedOut', seal: false }))).toBeNull();
    expect(dock(show({ tone: 'review', seal: true }))).not.toBeNull();
    expect(dock(show({ tone: 'review', seal: false }))).toBeNull();
    expect(dock(show({ tone: 'rejected', seal: true }))).toBeNull();
  });
  it.each(['validator', 'greeting', 'split', 'desk', 'frame', 'receipt', 'line', 'strip'] as const)(
    'draws once on %s',
    (preset) => {
      const c = show({ tone: 'accepted', seal: true, preset });
      expect(c.querySelectorAll('[data-testid="marquee-livecode"]')).toHaveLength(1);
      expect(dock(show({ tone: 'accepted', seal: false, preset }))).toBeNull();
    },
  );
  it('sits inside the Frame sheet, and on the layer elsewhere', () => {
    const f = dock(show({ tone: 'accepted', seal: true, preset: 'frame' }));
    expect(f?.closest('.fp-card')).not.toBeNull();
    expect(f?.getAttribute('data-inline')).toBe('');
    const g = dock(show({ tone: 'accepted', seal: true, preset: 'greeting' }));
    expect(g?.closest('.fp-card')).toBeNull();
    expect(g?.hasAttribute('data-inline')).toBe(false);
  });
  it('is absent when the seal is unset', () => {
    expect(dock(show({ tone: 'accepted' }))).toBeNull();
  });
});
