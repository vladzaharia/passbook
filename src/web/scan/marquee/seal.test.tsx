import { readFileSync } from 'node:fs';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee-screen.tsx';

const base = { replay: 0, brandName: 'Henry', logoUrl: null } as const;
const show = (p: Partial<MarqueeScreenProps> & Pick<MarqueeScreenProps, 'tone'>) =>
  render(<MarqueeScreen {...base} {...p} />).container;
const seal = (c: HTMLElement) => c.querySelector('[data-testid="marquee-seal"]');

describe('the LiveCode seal', () => {
  it('shows on an accepted entry, with the sealed mark and the word', () => {
    const c = show({ tone: 'accepted', seal: true });
    const s = seal(c);
    expect(s).not.toBeNull();
    expect(s?.textContent).toBe('LiveCode');
    expect(s?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
  it('sits in the verdict group, after the validity line, not as a free-floating mark', () => {
    const c = show({ tone: 'accepted', seal: true, until: 'Good until 10 PM' });
    const s = seal(c);
    expect(s?.closest('.bdy')).not.toBeNull();
    expect(s?.previousElementSibling?.textContent).toBe('Good until 10 PM');
  });
  it('is absent when the seal is off or unset', () => {
    expect(seal(show({ tone: 'accepted', seal: false }))).toBeNull();
    expect(seal(show({ tone: 'accepted' }))).toBeNull();
  });
  it.each(['rejected', 'attention', 'failed', 'offline', 'ready', 'checking', 'undone'] as const)(
    'is absent on %s',
    (tone) => {
      expect(seal(show({ tone, seal: true }))).toBeNull();
    },
  );
  it('is absent on a hold', () => {
    expect(seal(show({ tone: 'accepted', hold: true, seal: true }))).toBeNull();
  });
  it('slides the word with no motion under reduced motion', () => {
    const css = readFileSync('src/web/scan/marquee/seal.css', 'utf8');
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\)\s*{\s*\.mq-seal-word\s*{\s*animation: none/,
    );
    expect(css).toMatch(/animation: mq-seal-word var\(--lc-t-word, 220ms\) ease-out 220ms/);
  });
});
