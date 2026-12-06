import { describe, expect, it } from 'vitest';
import type { ScreenTone } from '../result/screen-look.ts';
import { DROP_MS, HOLD, isVerdict, SLOT, transitionKind, UNDER } from './slots.ts';

const TONES = Object.keys(SLOT) as ScreenTone[];

describe('marquee slots', () => {
  it('maps every tone, and only door verdicts count as verdicts', () => {
    expect(TONES).toHaveLength(10);
    expect(TONES.filter(isVerdict).sort()).toEqual(
      ['accepted', 'attention', 'checkedOut', 'failed', 'rejected', 'undone'].sort(),
    );
  });

  it('draws a frame on in, out and desk only; never on undone or hold', () => {
    for (const tone of TONES) expect(SLOT[tone].frame).toBe(isVerdict(tone) && tone !== 'undone');
    expect(HOLD.frame).toBe(false);
  });

  it('paints the verdict as the first frame of an entry', () => {
    expect(transitionKind('ready', 'accepted')).toBe('enter');
    expect(transitionKind('checking', 'rejected')).toBe('enter');
    expect(DROP_MS.enter).toBe(0);
  });

  it('picks the kind for each pair', () => {
    expect(transitionKind(null, 'ready')).toBe('none');
    expect(transitionKind('accepted', 'checkedOut')).toBe('tone');
    expect(transitionKind('rejected', 'attention')).toBe('swap');
    expect(transitionKind('accepted', 'ready')).toBe('leave');
    expect(transitionKind('accepted', 'checking')).toBe('drop');
    expect(transitionKind('checking', 'ready')).toBe('soft');
    expect(transitionKind('ready', 'checking')).toBe('cut');
    expect(transitionKind('accepted', 'offline')).toBe('calm');
  });

  it('keeps the old layer under the new only while it fades out', () => {
    expect([...UNDER].sort()).toEqual(['calm', 'drop', 'leave']);
    for (const kind of UNDER) expect(DROP_MS[kind]).toBeGreaterThan(0);
  });

  it('draws the full-display frame only on in, out and desk', () => {
    const framed = Object.values(SLOT)
      .filter((s) => s.frame)
      .map((s) => s.kind);
    expect([...new Set(framed)].sort()).toEqual(['desk', 'in', 'out']);
  });
});
