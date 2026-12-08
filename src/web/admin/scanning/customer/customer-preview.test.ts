import { describe, expect, it } from 'vitest';
import type { SettingsView } from '@/web/ui/settings/index.ts';
import { buddyShown, lookExtras, wordsOf } from './customer-preview.tsx';

const view = (words: Record<string, unknown>, locked = false): SettingsView =>
  ({
    groups: [
      {
        key: 'words',
        value: words,
        parentValue: { in: 'Welcome in', out: 'Bye' },
        ...(locked ? { gate: { included: false } } : {}),
      },
      { key: 'verdict', value: { style: 'v2' } },
      {
        key: 'routes',
        value: { route: { arrow: 'l' } },
        ...(locked ? { gate: { included: false } } : {}),
      },
    ],
    presets: [],
  }) as unknown as SettingsView;

describe('customer preview look', () => {
  it('draws the inherited In word under this level, not the style default', () => {
    expect(wordsOf(view({ hold: 'Wait' }))).toEqual({ in: 'Welcome in', out: 'Bye', hold: 'Wait' });
  });

  it('ignores words and routes while the plan locks them', () => {
    const locked = lookExtras(view({ in: 'Hi' }, true));
    expect(locked.words).toEqual({});
    expect(locked.route).toBeUndefined();
  });

  it('passes the route when the plan includes it', () => {
    expect(lookExtras(view({})).route).toBe('l');
  });
});

describe('buddyShown', () => {
  const of = (buddy: { source: string; value: boolean } | null, look: string): SettingsView =>
    ({
      groups: buddy ? [{ key: 'buddy', ...buddy }] : [],
      presets: [{ gallery: 'look', id: look }],
    }) as unknown as SettingsView;

  it('follows the setting once a level sets it', () => {
    expect(buddyShown(of({ source: 'setup', value: false }, 'poster'))).toBe(false);
    expect(buddyShown(of({ source: 'setup', value: true }, 'line'))).toBe(true);
  });

  it('defaults off on the Queue and Compact looks, on elsewhere', () => {
    expect(buddyShown(of({ source: 'default', value: true }, 'line'))).toBe(false);
    expect(buddyShown(of(null, 'strip'))).toBe(false);
    expect(buddyShown(of(null, 'poster'))).toBe(true);
  });
});
