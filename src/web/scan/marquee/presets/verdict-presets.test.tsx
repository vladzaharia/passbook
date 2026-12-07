import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarqueeScreen, type MarqueeScreenProps } from '../marquee-screen.tsx';

const base = { replay: 0, brandName: 'Henry', logoUrl: null } as const;
const show = (p: Partial<MarqueeScreenProps> & Pick<MarqueeScreenProps, 'tone'>) =>
  render(<MarqueeScreen {...base} {...p} />).container;

const SIDES = [
  { route: 'l', word: 'Go left', arrow: 'rt-l', rail: 'l' },
  { route: 'r', word: 'Go right', arrow: 'rt-r', rail: 'r' },
  { route: 'a', word: 'Go ahead', arrow: 'rt-a', rail: null },
] as const;

describe('V3 route, arrow mode', () => {
  it.each(SIDES)('go $route: the word and the arrow agree', ({ route, word, arrow }) => {
    const c = show({ tone: 'accepted', vstyle: 'v3', route, lane: 'Lane 2' });
    expect(c.querySelector('h1')?.textContent).toBe(word);
    expect(c.querySelector(`.gl.${arrow}`)).not.toBeNull();
    expect(c.querySelector('.sb')?.textContent).toBe('Lane 2');
    expect(c.querySelector('.rail')).toBeNull();
    expect(c.querySelector('[data-rail]')).toBeNull();
  });
  it.each([
    { deskRoute: 'l', word: 'Desk on your left', arrow: 'rt-l' },
    { deskRoute: 'r', word: 'Desk on your right', arrow: 'rt-r' },
  ] as const)('desk $deskRoute: the word and the arrow agree', ({ deskRoute, word, arrow }) => {
    const c = show({ tone: 'rejected', vstyle: 'v3', deskRoute });
    expect(c.querySelector('h1')?.textContent).toBe(word);
    expect(c.querySelector(`.gl.${arrow}`)).not.toBeNull();
  });
  it('a desk with no route names no place and draws no arrow', () => {
    const c = show({ tone: 'rejected', vstyle: 'v3' });
    expect(c.querySelector('h1')?.textContent).toBe('Please see the desk');
    expect(c.querySelector('[class*="rt-"]')).toBeNull();
  });
  it('an empty desk says one moment please with no arrow', () => {
    const c = show({ tone: 'rejected', vstyle: 'v3', deskRoute: 'l', staffed: false });
    expect(c.querySelector('h1')?.textContent).toBe('One moment please');
    expect(c.querySelector('[class*="rt-"]')).toBeNull();
  });
});

describe('V3 route, rail mode', () => {
  it.each(SIDES)('go $route: the lit edge matches the route', ({ route, rail }) => {
    const c = show({ tone: 'accepted', vstyle: 'v3', routeStyle: 'rail', route });
    expect(c.querySelector('h1')?.textContent).toBe('Go ahead');
    expect(c.querySelector('.rail')?.getAttribute('data-side') ?? null).toBe(rail);
    expect(c.querySelector('.layer')?.getAttribute('data-rail') ?? null).toBe(rail);
    expect(c.querySelector('[class*="rt-"]')).toBeNull();
  });
  it.each([
    { deskRoute: 'l', rail: 'l' },
    { deskRoute: 'r', rail: 'r' },
    { deskRoute: undefined, rail: null },
  ] as const)('desk $deskRoute: the lit edge is the desk side', ({ deskRoute, rail }) => {
    const c = show({ tone: 'rejected', vstyle: 'v3', routeStyle: 'rail', deskRoute });
    expect(c.querySelector('h1')?.textContent).toBe('Please see the desk');
    expect(c.querySelector('.rail')?.getAttribute('data-side') ?? null).toBe(rail);
  });
  it('an empty desk shows no rail', () => {
    const c = show({
      tone: 'rejected',
      vstyle: 'v3',
      routeStyle: 'rail',
      deskRoute: 'r',
      staffed: false,
    });
    expect(c.querySelector('h1')?.textContent).toBe('One moment please');
    expect(c.querySelector('.rail')).toBeNull();
  });
  it('idle and a checkout show no rail', () => {
    for (const tone of ['ready', 'checkedOut'] as const) {
      const c = show({ tone, vstyle: 'v3', routeStyle: 'rail', route: 'l', deskRoute: 'r' });
      expect(c.querySelector('.rail')).toBeNull();
    }
  });
});

describe('verdict styles on the stage', () => {
  it('partial is the warn tone with a dot', () => {
    const c = show({ tone: 'accepted', vstyle: 'v2', partial: true });
    expect(c.querySelector('.layer')?.getAttribute('data-tone')).toBe('warn');
    expect(c.querySelector('[data-partial]')).not.toBeNull();
  });
  it('a hold has no name, time or reason', () => {
    const c = show({
      tone: 'attention',
      vstyle: 'v6',
      hold: true,
      title: 'Dana',
      note: 'Back at 9 PM',
      sub: 'Your plan opens 9 AM.' as never,
      lane: 'Lane 2',
    });
    expect(c.textContent).toContain('One moment');
    expect(c.textContent).not.toMatch(/Dana|9 PM|plan opens|Lane 2/);
  });
  it('an unstaffed desk says one moment please and drops the route', () => {
    const c = show({ tone: 'rejected', vstyle: 'v3', deskRoute: 'l', staffed: false });
    expect(c.textContent).toContain('One moment please');
    expect(c.textContent).not.toMatch(/Desk on your/);
  });
  it('V5 greets by first name only', () => {
    show({ tone: 'accepted', vstyle: 'v5', person: 'Priya Nair' });
    expect(screen.getByRole('heading', { name: 'Welcome, Priya' })).toBeTruthy();
  });
  it('V9 shows no glyph', () => {
    expect(show({ tone: 'accepted', vstyle: 'v9' }).querySelector('.gl')).toBeNull();
  });
});

describe('P4 Receipt', () => {
  it('nests no block inside a paragraph', () => {
    const c = show({
      tone: 'accepted',
      preset: 'receipt',
      receipt: { label: 'Paid', value: '$12.00' },
    });
    expect(c.querySelector('p div')).toBeNull();
  });
  it('shows the label, the figure and the balance', () => {
    const c = show({
      tone: 'accepted',
      preset: 'receipt',
      receipt: { label: 'Paid', value: '$12.00', note: 'Balance $3.00' },
    });
    expect(c.querySelector('.rc .fg')?.textContent).toBe('$12.00');
    expect(c.textContent).toContain('Balance $3.00');
  });
  it('other verdicts keep the styled body', () => {
    expect(show({ tone: 'checkedOut', preset: 'receipt' }).textContent).toContain('Checked out');
  });
});

describe('P4 Receipt idle', () => {
  it('welcomes with the cue and the Buddy like the Validator', () => {
    const c = show({ tone: 'ready', preset: 'receipt' });
    expect(c.querySelector('h1.hl')?.textContent).toBeTruthy();
    expect(c.querySelector('[data-testid="mq-cue"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="mq-seat"]')).not.toBeNull();
  });
});

describe('P5 Frame', () => {
  it('docks the scanner sheet at its compact detent with a poster behind', () => {
    const c = show({ tone: 'accepted', preset: 'frame', vstyle: 'v2' });
    expect(c.querySelector('[data-testid="scan-sheet"]')?.getAttribute('data-detent')).toBe(
      'compact',
    );
    expect(c.querySelector('.base .poster')).not.toBeNull();
    expect(c.querySelector('.vw')?.textContent).toBe('Go');
  });
  it('shows every state in the sheet', () => {
    for (const tone of ['checking', 'rejected', 'undone', 'offline'] as const) {
      expect(show({ tone, preset: 'frame' }).querySelector('.vw')?.textContent).toBeTruthy();
    }
  });
  it('idles as a small welcome chip with the reader cue over the poster', () => {
    const c = show({ tone: 'ready', preset: 'frame' });
    expect(c.querySelector('.base .poster')).not.toBeNull();
    expect(c.querySelector('.fp-chip .fp-wel')?.textContent).toContain('Henry');
    expect(c.querySelector('.fp-chip [data-testid="mq-cue"] .cue-way svg')).not.toBeNull();
    expect(c.querySelector('[data-testid="scan-sheet"]')).toBeNull();
  });
});

describe('the full-display frame', () => {
  it.each(['frame', 'validator', 'receipt'] as const)(
    '%s draws none on hold or offline',
    (preset) => {
      expect(
        show({ tone: 'attention', hold: true, preset, vstyle: 'v1' }).querySelector('.fr'),
      ).toBeNull();
      expect(show({ tone: 'offline', preset, vstyle: 'v1' }).querySelector('.fr')).toBeNull();
    },
  );
  it('P5 shows the greeting and the note', () => {
    const c = show({
      tone: 'accepted',
      preset: 'frame',
      vstyle: 'v1',
      eyebrow: 'Welcome, Priya',
      note: 'Good until 10 PM',
    });
    expect(c.textContent).toContain('Welcome, Priya');
    expect(c.textContent).toContain('Good until 10 PM');
  });
});

describe('partial on every preset', () => {
  it.each(['validator', 'greeting', 'line', 'strip', 'split', 'desk', 'receipt', 'frame'] as const)(
    '%s carries the warn tone and the dot',
    (preset) => {
      const c = show({ tone: 'accepted', preset, partial: true, note: 'Paid $8.00 of $12.00' });
      expect(c.querySelector('.layer')?.getAttribute('data-tone')).toBe('warn');
      expect(c.querySelector('[data-partial]')).not.toBeNull();
    },
  );
  it('a plain ok is not warn', () => {
    expect(
      show({ tone: 'accepted', preset: 'strip' })
        .querySelector('.layer')
        ?.getAttribute('data-tone'),
    ).not.toBe('warn');
  });
});
