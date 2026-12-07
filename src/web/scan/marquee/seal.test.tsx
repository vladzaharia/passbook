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
    expect(s?.textContent).toContain('LiveCode');
    expect(s?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
  it('sits in the verdict group, after the validity line, not as a free-floating mark', () => {
    const c = show({ tone: 'accepted', seal: true, until: 'Good until 10 PM' });
    const s = seal(c);
    expect(s?.closest('.bdy')).not.toBeNull();
    expect(s?.previousElementSibling?.textContent).toBe('Good until 10 PM');
  });
  it('draws on a checkout and on a review with a draft, only when on', () => {
    expect(seal(show({ tone: 'checkedOut', seal: true }))).not.toBeNull();
    expect(seal(show({ tone: 'checkedOut', seal: false }))).toBeNull();
    const draft = { label: 'Amount', value: '12' };
    expect(seal(show({ tone: 'review', draft, seal: true }))).not.toBeNull();
    expect(seal(show({ tone: 'review', draft, seal: false }))).toBeNull();
    expect(seal(show({ tone: 'review', seal: true }))).toBeNull();
  });
  it.each(['greeting', 'split', 'desk', 'frame', 'receipt', 'validator'] as const)(
    'draws on a checkout and a review on %s',
    (preset) => {
      const draft = { label: 'A', value: '1' };
      expect(seal(show({ tone: 'checkedOut', seal: true, preset }))).not.toBeNull();
      expect(seal(show({ tone: 'review', draft, seal: true, preset }))).not.toBeNull();
      expect(seal(show({ tone: 'checkedOut', seal: false, preset }))).toBeNull();
      expect(seal(show({ tone: 'review', draft, seal: false, preset }))).toBeNull();
    },
  );
  it.each(['v1', 'v2', 'v3', 'v5', 'v6', 'v7', 'v8', 'v9'] as const)(
    'draws on an entry and a checkout in style %s',
    (vstyle) => {
      expect(seal(show({ tone: 'accepted', seal: true, vstyle }))).not.toBeNull();
      expect(seal(show({ tone: 'checkedOut', seal: true, vstyle }))).not.toBeNull();
      expect(seal(show({ tone: 'checkedOut', seal: false, vstyle }))).toBeNull();
      expect(seal(show({ tone: 'rejected', seal: true, vstyle }))).toBeNull();
    },
  );
  it('draws once on a Receipt value and a Frame entry', () => {
    const receipt = { label: 'Paid', value: '$12', note: 'Balance' };
    expect(seal(show({ tone: 'accepted', seal: true, preset: 'receipt', receipt }))).not.toBeNull();
    expect(seal(show({ tone: 'accepted', seal: true, preset: 'frame' }))).not.toBeNull();
  });
  it('keeps the bare word out of the live region and says Verified by LiveCode', () => {
    const s = seal(show({ tone: 'accepted', seal: true }));
    expect(s?.querySelector('.mq-seal-word')?.getAttribute('aria-hidden')).toBe('true');
    expect(s?.querySelector('.sr-only')?.textContent).toBe('Verified by LiveCode');
  });
  it('comes after the stamps', () => {
    const s = seal(show({ tone: 'accepted', seal: true, progress: { n: 1, goal: 3 } }));
    expect(s?.previousElementSibling?.classList.contains('pg')).toBe(true);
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
