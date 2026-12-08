import { describe, expect, it } from 'vitest';
import { resolveVerdict } from './verdict-resolve.ts';

describe('resolveVerdict', () => {
  const template = { in: 'Come on in', out: 'Bye now' };
  const device = [
    { style: 'v1' as const, slots: { in: { word: 'Device in' }, desk: { word: 'Device desk' } } },
  ];
  const session = {
    verdict: {
      words: { in: 'Session in', out: 'Session out', desk: 'Session desk', hold: 'Session hold' },
    },
  };

  it('takes the template, then the device, then the session, then the style', () => {
    expect(resolveVerdict({ template, device, session }, 'in')).toBe('Come on in');
    expect(resolveVerdict({ device, session }, 'in')).toBe('Device in');
    expect(resolveVerdict({ session }, 'in')).toBe('Session in');
    expect(resolveVerdict({}, 'in')).toBe('Checked in');
  });

  it('never lets the template name hold or desk', () => {
    expect(resolveVerdict({ template: { ...template }, device, session }, 'desk')).toBe(
      'Device desk',
    );
    expect(resolveVerdict({ template, session }, 'hold')).toBe('Session hold');
    expect(resolveVerdict({ template }, 'hold')).toBe('Already in');
    expect(resolveVerdict({ template }, 'desk')).toBe('Please see the desk');
  });

  it('falls through a layer whose word is not usable', () => {
    expect(resolveVerdict({ template: { in: 'x'.repeat(80) }, device, session }, 'in')).toBe(
      'Device in',
    );
    expect(resolveVerdict({ session: { verdict: { words: { in: '{broken' } } } }, 'in')).toBe(
      'Checked in',
    );
  });

  it('keeps the legacy refused line for the desk and ranks the new word above it', () => {
    expect(resolveVerdict({ session: { refusedLine: 'Ask inside' } }, 'desk')).toBe('Ask inside');
    expect(
      resolveVerdict(
        { session: { refusedLine: 'Ask inside', verdict: { words: { desk: 'Words desk' } } } },
        'desk',
      ),
    ).toBe('Words desk');
  });

  it('fills the first name, or drops the placeholder with its comma', () => {
    const named = { session: { verdict: { words: { in: 'Hi, {name}' } } } };
    expect(resolveVerdict(named, 'in', 'Anna')).toBe('Hi, Anna');
    expect(resolveVerdict(named, 'in', null)).toBe('Hi');
  });
});
