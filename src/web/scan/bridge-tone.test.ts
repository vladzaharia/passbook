import { describe, expect, it } from 'vitest';
import { toneOfStatus } from './bridge-tone.ts';
import { SCREEN, type ScreenTone } from './result/screen-look.ts';

const TONES = Object.keys(SCREEN) as ScreenTone[];

describe('screen tones', () => {
  it('gives every outcome its own icon and words', () => {
    const outcomes: ScreenTone[] = ['accepted', 'checkedOut', 'rejected', 'failed'];
    for (const a of outcomes)
      for (const b of outcomes) {
        if (a === b) continue;
        expect(SCREEN[a].icon ?? SCREEN[a].verdict, `${a} vs ${b} icon`).not.toBe(
          SCREEN[b].icon ?? SCREEN[b].verdict,
        );
        expect(SCREEN[a].title, `${a} vs ${b} title`).not.toBe(SCREEN[b].title);
      }
    expect(SCREEN.accepted.eyebrow).not.toBe(SCREEN.checkedOut.eyebrow);
    expect(SCREEN.accepted.signal).toBe('success');
    expect(SCREEN.checkedOut.signal).toBe('info');
  });
  it('held, refused and offline Screens are slate with no eyebrow', () => {
    for (const tone of ['rejected', 'failed', 'attention', 'offline'] as const) {
      expect(SCREEN[tone].signal, tone).toBe('slate');
      expect(SCREEN[tone].eyebrow, tone).toBe('');
    }
  });
  it('every tone has copy; offline waits for the connection', () => {
    for (const tone of TONES) {
      expect(SCREEN[tone].title.length, tone).toBeGreaterThan(0);
      if (SCREEN[tone].signal !== 'slate')
        expect(SCREEN[tone].eyebrow.length, tone).toBeGreaterThan(0);
    }
    expect(SCREEN.offline.hint).toBe('Waiting for connection');
  });
  it('maps native status words and falls back to ready', () => {
    expect(toneOfStatus('failed')).toBe('failed');
    expect(toneOfStatus('checkedOut')).toBe('checkedOut');
    expect(toneOfStatus('offline')).toBe('ready');
    expect(toneOfStatus('nonsense')).toBe('ready');
  });
});
