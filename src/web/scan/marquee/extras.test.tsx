import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { saysUntil } from './extras.tsx';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee-screen.tsx';

const base = { replay: 0, brandName: 'Henry', logoUrl: null } as const;
const show = (p: Partial<MarqueeScreenProps> & Pick<MarqueeScreenProps, 'tone'>) =>
  render(<MarqueeScreen {...base} {...p} />).container;
const count = (text: string, what: string) => text.split(what).length - 1;

describe('a value on every preset', () => {
  const receipt = { label: 'Paid', value: '$8.00', note: 'Balance $4.00' };
  it.each([
    ['validator', undefined],
    ['validator', 'v3'],
    ['greeting', undefined],
    ['receipt', undefined],
  ] as const)('%s %s draws the label, the figure and the note', (preset, vstyle) => {
    const c = show({ tone: 'accepted', preset, vstyle, receipt });
    expect(c.textContent).toContain('Paid');
    expect(c.textContent).toContain('$8.00');
    expect(c.textContent).toContain('Balance $4.00');
  });
  it('the validator figure is its own line', () => {
    expect(
      show({ tone: 'accepted', preset: 'validator', receipt }).querySelector('.fg')?.textContent,
    ).toBe('$8.00');
  });
});

describe('the validity is said once', () => {
  it('matches a line that repeats it exactly, in any case', () => {
    expect(saysUntil('Good until 10 PM', 'good until 10 pm')).toBe(true);
    expect(saysUntil('10 PM', 'Good until 10 PM')).toBe(false);
    expect(saysUntil('Good until 10 PM', ['Hi', 'Good until 10 PM'])).toBe(true);
    expect(saysUntil('Good until 10 PM', 'Balance $3.00')).toBe(false);
    expect(saysUntil(undefined, 'Good until 10 PM')).toBe(false);
  });
  it.each([
    ['validator', 'v1'],
    ['validator', 'v8'],
    ['greeting', 'v1'],
  ] as const)('%s %s drops an until that the note already shows', (preset, vstyle) => {
    const c = show({
      tone: 'accepted',
      preset,
      vstyle,
      note: 'Good until 10 PM',
      until: 'Good until 10 PM',
    });
    expect(count(c.textContent ?? '', 'Good until 10 PM')).toBe(1);
  });
  it('a receipt note that repeats it is drawn once', () => {
    const c = show({
      tone: 'accepted',
      preset: 'receipt',
      receipt: { label: 'Added', value: '$5.00', note: 'Good until 10 PM' },
      until: 'Good until 10 PM',
    });
    expect(count(c.textContent ?? '', 'Good until 10 PM')).toBe(1);
  });
  it('keeps an until that says something else', () => {
    const c = show({
      tone: 'accepted',
      vstyle: 'v1',
      note: 'Balance $3.00',
      until: 'Good until 10 PM',
    });
    expect(c.textContent).toContain('Balance $3.00');
    expect(c.textContent).toContain('Good until 10 PM');
  });
});
