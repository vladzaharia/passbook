import { describe, expect, it } from 'vitest';
import type { SettingsView } from '@/web/ui/settings/index.ts';
import { lookExtras, wordsOf } from './customer-preview.tsx';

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
